"""Фильтры aiogram."""

from bot.filters.is_admin import IsAdmin, protect_admin_router

__all__ = ["IsAdmin", "protect_admin_router"]
