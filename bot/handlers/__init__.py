"""Хендлеры бота: приветствие и кнопка Mini App."""

from aiogram import Router

from bot.handlers import start


def build_root_router() -> Router:
    root = Router(name="root")
    root.include_router(start.router)
    return root


__all__ = ["build_root_router"]
