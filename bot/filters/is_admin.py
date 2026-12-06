"""Доступ в админку: Telegram ID из ADMIN_IDS."""

from __future__ import annotations

from aiogram import Router
from aiogram.filters import BaseFilter

from bot.config import config


class IsAdmin(BaseFilter):
    async def __call__(self, event) -> bool:
        user = getattr(event, "from_user", None)
        return bool(user and user.id in config.admin_ids)


def protect_admin_router(router: Router) -> Router:
    """Вешает IsAdmin на все message/callback_query роутера.

    Так ни один админский хендлер не останется без проверки прав.
    """
    router.message.filter(IsAdmin())
    router.callback_query.filter(IsAdmin())
    return router
