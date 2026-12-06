"""Стили татуировок (категории эскизов)."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database


class StyleRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def list_active(self) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM styles WHERE is_active = 1 ORDER BY position, id"
        )

    async def list_all(self) -> list[aiosqlite.Row]:
        return await self.db.fetch_all("SELECT * FROM styles ORDER BY position, id")

    async def get(self, style_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one("SELECT * FROM styles WHERE id = ?", (style_id,))

    async def create(
        self, title: str, emoji: str = "🎨", description: str = ""
    ) -> int:
        return await self.db.insert(
            "INSERT INTO styles (title, emoji, description) VALUES (?, ?, ?)",
            (title, emoji, description),
        )

    async def rename(self, style_id: int, title: str, emoji: str) -> None:
        await self.db.execute(
            "UPDATE styles SET title = ?, emoji = ? WHERE id = ?",
            (title, emoji, style_id),
        )

    async def set_active(self, style_id: int, active: bool) -> None:
        await self.db.execute(
            "UPDATE styles SET is_active = ? WHERE id = ?",
            (1 if active else 0, style_id),
        )

    async def delete(self, style_id: int) -> None:
        await self.db.execute("DELETE FROM styles WHERE id = ?", (style_id,))

    async def count(self) -> int:
        return int(await self.db.scalar("SELECT COUNT(*) FROM styles"))
