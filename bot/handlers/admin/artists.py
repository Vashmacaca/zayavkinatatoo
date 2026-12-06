"""Админка: мастера — имя, комментарий, фото, скрытие, удаление."""

from __future__ import annotations

import math

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from bot.database.db import Database
from bot.database.repositories.artists import ArtistRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import (
    artist_item_kb,
    artist_photo_kb,
    artists_admin_kb,
    confirm_kb,
)
from bot.keyboards.common import cancel_kb
from bot.states.admin import ArtistAdd, ArtistEdit
from bot.utils.telegram import replace_message, safe_edit_photo
from bot.utils.texts import esc

router = protect_admin_router(Router(name="admin_artists"))

PAGE_SIZE = 6

FIELD_HINTS = {
    "name": "Отправьте новое имя мастера.",
    "comment": "Отправьте новый комментарий. «-», чтобы очистить.",
    "photo_id": "Отправьте новое фото мастера. «-», чтобы удалить фото.",
}

LIST_TEXT = (
    "🧑‍🎨 <b>Мастера</b>\n\n"
    "🟢 — принимает клиентов, 🔴 — скрыт, 📷 — есть фото.\n"
    "Нажмите на мастера для управления."
)


def _card_text(artist) -> str:
    lines = [
        f"{'🟢' if artist['is_active'] else '🔴'} <b>{esc(artist['name'])}</b>",
        "",
        f"ID: <code>{artist['id']}</code>",
        f"Статус: {'принимает клиентов' if artist['is_active'] else 'скрыт'}",
        f"Фото: {'есть' if artist['photo_id'] else 'нет'}",
    ]
    if artist["comment"]:
        lines += ["", esc(artist["comment"])]
    else:
        lines += ["", "<i>Комментарий не заполнен</i>"]
    return "\n".join(lines)


async def _show_list(target, db: Database, page: int = 0) -> None:
    artists = await ArtistRepository(db).list_all()

    pages = max(1, math.ceil(len(artists) / PAGE_SIZE))
    page = max(0, min(page, pages - 1))
    chunk = artists[page * PAGE_SIZE : (page + 1) * PAGE_SIZE]

    text = LIST_TEXT
    if not artists:
        text += "\n\nМастеров пока нет — добавьте первого."
    elif pages > 1:
        text += f"\n\nСтраница {page + 1} из {pages}."

    markup = artists_admin_kb(chunk, page, pages)

    if isinstance(target, CallbackQuery):
        await replace_message(target, text, markup)
    else:
        await target.answer(text, reply_markup=markup)


async def _send_card(message: Message, db: Database, artist_id: int) -> None:
    artist = await ArtistRepository(db).get(artist_id)
    if artist is None:
        await message.answer("Мастер не найден.")
        return

    if artist["photo_id"]:
        await message.answer_photo(
            photo=artist["photo_id"],
            caption=_card_text(artist),
            reply_markup=artist_item_kb(artist),
        )
    else:
        await message.answer(_card_text(artist), reply_markup=artist_item_kb(artist))


@router.callback_query(F.data == "adm:artists")
async def cb_list(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    await state.clear()
    await _show_list(call, db, 0)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:artists:\d+$"))
async def cb_list_page(call: CallbackQuery, db: Database) -> None:
    page = int(call.data.split(":")[2])
    await _show_list(call, db, page)
    await call.answer()


@router.callback_query(F.data == "adm:artist:add")
async def cb_add(call: CallbackQuery, state: FSMContext) -> None:
    await state.clear()
    await state.set_state(ArtistAdd.name)
    await replace_message(
        call,
        "🧑‍🎨 <b>Новый мастер</b> · шаг 1/3\n\n"
        "Отправьте имя мастера, например: «Аня».",
        cancel_kb(),
    )
    await call.answer()


@router.message(ArtistAdd.name)
async def msg_name(message: Message, state: FSMContext) -> None:
    name = (message.text or "").strip()
    if not 2 <= len(name) <= 60:
        await message.answer(
            "Имя должно быть от 2 до 60 символов.", reply_markup=cancel_kb()
        )
        return

    await state.update_data(name=name)
    await state.set_state(ArtistAdd.comment)
    await message.answer(
        "Шаг 2/3. Отправьте комментарий: специализация, опыт, пожелания.\n"
        "Если не нужно — отправьте «-».",
        reply_markup=cancel_kb(),
    )


@router.message(ArtistAdd.comment)
async def msg_comment(message: Message, state: FSMContext) -> None:
    raw = (message.text or "").strip()
    comment = "" if raw == "-" else raw
    if len(comment) > 500:
        await message.answer(
            "Слишком длинный комментарий (до 500 символов).",
            reply_markup=cancel_kb(),
        )
        return

    await state.update_data(comment=comment)
    await state.set_state(ArtistAdd.photo)
    await message.answer(
        "Шаг 3/3. Отправьте фото мастера — клиенты увидят его при выборе.",
        reply_markup=artist_photo_kb(),
    )


@router.message(ArtistAdd.photo, F.photo)
async def msg_photo(message: Message, state: FSMContext, db: Database) -> None:
    data = await state.get_data()
    await state.clear()

    artist_id = await ArtistRepository(db).create(
        name=data["name"],
        comment=data.get("comment", ""),
        photo_id=message.photo[-1].file_id,
    )

    await message.answer(f"✅ Мастер «{esc(data['name'])}» добавлен.")
    await _send_card(message, db, artist_id)
    await _show_list(message, db, 0)


@router.callback_query(ArtistAdd.photo, F.data == "adm:artist:nophoto")
async def cb_nophoto(call: CallbackQuery, state: FSMContext, db: Database) -> None:
    data = await state.get_data()
    await state.clear()

    artist_id = await ArtistRepository(db).create(
        name=data["name"], comment=data.get("comment", ""), photo_id=None
    )

    await call.answer("Мастер добавлен")
    if call.message is not None:
        await call.message.answer(f"✅ Мастер «{esc(data['name'])}» добавлен.")
        await _send_card(call.message, db, artist_id)
        await _show_list(call.message, db, 0)


@router.message(ArtistAdd.photo)
async def msg_photo_fallback(message: Message) -> None:
    await message.answer(
        "Отправьте фото или нажмите «⏭ Без фото».", reply_markup=artist_photo_kb()
    )


@router.callback_query(F.data.regexp(r"^adm:artist:\d+$"))
async def cb_item(call: CallbackQuery, db: Database) -> None:
    artist_id = int(call.data.split(":")[2])
    artist = await ArtistRepository(db).get(artist_id)
    if artist is None:
        await call.answer("Мастер не найден", show_alert=True)
        return
    await safe_edit_photo(call, artist["photo_id"], _card_text(artist), artist_item_kb(artist))
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:arted:\d+:(name|comment|photo_id)$"))
async def cb_edit(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    _, _, raw_id, field = call.data.split(":")
    artist_id = int(raw_id)
    artist = await ArtistRepository(db).get(artist_id)
    if artist is None:
        await call.answer("Мастер не найден", show_alert=True)
        return

    await state.clear()
    await state.set_state(ArtistEdit.value)
    await state.update_data(artist_id=artist_id, field=field)
    await replace_message(
        call,
        f"✏️ <b>{esc(artist['name'])}</b>\n\n"
        f"{FIELD_HINTS.get(field, 'Новое значение:')}",
        cancel_kb(),
    )
    await call.answer()


@router.message(ArtistEdit.value)
async def msg_edit_value(message: Message, state: FSMContext, db: Database) -> None:
    data = await state.get_data()
    artist_id = int(data.get("artist_id", 0))
    field = data.get("field", "")

    artists = ArtistRepository(db)
    artist = await artists.get(artist_id)
    if artist is None:
        await state.clear()
        await message.answer("Мастер не найден.")
        return

    raw = (message.text or "").strip()

    if field == "name":
        if not 2 <= len(raw) <= 60:
            await message.answer(
                "Имя должно быть от 2 до 60 символов.", reply_markup=cancel_kb()
            )
            return
        await artists.rename(artist_id, raw)
    elif field == "comment":
        comment = "" if raw == "-" else raw
        if len(comment) > 500:
            await message.answer(
                "Слишком длинный комментарий (до 500 символов).",
                reply_markup=cancel_kb(),
            )
            return
        await artists.set_comment(artist_id, comment)
    elif field == "photo_id":
        if message.photo:
            await artists.set_photo(artist_id, message.photo[-1].file_id)
        elif raw == "-":
            await artists.set_photo(artist_id, None)
        else:
            await message.answer(
                "Отправьте фото или «-», чтобы удалить текущее.",
                reply_markup=cancel_kb(),
            )
            return
    else:
        await state.clear()
        return

    await state.clear()
    await message.answer("✅ Сохранено.")
    await _send_card(message, db, artist_id)


@router.callback_query(F.data.regexp(r"^adm:artist:toggle:\d+$"))
async def cb_toggle(call: CallbackQuery, db: Database) -> None:
    artist_id = int(call.data.split(":")[3])
    artists = ArtistRepository(db)
    artist = await artists.get(artist_id)
    if artist is None:
        await call.answer("Мастер не найден", show_alert=True)
        return

    await artists.set_active(artist_id, not artist["is_active"])
    await call.answer("Готово")
    await _show_list(call, db, 0)


@router.callback_query(F.data.regexp(r"^adm:artist:del:\d+$"))
async def cb_delete(call: CallbackQuery, db: Database) -> None:
    artist_id = int(call.data.split(":")[3])
    artist = await ArtistRepository(db).get(artist_id)
    if artist is None:
        await call.answer("Мастер не найден", show_alert=True)
        return

    await replace_message(
        call,
        f"⚠️ Удалить мастера «{esc(artist['name'])}»?\n\n"
        "Записи клиентов сохранятся, но перестанут показывать имя мастера.",
        confirm_kb(
            f"adm:artist:delok:{artist_id}", f"adm:artist:{artist_id}", "🗑 Да, удалить"
        ),
    )
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:artist:delok:\d+$"))
async def cb_delete_confirm(call: CallbackQuery, db: Database) -> None:
    artist_id = int(call.data.split(":")[3])
    await ArtistRepository(db).delete(artist_id)
    await call.answer("Мастер удалён")
    await _show_list(call, db, 0)
