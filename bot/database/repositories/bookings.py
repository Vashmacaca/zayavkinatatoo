"""Записи на сеанс: слоты, статусы, выборки."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database

# Статусы записи
BOOKING_STATUSES: dict[str, str] = {
    "new": "🆕 Новая",
    "confirmed": "✅ Подтверждена",
    "done": "💉 Выполнена",
    "declined": "❌ Отклонена",
    "cancelled": "🚫 Отменена клиентом",
}

ACTIVE_STATUSES = ("new", "confirmed")

# Тип записи: обычный сеанс или консультация. Консультация занимает тот же
# слот мастера (дата/время, выходные, blocked_slots), но без эскиза.
BOOKING_KINDS = ("booking", "consultation")


class BookingRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def create(
        self,
        user_id: int,
        sketch_id: int | None,
        is_custom: bool,
        custom_photo_id: str | None,
        customer_name: str,
        phone: str,
        date: str,
        time: str,
        comment: str | None,
        artist_id: int | None = None,
        kind: str = "booking",
    ) -> int:
        return await self.db.insert(
            """
            INSERT INTO bookings
                (user_id, sketch_id, artist_id, is_custom, custom_photo_id,
                 customer_name, phone, date, time, comment, kind)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                sketch_id,
                artist_id,
                1 if is_custom else 0,
                custom_photo_id,
                customer_name,
                phone,
                date,
                time,
                comment,
                kind,
            ),
        )

    async def get(self, booking_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one(
            "SELECT * FROM bookings WHERE id = ?", (booking_id,)
        )

    async def with_sketch(self, booking_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one(
            """
            SELECT b.*, s.title AS sketch_title, s.price AS sketch_price,
                   s.photo_id AS sketch_photo, s.size_cm AS sketch_size,
                   a.name AS artist_name, a.comment AS artist_comment
            FROM bookings AS b
            LEFT JOIN sketches AS s ON s.id = b.sketch_id
            LEFT JOIN artists AS a ON a.id = b.artist_id
            WHERE b.id = ?
            """,
            (booking_id,),
        )

    async def for_user(
        self, user_id: int, limit: int = 10, hide_cancelled: bool = True
    ) -> list[aiosqlite.Row]:
        """Записи клиента.

        Отменённые самим клиентом записи в его список не попадают (остаются
        в админке как «Отменена клиентом»), чтобы не засорять историю.
        """
        sql = """
            SELECT b.*, s.title AS sketch_title, s.photo_id AS sketch_photo,
                   a.name AS artist_name
            FROM bookings AS b
            LEFT JOIN sketches AS s ON s.id = b.sketch_id
            LEFT JOIN artists AS a ON a.id = b.artist_id
            WHERE b.user_id = ?
        """
        if hide_cancelled:
            sql += " AND b.status != 'cancelled'"
        sql += " ORDER BY b.id DESC LIMIT ?"
        return await self.db.fetch_all(sql, (user_id, limit))

    async def taken_times(self, date: str, artist_id: int | None = None) -> set[str]:
        """Занятые часы дня.

        Для конкретного мастера учитываются его записи и записи без мастера
        (старые/«любой»), чтобы не продать одно время дважды.
        """
        if artist_id is None:
            rows = await self.db.fetch_all(
                "SELECT time FROM bookings WHERE date = ? AND status IN (?, ?)",
                (date, *ACTIVE_STATUSES),
            )
        else:
            rows = await self.db.fetch_all(
                """
                SELECT time FROM bookings
                WHERE date = ? AND status IN (?, ?)
                  AND (artist_id = ? OR artist_id IS NULL)
                """,
                (date, *ACTIVE_STATUSES, artist_id),
            )
        return {str(row["time"]) for row in rows}

    async def slot_busy(
        self, date: str, time: str, artist_id: int | None = None
    ) -> bool:
        if artist_id is None:
            row = await self.db.fetch_one(
                """
                SELECT 1 FROM bookings
                WHERE date = ? AND time = ? AND status IN (?, ?)
                LIMIT 1
                """,
                (date, time, *ACTIVE_STATUSES),
            )
        else:
            row = await self.db.fetch_one(
                """
                SELECT 1 FROM bookings
                WHERE date = ? AND time = ? AND status IN (?, ?)
                  AND (artist_id = ? OR artist_id IS NULL)
                LIMIT 1
                """,
                (date, time, *ACTIVE_STATUSES, artist_id),
            )
        return row is not None

    async def set_status(self, booking_id: int, status: str) -> None:
        await self.db.execute(
            "UPDATE bookings SET status = ?, updated_at = datetime('now') WHERE id = ?",
            (status, booking_id),
        )

    # ---------- удаление ----------

    async def delete(self, booking_id: int) -> None:
        await self.db.execute("DELETE FROM bookings WHERE id = ?", (booking_id,))

    async def delete_by_statuses(self, statuses: tuple[str, ...]) -> list[aiosqlite.Row]:
        """Удаляет записи с указанными статусами и возвращает их (id, sketch_id, status)."""
        if not statuses:
            return []
        placeholders = ", ".join("?" for _ in statuses)
        rows = await self.db.fetch_all(
            f"SELECT id, sketch_id, status FROM bookings WHERE status IN ({placeholders})",
            statuses,
        )
        if rows:
            await self.db.execute(
                f"DELETE FROM bookings WHERE status IN ({placeholders})", statuses
            )
        return rows

    async def count_by_statuses(self, statuses: tuple[str, ...]) -> int:
        if not statuses:
            return 0
        placeholders = ", ".join("?" for _ in statuses)
        return int(
            await self.db.scalar(
                f"SELECT COUNT(*) FROM bookings WHERE status IN ({placeholders})",
                statuses,
            )
        )

    # ---------- непрочитанные клиентом изменения ----------

    async def mark_unseen(self, booking_id: int) -> None:
        """Статус изменён админом — клиент увидит уведомление при следующем заходе."""
        await self.db.execute(
            "UPDATE bookings SET status_seen = 0 WHERE id = ?", (booking_id,)
        )

    async def unseen_for_user(self, user_id: int) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            """
            SELECT b.*, s.title AS sketch_title, s.photo_id AS sketch_photo
            FROM bookings AS b
            LEFT JOIN sketches AS s ON s.id = b.sketch_id
            WHERE b.user_id = ? AND b.status_seen = 0
            ORDER BY b.id DESC
            """,
            (user_id,),
        )

    async def mark_seen(self, booking_id: int) -> None:
        await self.db.execute(
            "UPDATE bookings SET status_seen = 1 WHERE id = ?", (booking_id,)
        )

    async def mark_all_seen(self, user_id: int) -> None:
        await self.db.execute(
            "UPDATE bookings SET status_seen = 1 WHERE user_id = ? AND status_seen = 0",
            (user_id,),
        )

    async def list_filtered(
        self, status: str | None = None, limit: int = 20
    ) -> list[aiosqlite.Row]:
        if status:
            return await self.db.fetch_all(
                """
                SELECT b.*, s.title AS sketch_title,
                       a.name AS artist_name, a.comment AS artist_comment
                FROM bookings AS b
                LEFT JOIN sketches AS s ON s.id = b.sketch_id
                LEFT JOIN artists AS a ON a.id = b.artist_id
                WHERE b.status = ?
                ORDER BY b.date, b.time
                LIMIT ?
                """,
                (status, limit),
            )
        return await self.db.fetch_all(
            """
            SELECT b.*, s.title AS sketch_title,
                   a.name AS artist_name, a.comment AS artist_comment
            FROM bookings AS b
            LEFT JOIN sketches AS s ON s.id = b.sketch_id
            LEFT JOIN artists AS a ON a.id = b.artist_id
            ORDER BY b.date DESC, b.time DESC
            LIMIT ?
            """,
            (limit,),
        )

    async def counts_by_status(self) -> dict[str, int]:
        rows = await self.db.fetch_all(
            "SELECT status, COUNT(*) AS cnt FROM bookings GROUP BY status"
        )
        return {str(r["status"]): int(r["cnt"]) for r in rows}

    # ---------- кабинет мастера ----------

    async def list_for_artist(
        self, artist_id: int, status: str | None = None, limit: int = 50
    ) -> list[aiosqlite.Row]:
        """Записи конкретного мастера (для его кабинета в Mini App)."""
        sql = """
            SELECT b.*, s.title AS sketch_title, s.price AS sketch_price,
                   s.photo_id AS sketch_photo
            FROM bookings AS b
            LEFT JOIN sketches AS s ON s.id = b.sketch_id
            WHERE b.artist_id = ?
        """
        params: list = [artist_id]
        if status:
            sql += " AND b.status = ?"
            params.append(status)
        sql += " ORDER BY b.date DESC, b.time DESC LIMIT ?"
        params.append(limit)
        return await self.db.fetch_all(sql, params)

    async def counts_by_status_for_artist(self, artist_id: int) -> dict[str, int]:
        rows = await self.db.fetch_all(
            "SELECT status, COUNT(*) AS cnt FROM bookings "
            "WHERE artist_id = ? GROUP BY status",
            (artist_id,),
        )
        return {str(r["status"]): int(r["cnt"]) for r in rows}

    async def count_for_artist(self, artist_id: int) -> int:
        return int(
            await self.db.scalar(
                "SELECT COUNT(*) FROM bookings WHERE artist_id = ?", (artist_id,)
            )
        )

    async def done_sum_for_artist(self, artist_id: int) -> int:
        """Сумма выполненных работ мастера (по стоимости эскизов)."""
        return int(
            await self.db.scalar(
                """
                SELECT COALESCE(SUM(s.price), 0)
                FROM bookings AS b
                JOIN sketches AS s ON s.id = b.sketch_id
                WHERE b.artist_id = ? AND b.status = 'done'
                """,
                (artist_id,),
            )
        )

    async def upcoming_for_artist(self, artist_id: int, since: str) -> int:
        """Ближайшие записи мастера: активные и ещё не наступившие."""
        return int(
            await self.db.scalar(
                "SELECT COUNT(*) FROM bookings "
                "WHERE artist_id = ? AND status IN ('new', 'confirmed') "
                "AND date >= ?",
                (artist_id, since),
            )
        )

    async def count_all(self) -> int:
        return int(await self.db.scalar("SELECT COUNT(*) FROM bookings"))

    async def count_for_period(self, start: str, end: str) -> int:
        return int(
            await self.db.scalar(
                "SELECT COUNT(*) FROM bookings WHERE date BETWEEN ? AND ? "
                "AND status IN (?, ?)",
                (start, end, *ACTIVE_STATUSES),
            )
        )

    async def planned_sum(self) -> int:
        """Сумма стоимости эскизов по подтверждённым записям."""
        return int(
            await self.db.scalar(
                """
                SELECT COALESCE(SUM(s.price), 0)
                FROM bookings AS b
                JOIN sketches AS s ON s.id = b.sketch_id
                WHERE b.status IN ('confirmed', 'done')
                """
            )
        )

    async def done_sum(self) -> int:
        return int(
            await self.db.scalar(
                """
                SELECT COALESCE(SUM(s.price), 0)
                FROM bookings AS b
                JOIN sketches AS s ON s.id = b.sketch_id
                WHERE b.status = 'done'
                """
            )
        )
