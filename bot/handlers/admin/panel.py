"""Админ-панель: меню и статистика."""

from __future__ import annotations

import datetime

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from bot.config import config
from bot.database.db import Database
from bot.database.repositories.artists import ArtistRepository
from bot.database.repositories.bookings import BookingRepository
from bot.database.repositories.closed_days import ClosedDayRepository
from bot.database.repositories.sketches import SketchRepository
from bot.database.repositories.styles import StyleRepository
from bot.database.repositories.users import UserRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import admin_menu_kb
from bot.utils.slots import date_str
from bot.utils.telegram import replace_message
from bot.utils.texts import booking_status_label, money

router = protect_admin_router(Router(name="admin_panel"))


def panel_text() -> str:
    return (
        f"🛠 <b>Админ-панель</b> · {config.salon_name}\n\n"
        "• 🎨 стили и 🖼 эскизы — каталог\n"
        "• 📅 записи — заявки и статусы\n"
        "• 🚫 график — закрытые дни\n"
        "• 📣 рассылка клиентам"
    )


@router.message(Command("admin"))
async def cmd_admin(message: Message, state: FSMContext) -> None:
    await state.clear()
    await message.answer(panel_text(), reply_markup=admin_menu_kb())


@router.callback_query(F.data == "adm:panel")
async def cb_panel(call: CallbackQuery, state: FSMContext) -> None:
    await state.clear()
    await replace_message(call, panel_text(), admin_menu_kb())
    await call.answer()


@router.callback_query(F.data == "adm:stats")
async def cb_stats(call: CallbackQuery, db: Database) -> None:
    users = UserRepository(db)
    artists = ArtistRepository(db)
    styles = StyleRepository(db)
    sketches = SketchRepository(db)
    bookings = BookingRepository(db)
    closed = ClosedDayRepository(db)

    counts = await bookings.counts_by_status()
    today_date = datetime.date.today()
    today = date_str(today_date)
    week_end = date_str(today_date + datetime.timedelta(days=7))

    lines = [
        "📊 <b>Статистика студии</b>",
        "",
        f"👥 Клиентов в боте: <b>{await users.count()}</b>",
        f"🧑‍🎨 Мастеров: <b>{await artists.count()}</b>",
        f"🎨 Стилей: <b>{await styles.count()}</b>",
        f"🖼 Эскизов в продаже: <b>{await sketches.count()}</b> "
        f"(свободно {await sketches.count_available()})",
        f"📅 Записей всего: <b>{await bookings.count_all()}</b>",
        f"🗓 На ближайшую неделю: <b>{await bookings.count_for_period(today, week_end)}</b>",
        f"🚫 Закрытых дней: <b>{await closed.count()}</b>",
        "",
        f"💰 Потенциал по подтверждённым: <b>{money(await bookings.planned_sum())}</b>",
        f"✅ Выполнено на сумму: <b>{money(await bookings.done_sum())}</b>",
    ]

    if counts:
        lines += ["", "<b>Записи по статусам:</b>"]
        for status, count in sorted(counts.items()):
            lines.append(f"• {booking_status_label(status)}: {count}")
    else:
        lines += ["", "Записей пока нет."]

    await replace_message(call, "\n".join(lines), admin_menu_kb())
    await call.answer()
