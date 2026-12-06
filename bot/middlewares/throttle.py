"""Антифлуд: не даёт заваливать бота десятками апдейтов в секунду."""

from __future__ import annotations

import time
from typing import Any, Awaitable, Callable

from aiogram import BaseMiddleware
from aiogram.types import CallbackQuery, TelegramObject


class ThrottleMiddleware(BaseMiddleware):
    def __init__(self, rate: float = 0.3, max_keys: int = 5000) -> None:
        self.rate = rate
        self.max_keys = max_keys
        self._last: dict[tuple[int, str], float] = {}

    async def __call__(
        self,
        handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
        event: TelegramObject,
        data: dict[str, Any],
    ) -> Any:
        user = data.get("event_from_user") or getattr(event, "from_user", None)
        if user is None:
            return await handler(event, data)

        key = (user.id, type(event).__name__)
        now = time.monotonic()
        if now - self._last.get(key, 0.0) < self.rate:
            if isinstance(event, CallbackQuery):
                try:
                    await event.answer()
                except Exception:  # noqa: BLE001 — протухший callback
                    pass
            return None

        self._last[key] = now
        if len(self._last) > self.max_keys:
            self._last.clear()

        return await handler(event, data)
