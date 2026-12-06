"""Общие клавиатуры: главное меню, назад, отмена."""

from __future__ import annotations

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder

from bot.config import config


def main_menu_kb(is_admin: bool = False) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text="🖼 Эскизы", callback_data="catalog")
    kb.button(text="📝 Записаться", callback_data="bk:start")
    kb.button(text="📅 Мои записи", callback_data="my:list")
    kb.button(text="ℹ️ О салоне", callback_data="about")
    if is_admin:
        kb.button(text="🛠 Админ-панель", callback_data="adm:panel")
    kb.adjust(2, 2, 1)
    return kb.as_markup()


def about_kb() -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    if config.map_url:
        kb.button(text="📍 Открыть на карте", url=config.map_url)
    if config.support_contact:
        username = config.support_contact.lstrip("@")
        kb.button(text="💬 Написать мастеру", url=f"https://t.me/{username}")
    kb.button(text="🖼 Смотреть эскизы", callback_data="catalog")
    kb.button(text="⬅️ В меню", callback_data="menu")
    kb.adjust(1)
    return kb.as_markup()


def back_kb(callback_data: str, text: str = "⬅️ Назад") -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text=text, callback_data=callback_data)]]
    )


def cancel_kb(callback_data: str = "cancel", text: str = "✖️ Отмена") -> InlineKeyboardMarkup:
    return back_kb(callback_data, text)
