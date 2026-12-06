"""Пользователи бота."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database


class UserRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def ensure(
        self,
        tg_id: int,
        username: str | None = None,
        first_name: str | None = None,
    ) -> aiosqlite.Row:
        await self.db.execute(
            """
            INSERT INTO users (tg_id, username, first_name)
            VALUES (?, ?, ?)
            ON CONFLICT(tg_id) DO UPDATE SET
                username   = excluded.username,
                first_name = excluded.first_name
            """,
            (tg_id, username, first_name),
        )
        row = await self.db.fetch_one("SELECT * FROM users WHERE tg_id = ?", (tg_id,))
        assert row is not None
        return row

    async def get(self, tg_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one("SELECT * FROM users WHERE tg_id = ?", (tg_id,))

    async def by_id(self, user_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one("SELECT * FROM users WHERE id = ?", (user_id,))

    async def count(self) -> int:
        return int(await self.db.scalar("SELECT COUNT(*) FROM users"))

    async def active_ids(self) -> list[int]:
        rows = await self.db.fetch_all(
            "SELECT tg_id FROM users WHERE is_blocked = 0 ORDER BY id"
        )
        return [int(r["tg_id"]) for r in rows]
