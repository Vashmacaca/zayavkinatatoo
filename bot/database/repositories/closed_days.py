"""Закрытые дни: салон не принимает записи."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database


class ClosedDayRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def is_closed(self, date: str) -> bool:
        row = await self.db.fetch_one(
            "SELECT 1 FROM closed_days WHERE date = ? LIMIT 1", (date,)
        )
        return row is not None

    async def get(self, date: str) -> aiosqlite.Row | None:
        return await self.db.fetch_one(
            "SELECT * FROM closed_days WHERE date = ?", (date,)
        )

    async def add(self, date: str, reason: str | None = None) -> None:
        await self.db.execute(
            "INSERT INTO closed_days (date, reason) VALUES (?, ?) "
            "ON CONFLICT(date) DO UPDATE SET reason = excluded.reason",
            (date, reason),
        )

    async def remove(self, date: str) -> None:
        await self.db.execute("DELETE FROM closed_days WHERE date = ?", (date,))

    async def list_from(self, date: str, limit: int = 60) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM closed_days WHERE date >= ? ORDER BY date LIMIT ?",
            (date, limit),
        )

    async def count(self) -> int:
        return int(await self.db.scalar("SELECT COUNT(*) FROM closed_days"))
