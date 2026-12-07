"""Портфолио мастера: уже сделанные работы."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database


class PortfolioRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def list_for_artist(self, artist_id: int) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM portfolio WHERE artist_id = ? ORDER BY id DESC",
            (artist_id,),
        )

    async def get(self, item_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one(
            "SELECT * FROM portfolio WHERE id = ?", (item_id,)
        )

    async def add(self, artist_id: int, photo_id: str, title: str = "") -> int:
        return await self.db.insert(
            "INSERT INTO portfolio (artist_id, photo_id, title) VALUES (?, ?, ?)",
            (artist_id, photo_id, title),
        )

    async def delete(self, item_id: int) -> None:
        await self.db.execute("DELETE FROM portfolio WHERE id = ?", (item_id,))

    async def count_for_artist(self, artist_id: int) -> int:
        return int(
            await self.db.scalar(
                "SELECT COUNT(*) FROM portfolio WHERE artist_id = ?", (artist_id,)
            )
        )
