"""Старт: приветствие и кнопка открытия Mini App."""

from __future__ import annotations

from aiogram import F, Router
from aiogram.filters import Command, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    WebAppInfo,
)
from aiogram.utils.keyboard import InlineKeyboardBuilder

from bot.config import config

router = Router(name="start")


def welcome_text() -> str:
    lines = [
        f"🖤 <b>{config.salon_name}</b>",
        "",
        "Эскизы, мастера и запись на сеанс — в приложении внутри Telegram:",
        "выбираете работу, свободное время и мастера, подтверждаете — всё.",
        "",
        "Нажмите «Открыть приложение».",
    ]
    if config.address:
        lines += ["", f"📍 {config.address}"]
    if config.phone:
        lines.append(f"📞 {config.phone}")
    return "\n".join(lines)


def main_kb(is_admin: bool = False) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()

    if config.webapp_url:
        kb.row(
            InlineKeyboardButton(
                text="🖤 Открыть приложение",
                web_app=WebAppInfo(url=config.webapp_url),
            )
        )
    else:
        kb.row(
            InlineKeyboardButton(
                text="⚠️ Приложение не настроено", callback_data="noop"
            )
        )

    if config.support_contact:
        kb.row(
            InlineKeyboardButton(
                text="💬 Написать мастеру",
                url=f"https://t.me/{config.support_contact.lstrip('@')}",
            )
        )
    if is_admin:
        kb.row(
            InlineKeyboardButton(text="🛠 Админ-панель", callback_data="adm:panel")
        )
    kb.adjust(1)
    return kb.as_markup()


def _is_admin(tg_id: int | None) -> bool:
    return tg_id is not None and tg_id in config.admin_ids


def help_text() -> str:
    return (
        "<b>Как записаться</b>\n\n"
        "1. Откройте приложение кнопкой ниже.\n"
        "2. Выберите эскиз или опишите свою идею.\n"
        "3. Выберите дату, время и мастера.\n"
        "4. Оставьте имя и телефон — мастер подтвердит запись.\n\n"
        "Отменить запись можно в разделе «Мои записи» в приложении."
    )


@router.message(CommandStart())
async def cmd_start(message: Message, state: FSMContext) -> None:
    await state.clear()
    await message.answer(
        welcome_text(),
        reply_markup=main_kb(
            _is_admin(message.from_user.id if message.from_user else None)
        ),
    )


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    await message.answer(
        help_text(),
        reply_markup=main_kb(
            _is_admin(message.from_user.id if message.from_user else None)
        ),
    )


@router.callback_query(F.data == "menu")
async def cb_menu(call: CallbackQuery, state: FSMContext) -> None:
    await call.answer()
    await state.clear()
    markup = main_kb(_is_admin(call.from_user.id if call.from_user else None))

    if call.message is None:
        return
    try:
        await call.message.edit_text(welcome_text(), reply_markup=markup)
    except Exception:  # noqa: BLE001 — сообщение могло устареть
        await call.message.answer(welcome_text(), reply_markup=markup)


@router.callback_query(F.data == "cancel")
async def cb_cancel(call: CallbackQuery, state: FSMContext) -> None:
    await call.answer("Отменено")
    await state.clear()
    markup = main_kb(_is_admin(call.from_user.id if call.from_user else None))
    if call.message is None:
        return
    try:
        await call.message.edit_text(welcome_text(), reply_markup=markup)
    except Exception:  # noqa: BLE001
        await call.message.answer(welcome_text(), reply_markup=markup)


@router.callback_query(F.data == "noop")
async def cb_noop(call: CallbackQuery) -> None:
    await call.answer(
        "Приложение ещё не настроено: задайте WEBAPP_URL в .env", show_alert=True
    )
