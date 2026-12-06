"""Регистрирует пользователя в БД и кладёт строку user в data."""

from __future__ import annotations

from typing import Any, Awaitable, Callable

from aiogram import BaseMiddleware
from aiogram.types import TelegramObject

from bot.database.repositories.users import UserRepository


class UserMiddleware(BaseMiddleware):
    def __init__(self, users: UserRepository) -> None:
        self.users = users

    async def __call__(
        self,
        handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
        event: TelegramObject,
        data: dict[str, Any],
    ) -> Any:
        tg_user = data.get("event_from_user") or getattr(event, "from_user", None)
        if tg_user is None or getattr(tg_user, "is_bot", False):
            return await handler(event, data)

        data["user"] = await self.users.ensure(
            tg_id=tg_user.id,
            username=tg_user.username,
            first_name=tg_user.first_name,
        )
        return await handler(event, data)
