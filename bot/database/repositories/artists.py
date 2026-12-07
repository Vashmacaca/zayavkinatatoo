"""Мастера студии: имя, комментарий, фото и специализация по стилям."""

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

    # ---------- специализация по стилям ----------

    async def styles_of(self, artist_id: int) -> list[aiosqlite.Row]:
        """Стили, которые ведёт мастер (в порядке как в справочнике)."""
        return await self.db.fetch_all(
            """
            SELECT s.*
            FROM styles AS s
            JOIN artist_styles AS link ON link.style_id = s.id
            WHERE link.artist_id = ?
            ORDER BY s.position, s.id
            """,
            (artist_id,),
        )

    async def set_styles(self, artist_id: int, style_ids: list[int]) -> None:
        """Полностью заменяет набор стилей мастера."""
        unique_ids = list(dict.fromkeys(int(style_id) for style_id in style_ids))
        async with self.db.transaction():
            await self.db.execute(
                "DELETE FROM artist_styles WHERE artist_id = ?", (artist_id,)
            )
            await self.db.executemany(
                "INSERT OR IGNORE INTO artist_styles (artist_id, style_id) "
                "VALUES (?, ?)",
                [(artist_id, style_id) for style_id in unique_ids],
            )

    async def artists_by_style(self, style_id: int) -> list[aiosqlite.Row]:
        """Только активные мастера, которые ведут этот стиль."""
        return await self.db.fetch_all(
            """
            SELECT a.*
            FROM artists AS a
            JOIN artist_styles AS link ON link.artist_id = a.id
            WHERE link.style_id = ? AND a.is_active = 1
            ORDER BY a.id
            """,
            (style_id,),
        )
