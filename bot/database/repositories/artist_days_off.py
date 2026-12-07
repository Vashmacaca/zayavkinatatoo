"""Выходные дни мастера: в эти даты он не принимает записи."""

from __future__ import annotations

from bot.database.db import Database


class ArtistDayOffRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def is_day_off(self, artist_id: int, date: str) -> bool:
        """True, если у мастера выходной в эту дату."""
        row = await self.db.fetch_one(
            "SELECT 1 FROM artist_days_off WHERE artist_id = ? AND date = ? LIMIT 1",
            (artist_id, date),
        )
        return row is not None

    async def set_day_off(self, artist_id: int, date: str, off: bool) -> None:
        """Включает или снимает выходной мастера на конкретную дату."""
        if off:
            await self.db.execute(
                "INSERT OR IGNORE INTO artist_days_off (artist_id, date) "
                "VALUES (?, ?)",
                (artist_id, date),
            )
        else:
            await self.db.execute(
                "DELETE FROM artist_days_off WHERE artist_id = ? AND date = ?",
                (artist_id, date),
            )

    async def days_off_for(
        self, artist_id: int, start: str, end: str
    ) -> dict[str, bool]:
        """Выходные мастера за период: {дата: True} (только сами выходные)."""
        rows = await self.db.fetch_all(
            "SELECT date FROM artist_days_off "
            "WHERE artist_id = ? AND date BETWEEN ? AND ? ORDER BY date",
            (artist_id, start, end),
        )
        return {str(row["date"]): True for row in rows}
