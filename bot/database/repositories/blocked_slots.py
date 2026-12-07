"""Заблокированные часы: запись по телефону, личные дела мастера и т.п."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database


class BlockedSlotRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def is_blocked(self, date: str, time: str) -> bool:
        row = await self.db.fetch_one(
            "SELECT 1 FROM blocked_slots WHERE date = ? AND time = ? LIMIT 1",
            (date, time),
        )
        return row is not None

    async def times(self, date: str) -> set[str]:
        rows = await self.db.fetch_all(
            "SELECT time FROM blocked_slots WHERE date = ?", (date,)
        )
        return {str(row["time"]) for row in rows}

    async def add(self, date: str, time: str, reason: str | None = None) -> None:
        await self.db.execute(
            "INSERT INTO blocked_slots (date, time, reason) VALUES (?, ?, ?) "
            "ON CONFLICT(date, time) DO UPDATE SET reason = excluded.reason",
            (date, time, reason),
        )

    async def remove(self, date: str, time: str) -> None:
        await self.db.execute(
            "DELETE FROM blocked_slots WHERE date = ? AND time = ?", (date, time)
        )

    async def toggle(self, date: str, time: str, reason: str | None = None) -> bool:
        """Переключает слот. Возвращает True, если слот теперь заблокирован."""
        if await self.is_blocked(date, time):
            await self.remove(date, time)
            return False
        await self.add(date, time, reason)
        return True

    async def list_for_date(self, date: str) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM blocked_slots WHERE date = ? ORDER BY time", (date,)
        )

    async def counts_between(self, start: str, end: str) -> dict[str, int]:
        rows = await self.db.fetch_all(
            "SELECT date, COUNT(*) AS cnt FROM blocked_slots "
            "WHERE date BETWEEN ? AND ? GROUP BY date",
            (start, end),
        )
        return {str(row["date"]): int(row["cnt"]) for row in rows}

    async def times_between(self, start: str, end: str) -> dict[str, list[str]]:
        """Заблокированные часы по дням: {дата: ["12:30", ...]}."""
        rows = await self.db.fetch_all(
            "SELECT date, time FROM blocked_slots "
            "WHERE date BETWEEN ? AND ? ORDER BY date, time",
            (start, end),
        )
        result: dict[str, list[str]] = {}
        for row in rows:
            result.setdefault(str(row["date"]), []).append(str(row["time"]))
        return result

    async def clear_date(self, date: str) -> None:
        await self.db.execute("DELETE FROM blocked_slots WHERE date = ?", (date,))

    async def count(self) -> int:
        return int(await self.db.scalar("SELECT COUNT(*) FROM blocked_slots"))
