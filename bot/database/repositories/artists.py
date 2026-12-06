"""Мастера студии: имя, комментарий и фото."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database


class ArtistRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def list_active(self) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM artists WHERE is_active = 1 ORDER BY id"
        )

    async def list_all(self) -> list[aiosqlite.Row]:
        return await self.db.fetch_all("SELECT * FROM artists ORDER BY id")

    async def get(self, artist_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one(
            "SELECT * FROM artists WHERE id = ?", (artist_id,)
        )

    async def create(
        self, name: str, comment: str = "", photo_id: str | None = None
    ) -> int:
        return await self.db.insert(
            "INSERT INTO artists (name, comment, photo_id) VALUES (?, ?, ?)",
            (name, comment, photo_id),
        )

    async def update(
        self,
        artist_id: int,
        name: str | None = None,
        comment: str | None = None,
    ) -> None:
        if name is not None:
            await self.rename(artist_id, name)
        if comment is not None:
            await self.set_comment(artist_id, comment)

    async def rename(self, artist_id: int, name: str) -> None:
        await self.db.execute(
            "UPDATE artists SET name = ? WHERE id = ?", (name, artist_id)
        )

    async def set_comment(self, artist_id: int, comment: str) -> None:
        await self.db.execute(
            "UPDATE artists SET comment = ? WHERE id = ?", (comment, artist_id)
        )

    async def set_photo(self, artist_id: int, photo_id: str | None) -> None:
        await self.db.execute(
            "UPDATE artists SET photo_id = ? WHERE id = ?", (photo_id, artist_id)
        )

    async def set_active(self, artist_id: int, active: bool) -> None:
        await self.db.execute(
            "UPDATE artists SET is_active = ? WHERE id = ?",
            (1 if active else 0, artist_id),
        )

    async def delete(self, artist_id: int) -> None:
        await self.db.execute("DELETE FROM artists WHERE id = ?", (artist_id,))

    async def count(self, only_active: bool = True) -> int:
        sql = "SELECT COUNT(*) FROM artists"
        if only_active:
            sql += " WHERE is_active = 1"
        return int(await self.db.scalar(sql))
