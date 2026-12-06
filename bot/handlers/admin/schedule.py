"""Админка: график — закрытые дни и отдельные занятые часы.

Клиенты иногда записываются напрямую по телефону. Такие часы мастер
отмечает вручную, и бот перестаёт предлагать их в календаре.
"""

from __future__ import annotations

from aiogram import F, Router
from aiogram.types import CallbackQuery

from bot.database.db import Database
from bot.database.repositories.blocked_slots import BlockedSlotRepository
from bot.database.repositories.bookings import BookingRepository
from bot.database.repositories.closed_days import ClosedDayRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import schedule_day_kb, schedule_days_kb
from bot.utils.slots import future_days, human_date_long, work_slots
from bot.utils.telegram import replace_message

router = protect_admin_router(Router(name="admin_schedule"))

DAYS_SHOWN = 14


async def _show_days(call: CallbackQuery, db: Database) -> None:
    days = future_days()[:DAYS_SHOWN]
    if not days:
        await replace_message(
            call,
            "📅 <b>График</b>\n\nБлижайших рабочих дней нет — проверьте CLOSED_WEEKDAYS.",
            schedule_days_kb([], set(), set()),
        )
        return

    closed_repo = ClosedDayRepository(db)
    closed = {row["date"] for row in await closed_repo.list_from(days[0])} & set(days)

    counts = await BlockedSlotRepository(db).counts_between(days[0], days[-1])
    total = len(work_slots())
    partial = {
        date
        for date, count in counts.items()
        if 0 < count < total and date in days and date not in closed
    }

    text = (
        "📅 <b>График</b>\n\n"
        "🟢 день открыт · 🟡 часть часов занята · 🔴 день закрыт\n\n"
        "Нажмите на день, чтобы закрыть его целиком или отметить отдельные "
        "занятые часы — например, клиент записался по телефону.\n\n"
        "Постоянные выходные задаются в .env (CLOSED_WEEKDAYS)."
    )
    await replace_message(call, text, schedule_days_kb(days, closed, partial))


async def _show_day(call: CallbackQuery, db: Database, date: str) -> None:
    slots = work_slots()
    day_closed = await ClosedDayRepository(db).is_closed(date)
    blocked = await BlockedSlotRepository(db).times(date)
    taken = await BookingRepository(db).taken_times(date)

    if day_closed:
        text = (
            f"📅 <b>{human_date_long(date)}</b>\n\n"
            "🔴 День закрыт: записи в этот день нет.\n\n"
            "Откройте день, если хотите управлять отдельными часами."
        )
    else:
        free = [slot for slot in slots if slot not in blocked and slot not in taken]
        text = (
            f"📅 <b>{human_date_long(date)}</b>\n\n"
            f"🟢 свободно: {len(free)} · 🔴 занято вручную: {len(blocked)} · "
            f"🟠 записей в боте: {len(taken)}\n\n"
            "Нажмите на час, чтобы отметить его занятым (клиент записался по "
            "телефону) или снова свободным.\n\n"
            "🟠 — час занят реальной записью через бота, освободить его здесь "
            "нельзя: измените статус записи в разделе «Записи»."
        )

    await replace_message(call, text, schedule_day_kb(date, slots, blocked, taken, day_closed))


@router.callback_query(F.data == "adm:schedule")
async def cb_schedule(call: CallbackQuery, db: Database) -> None:
    await _show_days(call, db)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:day:\d{4}-\d{2}-\d{2}$"))
async def cb_day(call: CallbackQuery, db: Database) -> None:
    date = call.data.split(":", 2)[2]
    await _show_day(call, db, date)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:day:toggle:\d{4}-\d{2}-\d{2}$"))
async def cb_day_toggle(call: CallbackQuery, db: Database) -> None:
    date = call.data.split(":", 3)[3]
    repo = ClosedDayRepository(db)

    if await repo.is_closed(date):
        await repo.remove(date)
        await call.answer(f"{human_date_long(date)} открыт")
    else:
        await repo.add(date, reason="Выходной")
        await call.answer(f"{human_date_long(date)} закрыт")

    await _show_day(call, db, date)


@router.callback_query(
    F.data.regexp(r"^adm:slot:toggle:\d{4}-\d{2}-\d{2}:\d{2}:\d{2}$")
)
async def cb_slot_toggle(call: CallbackQuery, db: Database) -> None:
    parts = call.data.split(":")
    date = parts[3]
    time = f"{parts[4]}:{parts[5]}"

    if time not in work_slots():
        await call.answer("Такого часа нет в графике", show_alert=True)
        return
    if await ClosedDayRepository(db).is_closed(date):
        await call.answer("День закрыт — сначала откройте его", show_alert=True)
        return
    if await BookingRepository(db).slot_busy(date, time):
        await call.answer(
            "Это время занято записью через бота. Освободите её в разделе «Записи».",
            show_alert=True,
        )
        return

    blocked = await BlockedSlotRepository(db).toggle(
        date, time, reason="Занято: запись по телефону"
    )
    await call.answer(
        "🔴 Час закрыт — бот не предложит его клиентам"
        if blocked
        else "🟢 Час снова свободен"
    )

    await _show_day(call, db, date)
