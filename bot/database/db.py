"""Тонкая асинхронная обёртка над aiosqlite.

Репозитории работают только через этот класс, поэтому работа с соединением,
транзакциями и коммитами описана в одном месте.
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Iterable, Sequence

import aiosqlite

logger = logging.getLogger(__name__)


class Database:
    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self._conn: aiosqlite.Connection | None = None
        self._in_tx = False
        self._tx_lock = asyncio.Lock()

    # ---------- жизненный цикл ----------

    @property
    def conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("База данных не подключена: вызовите connect()")
        return self._conn

    async def connect(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(self.path)
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode = WAL")
        await self._conn.execute("PRAGMA foreign_keys = ON")
        schema = Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
        await self._conn.executescript(schema)
        await self._conn.commit()
        await self._apply_migrations()

    async def _apply_migrations(self) -> None:
        """Доводит схему существующей базы до актуальной, не теряя данные."""
        columns = {
            str(row["name"])
            for row in await self.fetch_all("PRAGMA table_info(bookings)")
        }
        if "status_seen" not in columns:
            await self.conn.execute(
                "ALTER TABLE bookings "
                "ADD COLUMN status_seen INTEGER NOT NULL DEFAULT 1"
            )
            await self.conn.commit()

        if "artist_id" not in columns:
            await self.conn.execute(
                "ALTER TABLE bookings ADD COLUMN artist_id INTEGER "
                "REFERENCES artists(id) ON DELETE SET NULL"
            )
            await self.conn.commit()

        if "kind" not in columns:
            await self.conn.execute(
                "ALTER TABLE bookings ADD COLUMN kind TEXT NOT NULL DEFAULT 'booking'"
            )
            await self.conn.commit()
            logger.info("Миграция: в bookings добавлена колонка kind")

        artist_columns = {
            str(row["name"])
            for row in await self.fetch_all("PRAGMA table_info(artists)")
        }
        if "photo_id" not in artist_columns:
            await self.conn.execute("ALTER TABLE artists ADD COLUMN photo_id TEXT")
            await self.conn.commit()

        await self._ensure_artist_tg_id()
        # Склад эскизов нужен до чистки дублей: там восстанавливается остаток
        await self._ensure_sketch_quantity()
        await self._ensure_slot_uniqueness()

    async def _ensure_artist_tg_id(self) -> None:
        """Привязка мастера к Telegram: artists.tg_id + уникальный индекс.

        Колонка нужна кабинету мастера и уведомлениям о заказах. Уникальный
        индекс не даёт привязать одного человека к двум мастерам; создаём его
        здесь, а не в schema.sql, потому что в старой базе колонки ещё нет.
        Если в базе уже есть дубли tg_id, индекс не создаётся — приложение
        продолжает работать, дубли дополнительно проверяет репозиторий.
        """
        columns = {
            str(row["name"])
            for row in await self.fetch_all("PRAGMA table_info(artists)")
        }
        if "tg_id" not in columns:
            await self.conn.execute("ALTER TABLE artists ADD COLUMN tg_id INTEGER")
            await self.conn.commit()
            logger.info("Миграция: в artists добавлена колонка tg_id")

        try:
            await self.conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_artists_tg_id "
                "ON artists(tg_id) WHERE tg_id IS NOT NULL"
            )
            await self.conn.commit()
        except sqlite3.IntegrityError as exc:
            logger.warning(
                "Индекс idx_artists_tg_id не создан (в базе дубли tg_id): %s", exc
            )

    async def _ensure_sketch_quantity(self) -> None:
        """Склад эскизов: колонка sketches.quantity (остаток в наличии, 0…999).

        Старые базы количества не знают. Для них считаем: свободный эскиз —
        1 шт., остальные — 0 шт. После этого (и на каждом старте) статус
        пересчитывается по остатку и видимости: он больше не про «набит», а
        только для совместимости. Старые `done` превращаются в `booked`, а
        завоз количества снова делает эскиз `available`.
        """
        columns = {
            str(row["name"])
            for row in await self.fetch_all("PRAGMA table_info(sketches)")
        }
        if "quantity" not in columns:
            await self.conn.execute(
                "ALTER TABLE sketches ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1"
            )
            await self.conn.execute(
                "UPDATE sketches SET quantity = CASE "
                "WHEN status = 'available' THEN 1 ELSE 0 END"
            )
            logger.info("Миграция: в sketches добавлена колонка quantity")

        # Единственный источник правды — quantity + is_active
        await self.conn.execute(
            "UPDATE sketches SET status = CASE "
            "WHEN is_active = 1 AND quantity > 0 THEN 'available' "
            "ELSE 'booked' END"
        )
        await self.conn.commit()

    async def _ensure_slot_uniqueness(self) -> None:
        """Убирает старые дубли записей и включает уникальность слотов.

        Такие дубли могли появиться, пока проверка «слот свободен» и вставка
        записи выполнялись не атомарно. Оставляем самую раннюю запись,
        остальные помечаем отклонёнными (клиент увидит это в «Мои записи»).
        """
        duplicates = await self.fetch_all(
            """
            SELECT artist_id, date, time, GROUP_CONCAT(id) AS ids
            FROM bookings
            WHERE status IN ('new', 'confirmed')
            GROUP BY artist_id, date, time
            HAVING COUNT(*) > 1
            """
        )

        for row in duplicates:
            ids = sorted(
                int(chunk)
                for chunk in str(row["ids"]).split(",")
                if chunk.strip().isdigit()
            )
            extra = ids[1:]
            for booking_id in extra:
                sketch_row = await self.fetch_one(
                    "SELECT sketch_id FROM bookings WHERE id = ?", (booking_id,)
                )
                await self.conn.execute(
                    "UPDATE bookings SET status = 'declined', "
                    "updated_at = datetime('now') WHERE id = ?",
                    (booking_id,),
                )
                # Эскиз отклонённой записи снова в продажу: возвращаем одну
                # единицу остатка, если за ним больше нет активных записей.
                sketch_id = sketch_row["sketch_id"] if sketch_row else None
                if sketch_id:
                    busy = await self.scalar(
                        "SELECT COUNT(*) FROM bookings "
                        "WHERE sketch_id = ? AND status IN ('new', 'confirmed')",
                        (sketch_id,),
                    )
                    if not int(busy):
                        await self.conn.execute(
                            "UPDATE sketches SET quantity = 1, "
                            "status = CASE WHEN is_active = 1 THEN 'available' "
                            "ELSE 'booked' END "
                            "WHERE id = ? AND quantity = 0",
                            (sketch_id,),
                        )

            logger.warning(
                "Дубль записи %s %s (мастер %s): оставлена №%s, отклонены %s",
                row["date"],
                row["time"],
                row["artist_id"],
                ids[0],
                extra,
            )

        if duplicates:
            await self.conn.commit()

        await self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_unique_artist_slot "
            "ON bookings(artist_id, date, time) "
            "WHERE status IN ('new', 'confirmed') AND artist_id IS NOT NULL"
        )
        await self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_unique_global_slot "
            "ON bookings(date, time) "
            "WHERE status IN ('new', 'confirmed') AND artist_id IS NULL"
        )
        await self.conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    # ---------- запросы ----------

    async def execute(self, sql: str, params: Sequence[Any] = ()) -> aiosqlite.Cursor:
        cur = await self.conn.execute(sql, params)
        if not self._in_tx:
            await self.conn.commit()
        return cur

    async def executemany(
        self, sql: str, params: Iterable[Sequence[Any]]
    ) -> aiosqlite.Cursor:
        cur = await self.conn.executemany(sql, params)
        if not self._in_tx:
            await self.conn.commit()
        return cur

    async def fetch_one(
        self, sql: str, params: Sequence[Any] = ()
    ) -> aiosqlite.Row | None:
        cur = await self.conn.execute(sql, params)
        try:
            return await cur.fetchone()
        finally:
            await cur.close()

    async def fetch_all(
        self, sql: str, params: Sequence[Any] = ()
    ) -> list[aiosqlite.Row]:
        cur = await self.conn.execute(sql, params)
        try:
            return list(await cur.fetchall())
        finally:
            await cur.close()

    async def scalar(
        self, sql: str, params: Sequence[Any] = (), default: Any = 0
    ) -> Any:
        row = await self.fetch_one(sql, params)
        if row is None or row[0] is None:
            return default
        return row[0]

    async def insert(self, sql: str, params: Sequence[Any] = ()) -> int:
        cur = await self.execute(sql, params)
        new_id = cur.lastrowid or 0
        await cur.close()
        return int(new_id)

    # ---------- транзакции ----------

    @asynccontextmanager
    async def transaction(self):
        """Транзакция с блокировкой.

        Блокировка не даёт двум корутинам войти в транзакцию одновременно:
        иначе проверка «слот свободен» и вставка записи могли бы перемешаться.
        BEGIN IMMEDIATE сразу берёт блокировку записи в SQLite.
        """
        async with self._tx_lock:
            self._in_tx = True
            await self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield self
                await self.conn.commit()
            except Exception:
                await self.conn.rollback()
                raise
            finally:
                self._in_tx = False
