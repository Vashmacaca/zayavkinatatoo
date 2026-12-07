"""Эскизы: каталог, статусы, CRUD для админки."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database

UPDATABLE_FIELDS = {
    "style_id",
    "title",
    "description",
    "size_cm",
    "price",
    "photo_id",
    "status",
    "is_active",
}

# Статус эскиза: свободен / забронирован под запись / уже набит
SKETCH_STATUSES: dict[str, str] = {
    "available": "🟢 Свободен",
    "booked": "🟡 Забронирован",
    "done": "⚫️ Уже набит",
}


class SketchRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def list_by_style(
        self,
        style_id: int,
        only_available: bool = False,
        only_active: bool = True,
    ) -> list[aiosqlite.Row]:
        sql = "SELECT * FROM sketches WHERE style_id = ?"
        if only_active:
            sql += " AND is_active = 1"
        if only_available:
            sql += " AND status = 'available'"
        sql += " ORDER BY id DESC"
        return await self.db.fetch_all(sql, (style_id,))

    async def list_available(self, limit: int | None = None) -> list[aiosqlite.Row]:
        sql = (
            "SELECT * FROM sketches WHERE is_active = 1 AND status = 'available' "
            "ORDER BY id DESC"
        )
        if limit:
            sql += f" LIMIT {int(limit)}"
        return await self.db.fetch_all(sql)

    async def list_active(self, limit: int = 60) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM sketches WHERE is_active = 1 ORDER BY id DESC LIMIT ?",
            (limit,),
        )

    async def get(self, sketch_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one("SELECT * FROM sketches WHERE id = ?", (sketch_id,))

    async def create(
        self,
        style_id: int,
        title: str,
        photo_id: str,
        description: str = "",
        size_cm: str = "",
        price: int = 0,
    ) -> int:
        return await self.db.insert(
            """
            INSERT INTO sketches
                (style_id, title, photo_id, description, size_cm, price)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (style_id, title, photo_id, description, size_cm, price),
        )

    async def update(self, sketch_id: int, **fields) -> None:
        clean = {k: v for k, v in fields.items() if k in UPDATABLE_FIELDS}
        if not clean:
            return
        assignments = ", ".join(f"{key} = ?" for key in clean)
        params = (*clean.values(), sketch_id)
        await self.db.execute(f"UPDATE sketches SET {assignments} WHERE id = ?", params)

    async def set_status(self, sketch_id: int, status: str) -> None:
        await self.db.execute(
            "UPDATE sketches SET status = ? WHERE id = ?", (status, sketch_id)
        )

    async def book_if_available(self, sketch_id: int) -> bool:
        """Атомарно бронирует эскиз. False — если его уже забрали."""
        cur = await self.db.execute(
            "UPDATE sketches SET status = 'booked' "
            "WHERE id = ? AND status = 'available'",
            (sketch_id,),
        )
        changed = cur.rowcount
        await cur.close()
        return bool(changed)

    async def set_active(self, sketch_id: int, active: bool) -> None:
        await self.db.execute(
            "UPDATE sketches SET is_active = ? WHERE id = ?",
            (1 if active else 0, sketch_id),
        )

    async def delete(self, sketch_id: int) -> None:
        await self.db.execute("DELETE FROM sketches WHERE id = ?", (sketch_id,))

    async def count(self, only_active: bool = True) -> int:
        sql = "SELECT COUNT(*) FROM sketches"
        if only_active:
            sql += " WHERE is_active = 1"
        return int(await self.db.scalar(sql))

    async def count_available(self) -> int:
        return int(
            await self.db.scalar(
                "SELECT COUNT(*) FROM sketches WHERE is_active = 1 AND status = 'available'"
            )
        )
