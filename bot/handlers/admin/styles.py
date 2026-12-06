"""Админка: стили — создание, скрытие, удаление."""

from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from bot.database.db import Database
from bot.database.repositories.styles import StyleRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import confirm_kb, style_item_kb, styles_admin_kb
from bot.keyboards.common import cancel_kb
from bot.states.admin import StyleAdd
from bot.utils.telegram import safe_edit
from bot.utils.texts import esc

router = protect_admin_router(Router(name="admin_styles"))


async def _show_list(target: CallbackQuery | Message, db: Database) -> None:
    styles = await StyleRepository(db).list_all()
    text = (
        "🎨 <b>Стили</b>\n\n"
        "🟢 — виден клиентам, 🔴 — скрыт.\n"
        "Нажмите на стиль для управления."
    )
    if not styles:
        text += "\n\nСтилей пока нет — добавьте первый."
    markup = styles_admin_kb(styles)

    if isinstance(target, CallbackQuery):
        await safe_edit(target, text, markup)
    else:
        await target.answer(text, reply_markup=markup)


@router.callback_query(F.data == "adm:styles")
async def cb_list(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    await state.clear()
    await _show_list(call, db)
    await call.answer()


@router.callback_query(F.data == "adm:style:add")
async def cb_add(call: CallbackQuery, state: FSMContext) -> None:
    await state.clear()
    await state.set_state(StyleAdd.title)
    await safe_edit(
        call,
        "🎨 <b>Новый стиль</b> · шаг 1/2\n\n"
        "Отправьте название, например: «Лайнворк».",
        cancel_kb(),
    )
    await call.answer()


@router.message(StyleAdd.title)
async def msg_title(message: Message, state: FSMContext) -> None:
    title = (message.text or "").strip()
    if not 2 <= len(title) <= 40:
        await message.answer(
            "Название должно быть от 2 до 40 символов.", reply_markup=cancel_kb()
        )
        return
    await state.update_data(title=title)
    await state.set_state(StyleAdd.emoji)
    await message.answer(
        "Шаг 2/2. Отправьте эмодзи для стиля (например 🖤).\n"
        "Если не нужно — отправьте «-».",
        reply_markup=cancel_kb(),
    )


@router.message(StyleAdd.emoji)
async def msg_emoji(message: Message, state: FSMContext, db: Database) -> None:
    raw = (message.text or "").strip()
    emoji = "🎨" if raw in {"-", ""} else raw[:4]

    data = await state.get_data()
    title = data.get("title", "Без названия")
    await state.clear()

    await StyleRepository(db).create(title=title, emoji=emoji)
    await message.answer(f"✅ Стиль «{esc(emoji)} {esc(title)}» создан.")
    await _show_list(message, db)


@router.callback_query(F.data.regexp(r"^adm:style:\d+$"))
async def cb_item(call: CallbackQuery, db: Database) -> None:
    style_id = int(call.data.split(":")[2])
    style = await StyleRepository(db).get(style_id)
    if style is None:
        await call.answer("Стиль не найден", show_alert=True)
        return

    text = (
        f"{style['emoji']} <b>{esc(style['title'])}</b>\n\n"
        f"ID: <code>{style['id']}</code>\n"
        f"Статус: {'🟢 активен' if style['is_active'] else '🔴 скрыт'}"
    )
    await safe_edit(call, text, style_item_kb(style))
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:style:toggle:\d+$"))
async def cb_toggle(call: CallbackQuery, db: Database) -> None:
    style_id = int(call.data.split(":")[3])
    styles = StyleRepository(db)
    style = await styles.get(style_id)
    if style is None:
        await call.answer("Стиль не найден", show_alert=True)
        return

    await styles.set_active(style_id, not style["is_active"])
    await call.answer("Готово")
    await _show_list(call, db)


@router.callback_query(F.data.regexp(r"^adm:style:del:\d+$"))
async def cb_delete(call: CallbackQuery, db: Database) -> None:
    style_id = int(call.data.split(":")[3])
    style = await StyleRepository(db).get(style_id)
    if style is None:
        await call.answer("Стиль не найден", show_alert=True)
        return

    await safe_edit(
        call,
        f"⚠️ Удалить стиль «{esc(style['title'])}»?\n\n"
        "Вместе с ним исчезнут все его эскизы. Действие необратимо.",
        confirm_kb(f"adm:style:delok:{style_id}", "adm:styles", "🗑 Да, удалить"),
    )
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:style:delok:\d+$"))
async def cb_delete_confirm(call: CallbackQuery, db: Database) -> None:
    style_id = int(call.data.split(":")[3])
    await StyleRepository(db).delete(style_id)
    await call.answer("Стиль удалён")
    await _show_list(call, db)
