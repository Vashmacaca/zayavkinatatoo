"""Ссылки на фото: file_id из Telegram или загруженный файл.

Mini App загружает референсы на сервер, поэтому в базе может лежать
значение вида ``file:uploads/<uuid>.jpg``. Для отправки в Telegram такое
значение превращается в FSInputFile.
"""

from __future__ import annotations

from aiogram.types import FSInputFile

from bot.config import BASE_DIR


def photo_ref(value):
    """file_id -> как есть; 'file:...' -> FSInputFile; пусто -> None."""
    if isinstance(value, str) and value.startswith("file:"):
        path = BASE_DIR / "data" / value[len("file:"):]
        if path.is_file():
            return FSInputFile(path)
        return None
    return value or None
