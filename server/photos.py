"""Фотографии для Mini App: подпись ссылок и кэш картинок из Telegram."""

from __future__ import annotations

import hashlib
import hmac
from io import BytesIO

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError

from bot.config import BASE_DIR, config

_cache: dict[str, bytes] = {}
_CACHE_LIMIT = 60


def sign_resource(kind: str, identity: str | int) -> str:
    """Подпись ссылки на картинку, чтобы её можно было открыть в <img>."""
    payload = f"{kind}:{identity}".encode("utf-8")
    return hmac.new(
        config.bot_token.encode("utf-8"), payload, hashlib.sha256
    ).hexdigest()[:16]


def check_signature(kind: str, identity: str | int, signature: str | None) -> bool:
    if not signature:
        return False
    return hmac.compare_digest(signature, sign_resource(kind, identity))


def media_url(kind: str, identity: str | int) -> str | None:
    return f"/media/{kind}/{identity}?s={sign_resource(kind, identity)}"


def local_photo_path(value: str | None):
    """Путь к загруженному файлу, если значение имеет вид 'file:uploads/x.jpg'."""
    if isinstance(value, str) and value.startswith("file:"):
        path = BASE_DIR / "data" / value[len("file:"):]
        if path.is_file():
            return path
    return None


async def telegram_photo(bot: Bot, file_id: str) -> bytes | None:
    """Скачивает фото из Telegram и держит небольшой кэш в памяти."""
    if file_id in _cache:
        return _cache[file_id]

    try:
        file = await bot.get_file(file_id)
        if not file.file_path:
            return None
        buffer = BytesIO()
        await bot.download_file(file.file_path, buffer)
    except TelegramAPIError:
        return None

    data = buffer.getvalue()
    if len(_cache) > _CACHE_LIMIT:
        _cache.clear()
    _cache[file_id] = data
    return data
