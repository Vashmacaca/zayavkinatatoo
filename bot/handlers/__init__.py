"""Хендлеры бота: старт с Mini App и админ-панель."""

from aiogram import Router

from bot.handlers import start
from bot.handlers.admin import router as admin_router


def build_root_router() -> Router:
    root = Router(name="root")
    root.include_router(admin_router)
    root.include_router(start.router)
    return root


__all__ = ["build_root_router"]
