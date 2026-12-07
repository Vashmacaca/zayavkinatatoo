"""Общие клавиатуры: назад и отмена."""

from __future__ import annotations

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup


def back_kb(callback_data: str, text: str = "⬅️ Назад") -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text=text, callback_data=callback_data)]]
    )


def cancel_kb(callback_data: str = "cancel", text: str = "✖️ Отмена") -> InlineKeyboardMarkup:
    return back_kb(callback_data, text)
