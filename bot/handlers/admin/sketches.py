"""Админка: эскизы — добавление с фото, правка, количество, скрытие, удаление."""

from __future__ import annotations

import math

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, Message
from aiogram.utils.keyboard import InlineKeyboardBuilder

from bot.database.db import Database
from bot.database.repositories.sketches import SketchRepository, check_quantity
from bot.database.repositories.styles import StyleRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import (
    confirm_kb,
    sketch_admin_kb,
    sketches_admin_kb,
)
from bot.keyboards.common import cancel_kb
from bot.states.admin import SketchAdd, SketchEdit
from bot.utils.telegram import safe_edit
from bot.utils.texts import esc, money
from bot.utils.validation import parse_price, parse_size, parse_title

router = protect_admin_router(Router(name="admin_sketches"))

PAGE_SIZE = 8

FIELD_HINTS = {
    "title": "Отправьте новое название эскиза.",
    "description": "Отправьте новое описание. «-», чтобы очистить.",
    "size_cm": "Укажите размер, например: 12 см. «-», чтобы очистить.",
    "price": "Отправьте новую цену числом, например: 8000. «0» — по договорённости.",
    "quantity": (
        "Отправьте количество в наличии числом от 0 до 999.\n"
        "«0» — эскиз закончился: записаться на него нельзя."
    ),
    "photo_id": "Отправьте новое фото эскиза.",
}


def _card_text(sketch, style) -> str:
    """Карточка эскиза: только «В наличии: N шт.» или «Закончился»."""
    quantity = int(sketch["quantity"] or 0)
    in_stock = bool(sketch["is_active"]) and quantity > 0
    lines = [
        f"{'🟢' if sketch['is_active'] else '🔴'} <b>{esc(sketch['title'])}</b>",
        "",
        f"ID: <code>{sketch['id']}</code>",
        f"Стиль: {style['emoji'] if style else '—'} "
        f"{esc(style['title']) if style else '—'}",
        (
            f"В наличии: <b>{quantity} шт.</b>"
            if in_stock
            else "<b>Закончился</b>"
        ),
        f"Цена: <b>{money(sketch['price']) if int(sketch['price'] or 0) else 'по договорённости'}</b>",
    ]
    if sketch["size_cm"]:
        lines.append(f"Размер: {esc(sketch['size_cm'])}")
    if sketch["description"]:
        lines += ["", esc(sketch["description"])]
    return "\n".join(lines)


async def _show_styles(call: CallbackQuery, db: Database) -> None:
    styles = await StyleRepository(db).list_all()
    kb = InlineKeyboardBuilder()
    for style in styles:
        mark = "🟢" if style["is_active"] else "🔴"
        kb.button(
            text=f"{mark} {style['emoji']} {style['title']}",
            callback_data=f"adm:sk:list:{style['id']}:0",
        )
    kb.adjust(1)
    kb.row(InlineKeyboardButton(text="⬅️ Назад", callback_data="adm:panel"))

    text = "🖼 <b>Эскизы</b>\n\nВыберите стиль:"
    if not styles:
        text = (
            "🖼 <b>Эскизы</b>\n\n"
            "Сначала создайте стиль — эскизы живут внутри стилей."
        )
    await safe_edit(call, text, kb.as_markup())


async def _show_list(
    target: CallbackQuery | Message, db: Database, style_id: int, page: int
) -> None:
    style = await StyleRepository(db).get(style_id)
    if style is None:
        if isinstance(target, CallbackQuery):
            await target.answer("Стиль не найден", show_alert=True)
        return

    sketches = await SketchRepository(db).list_by_style(
        style_id, only_available=False, only_active=False
    )
    pages = max(1, math.ceil(len(sketches) / PAGE_SIZE))
    page = max(0, min(page, pages - 1))
    chunk = sketches[page * PAGE_SIZE : (page + 1) * PAGE_SIZE]

    text = (
        f"🖼 <b>{style['emoji']} {esc(style['title'])}</b>\n\n"
        f"Эскизов: {len(sketches)}. Нажмите на эскиз для управления."
    )
    markup = sketches_admin_kb(chunk, style_id, page, pages)

    if isinstance(target, CallbackQuery):
        await safe_edit(target, text, markup)
    else:
        await target.answer(text, reply_markup=markup)


async def _send_card(message: Message, db: Database, sketch_id: int) -> None:
    sketch = await SketchRepository(db).get(sketch_id)
    if sketch is None:
        await message.answer("Эскиз не найден.")
        return
    style = await StyleRepository(db).get(int(sketch["style_id"]))
    await message.answer(
        _card_text(sketch, style), reply_markup=sketch_admin_kb(sketch)
    )


# ---------- навигация ----------


@router.callback_query(F.data == "adm:sk")
async def cb_root(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    await state.clear()
    await _show_styles(call, db)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:sk:list:\d+:\d+$"))
async def cb_list(call: CallbackQuery, db: Database) -> None:
    _, _, _, raw_style, raw_page = call.data.split(":")
    await _show_list(call, db, int(raw_style), int(raw_page))
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:sk:\d+$"))
async def cb_card(call: CallbackQuery, db: Database) -> None:
    sketch_id = int(call.data.split(":")[2])
    sketch = await SketchRepository(db).get(sketch_id)
    if sketch is None:
        await call.answer("Эскиз не найден", show_alert=True)
        return
    style = await StyleRepository(db).get(int(sketch["style_id"]))
    await safe_edit(call, _card_text(sketch, style), sketch_admin_kb(sketch))
    await call.answer()


# ---------- добавление ----------


@router.callback_query(F.data.regexp(r"^adm:sk:new:\d+$"))
async def cb_new(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    style_id = int(call.data.split(":")[3])
    style = await StyleRepository(db).get(style_id)
    if style is None:
        await call.answer("Стиль не найден", show_alert=True)
        return

    await state.clear()
    await state.set_state(SketchAdd.title)
    await state.update_data(style_id=style_id)
    await safe_edit(
        call,
        f"🖼 <b>Новый эскиз</b> · {style['emoji']} {esc(style['title'])}\n\n"
        "Шаг 1/5. Отправьте название эскиза.",
        cancel_kb(),
    )
    await call.answer()


@router.message(SketchAdd.title)
async def msg_title(message: Message, state: FSMContext) -> None:
    try:
        title = parse_title(message.text or "")
    except ValueError as exc:
        await message.answer(str(exc), reply_markup=cancel_kb())
        return
    await state.update_data(title=title)
    await state.set_state(SketchAdd.description)
    await message.answer(
        "Шаг 2/5. Отправьте описание эскиза.\n"
        "Если не нужно — отправьте «-».",
        reply_markup=cancel_kb(),
    )


@router.message(SketchAdd.description)
async def msg_description(message: Message, state: FSMContext) -> None:
    description = (message.text or "").strip()
    if description == "-":
        description = ""
    if len(description) > 700:
        await message.answer(
            "Слишком длинное описание (до 700 символов).", reply_markup=cancel_kb()
        )
        return
    await state.update_data(description=description)
    await state.set_state(SketchAdd.size)
    await message.answer(
        "Шаг 3/5. Укажите размер, например: «12 см» или «до 15 см».\n"
        "Если не указывать — отправьте «-».",
        reply_markup=cancel_kb(),
    )


@router.message(SketchAdd.size)
async def msg_size(message: Message, state: FSMContext) -> None:
    try:
        size = parse_size(message.text or "")
    except ValueError as exc:
        await message.answer(str(exc), reply_markup=cancel_kb())
        return
    await state.update_data(size_cm=size)
    await state.set_state(SketchAdd.price)
    await message.answer(
        "Шаг 4/5. Отправьте цену числом, например: 8000.\n"
        "Если цена по договорённости — отправьте «0».",
        reply_markup=cancel_kb(),
    )


@router.message(SketchAdd.price)
async def msg_price(message: Message, state: FSMContext) -> None:
    try:
        price = parse_price(message.text or "")
    except ValueError as exc:
        await message.answer(str(exc), reply_markup=cancel_kb())
        return
    await state.update_data(price=price)
    await state.set_state(SketchAdd.photo)
    await message.answer(
        "Шаг 5/5. Отправьте фото эскиза — это обязательный шаг.",
        reply_markup=cancel_kb(),
    )


@router.message(SketchAdd.photo, F.photo)
async def msg_photo(message: Message, state: FSMContext, db: Database) -> None:
    file_id = message.photo[-1].file_id
    data = await state.get_data()
    await state.clear()

    sketch_id = await SketchRepository(db).create(
        style_id=int(data["style_id"]),
        title=data["title"],
        photo_id=file_id,
        description=data.get("description", ""),
        size_cm=data.get("size_cm", ""),
        price=int(data.get("price", 0)),
    )

    # После создания показываем только карточку эскиза — без лишних сообщений
    await _send_card(message, db, sketch_id)


@router.message(SketchAdd.photo)
async def msg_photo_fallback(message: Message) -> None:
    await message.answer(
        "Эскиз без фото нельзя опубликовать. Отправьте фото.", reply_markup=cancel_kb()
    )


# ---------- редактирование ----------


@router.callback_query(F.data.regexp(r"^adm:sked:\d+:(title|description|size_cm|price|photo_id|quantity)$"))
async def cb_edit(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    _, _, raw_id, field = call.data.split(":")
    sketch_id = int(raw_id)
    sketch = await SketchRepository(db).get(sketch_id)
    if sketch is None:
        await call.answer("Эскиз не найден", show_alert=True)
        return

    await state.clear()
    await state.set_state(SketchEdit.value)
    await state.update_data(sketch_id=sketch_id, field=field)
    await safe_edit(
        call,
        f"✏️ <b>{esc(sketch['title'])}</b>\n\n"
        f"{FIELD_HINTS.get(field, 'Новое значение:')}",
        cancel_kb(),
    )
    await call.answer()


@router.message(SketchEdit.value)
async def msg_edit_value(message: Message, state: FSMContext, db: Database) -> None:
    data = await state.get_data()
    sketch_id = int(data.get("sketch_id", 0))
    field = data.get("field", "")

    sketches = SketchRepository(db)
    sketch = await sketches.get(sketch_id)
    if sketch is None:
        await state.clear()
        await message.answer("Эскиз не найден.")
        return

    raw = (message.text or "").strip()
    value: object

    if field == "price":
        try:
            value = parse_price(raw)
        except ValueError as exc:
            await message.answer(str(exc), reply_markup=cancel_kb())
            return
    elif field == "title":
        try:
            value = parse_title(raw)
        except ValueError as exc:
            await message.answer(str(exc), reply_markup=cancel_kb())
            return
    elif field == "description":
        value = "" if raw == "-" else raw
        if len(str(value)) > 700:
            await message.answer(
                "Слишком длинное описание (до 700 символов).",
                reply_markup=cancel_kb(),
            )
            return
    elif field == "size_cm":
        try:
            value = parse_size(raw)
        except ValueError as exc:
            await message.answer(str(exc), reply_markup=cancel_kb())
            return
    elif field == "quantity":
        # Склад: 0…999. Ноль означает «эскиз закончился»
        try:
            value = check_quantity(raw)
        except ValueError as exc:
            await message.answer(str(exc), reply_markup=cancel_kb())
            return
    elif field == "photo_id":
        if message.photo:
            value = message.photo[-1].file_id
        else:
            await message.answer(
                "Отправьте фото эскиза.", reply_markup=cancel_kb()
            )
            return
    else:
        await state.clear()
        return

    if field == "quantity":
        # Количество меняем через set_quantity: он же пересчитает статус
        await sketches.set_quantity(sketch_id, int(value))
    else:
        await sketches.update(sketch_id, **{field: value})
    await state.clear()

    await message.answer("✅ Сохранено.")
    await _send_card(message, db, sketch_id)


# ---------- статусы и удаление ----------


@router.callback_query(F.data.regexp(r"^adm:sk:toggle:\d+$"))
async def cb_toggle(call: CallbackQuery, db: Database) -> None:
    sketch_id = int(call.data.split(":")[3])
    sketches = SketchRepository(db)
    sketch = await sketches.get(sketch_id)
    if sketch is None:
        await call.answer("Эскиз не найден", show_alert=True)
        return

    await sketches.set_active(sketch_id, not sketch["is_active"])
    await call.answer("Готово")
    await _show_list(call, db, int(sketch["style_id"]), 0)


@router.callback_query(F.data.regexp(r"^adm:sk:status:\d+:available$"))
async def cb_return_to_sale(call: CallbackQuery, db: Database) -> None:
    """Возврат в продажу = завоз одной штуки; статус пересчитается сам."""
    sketch_id = int(call.data.split(":")[3])

    sketches = SketchRepository(db)
    sketch = await sketches.get(sketch_id)
    if sketch is None:
        await call.answer("Эскиз не найден", show_alert=True)
        return

    # «Набит» больше не существует: наличие — это только количество
    await sketches.set_quantity(sketch_id, max(1, int(sketch["quantity"] or 0)))
    await call.answer("Эскиз снова в продаже")

    sketch = await sketches.get(sketch_id)
    style = await StyleRepository(db).get(int(sketch["style_id"])) if sketch else None
    if sketch is not None:
        await safe_edit(call, _card_text(sketch, style), sketch_admin_kb(sketch))


@router.callback_query(F.data.regexp(r"^adm:sk:del:\d+$"))
async def cb_delete(call: CallbackQuery, db: Database) -> None:
    sketch_id = int(call.data.split(":")[3])
    sketch = await SketchRepository(db).get(sketch_id)
    if sketch is None:
        await call.answer("Эскиз не найден", show_alert=True)
        return

    await safe_edit(
        call,
        f"⚠️ Удалить эскиз «{esc(sketch['title'])}»?\n\n"
        "Он исчезнет из каталога. Записи клиентов сохранятся.",
        confirm_kb(
            f"adm:sk:delok:{sketch_id}", f"adm:sk:{sketch_id}", "🗑 Да, удалить"
        ),
    )
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:sk:delok:\d+$"))
async def cb_delete_confirm(call: CallbackQuery, db: Database) -> None:
    sketch_id = int(call.data.split(":")[3])
    sketch = await SketchRepository(db).get(sketch_id)
    style_id = int(sketch["style_id"]) if sketch is not None else 0

    await SketchRepository(db).delete(sketch_id)
    await call.answer("Эскиз удалён")

    if style_id:
        await _show_list(call, db, style_id, 0)
    else:
        await _show_styles(call, db)
