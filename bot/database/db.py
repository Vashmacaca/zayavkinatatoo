"""Тонкая асинхронная обёртка над aiosqlite.

Репозитории работают только через этот класс, поэтому работа с соединением,
транзакциями и коммитами описана в одном месте.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Iterable, Sequence

import aiosqlite


class Database:
    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self._conn: aiosqlite.Connection | None = None
        self._in_tx = False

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

        artist_columns = {
            str(row["name"])
            for row in await self.fetch_all("PRAGMA table_info(artists)")
        }
        if "photo_id" not in artist_columns:
            await self.conn.execute("ALTER TABLE artists ADD COLUMN photo_id TEXT")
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
        self._in_tx = True
        await self.conn.execute("BEGIN")
        try:
            yield self
            await self.conn.commit()
        except Exception:
            await self.conn.rollback()
            raise
        finally:
            self._in_tx = False
