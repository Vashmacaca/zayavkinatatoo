"""Админка: записи — фильтры, карточка, смена статуса."""

from __future__ import annotations

from aiogram import F, Router
from aiogram.types import CallbackQuery

from bot.database.db import Database
from bot.database.repositories.artists import ArtistRepository
from bot.database.repositories.blocked_slots import BlockedSlotRepository
from bot.database.repositories.bookings import BookingRepository
from bot.database.repositories.closed_days import ClosedDayRepository
from bot.database.repositories.sketches import SketchRepository
from bot.database.repositories.users import UserRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import (
    booking_admin_kb,
    bookings_filters_kb,
    bookings_list_kb,
    clean_kb,
    confirm_kb,
)
from bot.services.booking_service import BookingError, BookingService
from bot.utils.photos import photo_ref
from bot.utils.slots import human_date
from bot.utils.telegram import replace_message, safe_edit_photo
from bot.utils.texts import booking_status_label, booking_summary, esc

router = protect_admin_router(Router(name="admin_bookings"))

STATUS_KEYS = {"all", "new", "confirmed", "done", "declined", "cancelled"}

# Ограничение Telegram на длину подписи к фото
CAPTION_LIMIT = 1000


def _photo_of(row):
    """Фото записи: референс клиента (файл или file_id) либо сам эскиз."""
    return photo_ref(row["custom_photo_id"] or row["sketch_photo"])


def _service(db: Database) -> BookingService:
    return BookingService(
        db=db,
        bookings=BookingRepository(db),
        sketches=SketchRepository(db),
        closed_days=ClosedDayRepository(db),
        blocked_slots=BlockedSlotRepository(db),
        artists=ArtistRepository(db),
    )


@router.callback_query(F.data == "adm:bookings")
async def cb_root(call: CallbackQuery, db: Database) -> None:
    counts = await BookingRepository(db).counts_by_status()
    await replace_message(
        call,
        "📅 <b>Записи</b>\n\nВыберите фильтр по статусу:",
        bookings_filters_kb(counts),
    )
    await call.answer()


@router.callback_query(
    F.data.regexp(r"^adm:bookings:(all|new|confirmed|done|declined|cancelled)$")
)
async def cb_list(call: CallbackQuery, db: Database) -> None:
    status = call.data.split(":")[2]
    bookings = BookingRepository(db)
    selected = None if status == "all" else status
    rows = await bookings.list_filtered(selected, limit=20)

    title = "все записи" if selected is None else booking_status_label(selected)
    if not rows:
        await replace_message(
            call,
            f"📅 <b>Записи</b>\n\nПо фильтру «{esc(title)}» ничего нет.",
            bookings_filters_kb(await bookings.counts_by_status()),
        )
        await call.answer()
        return

    await replace_message(
        call,
        f"📅 <b>Записи</b> · {esc(title)}\n\n"
        f"Показаны последние {len(rows)}. Нажмите на запись для деталей.",
        bookings_list_kb(rows, status),
    )
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:booking:\d+$"))
async def cb_detail(call: CallbackQuery, db: Database) -> None:
    booking_id = int(call.data.split(":")[2])
    bookings = BookingRepository(db)
    row = await bookings.with_sketch(booking_id)

    if row is None:
        await call.answer("Запись не найдена", show_alert=True)
        return

    user = await UserRepository(db).by_id(int(row["user_id"]))

    text = booking_summary(row, max_len=CAPTION_LIMIT)
    if user is not None and user["username"]:
        text += f"\nСвязаться: @{user['username']}"

    # Прикреплённое фото показывается вместе с записью: текст становится подписью
    await safe_edit_photo(call, _photo_of(row), text, booking_admin_kb(row))
    await call.answer()


@router.callback_query(
    F.data.regexp(r"^adm:bstat:\d+:(confirmed|done|declined|cancelled)$")
)
async def cb_set_status(call: CallbackQuery, db: Database) -> None:
    _, _, raw_id, status = call.data.split(":")
    booking_id = int(raw_id)

    try:
        await _service(db).change_status(booking_id, status)
    except BookingError as exc:
        await call.answer(str(exc), show_alert=True)
        return

    # Клиенту не пишем в чат: он увидит всплывающее уведомление,
    # когда откроет «Мои записи». Здесь отвечаем только админу.
    await call.answer(f"Статус: {booking_status_label(status)}")

    row = await BookingRepository(db).with_sketch(booking_id)
    if row is None:
        return

    await safe_edit_photo(
        call,
        _photo_of(row),
        booking_summary(row, max_len=CAPTION_LIMIT),
        booking_admin_kb(row),
    )

# ---------- очистка записей ----------

CLEAN_MODES = {
    "cancelled": ("cancelled", "declined"),
    "done": ("done",),
    "all": ("new", "confirmed", "done", "declined", "cancelled"),
}

CLEAN_TITLES = {
    "cancelled": "отменённые и отклонённые",
    "done": "выполненные",
    "all": "все записи",
}


async def _clean_counts(db: Database) -> dict[str, int]:
    bookings = BookingRepository(db)
    return {
        "cancelled": await bookings.count_by_statuses(CLEAN_MODES["cancelled"]),
        "done": await bookings.count_by_statuses(CLEAN_MODES["done"]),
        "all": await bookings.count_by_statuses(CLEAN_MODES["all"]),
    }


async def _show_clean(call: CallbackQuery, db: Database) -> None:
    counts = await _clean_counts(db)
    await replace_message(
        call,
        "🧹 <b>Очистка записей</b>\n\n"
        "Удалённые записи не восстанавливаются. Эскизы из активных записей "
        "снова вернутся в продажу.\n\n"
        f"Всего записей: <b>{counts['all']}</b>",
        clean_kb(counts),
    )


@router.callback_query(F.data == "adm:clean")
async def cb_clean(call: CallbackQuery, db: Database) -> None:
    await _show_clean(call, db)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:clean:(cancelled|done|all)$"))
async def cb_clean_confirm(call: CallbackQuery, db: Database) -> None:
    mode = call.data.split(":")[2]
    statuses = CLEAN_MODES[mode]
    count = await BookingRepository(db).count_by_statuses(statuses)

    if not count:
        await call.answer("Удалять нечего", show_alert=True)
        return

    await replace_message(
        call,
        f"⚠️ Удалить <b>{count}</b> записей ({CLEAN_TITLES[mode]})?\n\n"
        "Действие необратимо.",
        confirm_kb(f"adm:clean:do:{mode}", "adm:clean", "🗑 Да, удалить"),
    )
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:clean:do:(cancelled|done|all)$"))
async def cb_clean_do(call: CallbackQuery, db: Database) -> None:
    mode = call.data.split(":")[3]
    try:
        removed = await _service(db).purge(CLEAN_MODES[mode])
    except BookingError as exc:
        await call.answer(str(exc), show_alert=True)
        return

    await call.answer(f"Удалено записей: {removed}")
    await _show_clean(call, db)


@router.callback_query(F.data.regexp(r"^adm:booking:del:\d+$"))
async def cb_delete_booking(call: CallbackQuery, db: Database) -> None:
    booking_id = int(call.data.split(":")[3])
    booking = await BookingRepository(db).with_sketch(booking_id)
    if booking is None:
        await call.answer("Запись не найдена", show_alert=True)
        return

    when = f"{human_date(booking['date'])}, {booking['time']}"
    active_note = ""
    if booking["status"] in {"new", "confirmed"} and booking["sketch_id"]:
        active_note = "\n\nЭскиз вернётся в продажу."

    await replace_message(
        call,
        f"⚠️ Удалить запись №{booking_id}?\n\n"
        f"{esc(booking['customer_name'])} · {when}{active_note}\n\n"
        "Действие необратимо.",
        confirm_kb(
            f"adm:booking:delok:{booking_id}",
            f"adm:booking:{booking_id}",
            "🗑 Да, удалить",
        ),
    )
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:booking:delok:\d+$"))
async def cb_delete_booking_confirm(call: CallbackQuery, db: Database) -> None:
    booking_id = int(call.data.split(":")[3])
    try:
        await _service(db).delete_booking(booking_id)
    except BookingError as exc:
        await call.answer(str(exc), show_alert=True)
        return

    await call.answer("Запись удалена")
    counts = await BookingRepository(db).counts_by_status()
    await replace_message(
        call,
        "📅 <b>Записи</b>\n\nВыберите фильтр по статусу:",
        bookings_filters_kb(counts),
    )
