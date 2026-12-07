"""Админка: мастера — имя, комментарий, фото, стили, работы, скрытие."""

from __future__ import annotations

import logging
import math

from aiogram import F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, Message

from bot.database.db import Database
from bot.database.repositories.artists import ArtistRepository
from bot.database.repositories.portfolio import PortfolioRepository
from bot.database.repositories.styles import StyleRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import (
    artist_item_kb,
    artist_photo_kb,
    artist_styles_kb,
    artists_admin_kb,
    confirm_kb,
    portfolio_item_kb,
    portfolio_kb,
)
from bot.keyboards.common import cancel_kb
from bot.states.admin import ArtistAdd, ArtistEdit
from bot.utils.photos import photo_ref
from bot.utils.telegram import replace_message, safe_edit_photo
from bot.utils.texts import esc
from bot.utils.validation import parse_title

router = protect_admin_router(Router(name="admin_artists"))

logger = logging.getLogger(__name__)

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

NAME_MAX = 60
COMMENT_MAX = 500


class PortfolioAdd(StatesGroup):
    """Добавление работы в портфолио: ждём фото."""

    photo = State()


def _card_text(artist, styles) -> str:
    titles = [f"{style['emoji']} {esc(style['title'])}" for style in styles]
    lines = [
        f"{'🟢' if artist['is_active'] else '🔴'} <b>{esc(artist['name'])}</b>",
        "",
        f"ID: <code>{artist['id']}</code>",
        f"Статус: {'принимает клиентов' if artist['is_active'] else 'скрыт'}",
        f"Фото: {'есть' if artist['photo_id'] else 'нет'}",
        f"Стили: {', '.join(titles) if titles else 'не заданы'}",
    ]
    if artist["comment"]:
        lines += ["", esc(artist["comment"])]
    else:
        lines += ["", "<i>Комментарий не заполнен</i>"]
    return "\n".join(lines)


def _styles_text(artist, styles) -> str:
    header = f"🎨 <b>Стили мастера</b>\n🧑‍🎨 {esc(artist['name'])}\n\n"
    if not styles:
        return header + "Стилей пока нет — создайте их в разделе «🎨 Стили»."
    return (
        header
        + "✅ — мастер ведёт этот стиль, ⬜ — нет.\n"
        + "Нажмите на стиль, чтобы переключить."
    )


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
    artists = ArtistRepository(db)
    artist = await artists.get(artist_id)
    if artist is None:
        await message.answer("Мастер не найден.")
        return

    styles = await artists.styles_of(artist_id)
    markup = artist_item_kb(artist)
    photo = photo_ref(artist["photo_id"]) if artist["photo_id"] else None
    if photo is not None:
        await message.answer_photo(
            photo=photo,
            caption=_card_text(artist, styles),
            reply_markup=markup,
        )
    else:
        await message.answer(_card_text(artist, styles), reply_markup=markup)


async def _show_styles(
    target: CallbackQuery | Message, db: Database, artist_id: int
) -> None:
    artists = ArtistRepository(db)
    artist = await artists.get(artist_id)
    if artist is None:
        if isinstance(target, CallbackQuery):
            await target.answer("Мастер не найден", show_alert=True)
        return

    styles = await StyleRepository(db).list_all()
    selected = {
        int(style["id"]) for style in await artists.styles_of(artist_id)
    }
    markup = artist_styles_kb(artist_id, styles, selected)
    text = _styles_text(artist, styles)

    if isinstance(target, CallbackQuery):
        await replace_message(target, text, markup)
    else:
        await target.answer(text, reply_markup=markup)


async def _show_portfolio(
    target: CallbackQuery | Message, db: Database, artist_id: int
) -> None:
    artist = await ArtistRepository(db).get(artist_id)
    if artist is None:
        if isinstance(target, CallbackQuery):
            await target.answer("Мастер не найден", show_alert=True)
        return

    items = await PortfolioRepository(db).list_for_artist(artist_id)
    text = (
        f"🖼 <b>Работы мастера</b>\n"
        f"🧑‍🎨 {esc(artist['name'])}\n\n"
        f"Работ: <b>{len(items)}</b>.\n"
        "Нажмите на работу, чтобы посмотреть или удалить."
    )
    if not items:
        text += "\n\nПортфолио пока пустое — добавьте первую работу."

    markup = portfolio_kb(artist_id, items)
    if isinstance(target, CallbackQuery):
        await replace_message(target, text, markup)
    else:
        await target.answer(text, reply_markup=markup)


def _work_caption(item) -> str:
    title = str(item["title"] or "").strip()
    lines = [f"🖼 <b>{esc(title) if title else 'Работа'} #<code>{item['id']}</code></b>"]
    if item["created_at"]:
        lines += ["", f"Добавлена: {esc(item['created_at'])}"]
    return "\n".join(lines)


async def _show_work(
    call: CallbackQuery, db: Database, artist_id: int, item_id: int
) -> None:
    item = await PortfolioRepository(db).get(item_id)
    if item is None or int(item["artist_id"]) != artist_id:
        await call.answer("Работа не найдена", show_alert=True)
        return

    await safe_edit_photo(
        call,
        photo_ref(item["photo_id"]),
        _work_caption(item),
        portfolio_item_kb(artist_id, item_id),
    )


# ---------- список и карточка ----------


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
    try:
        name = parse_title(message.text or "", max_len=NAME_MAX)
    except ValueError:
        await message.answer(
            f"Имя должно быть от 2 до {NAME_MAX} символов.",
            reply_markup=cancel_kb(),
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
    if len(comment) > COMMENT_MAX:
        await message.answer(
            f"Слишком длинный комментарий (до {COMMENT_MAX} символов).",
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

    # После создания показываем только карточку мастера — без лишних сообщений
    await _send_card(message, db, artist_id)


@router.callback_query(ArtistAdd.photo, F.data == "adm:artist:nophoto")
async def cb_nophoto(call: CallbackQuery, state: FSMContext, db: Database) -> None:
    data = await state.get_data()
    await state.clear()

    artist_id = await ArtistRepository(db).create(
        name=data["name"], comment=data.get("comment", ""), photo_id=None
    )

    await call.answer("Мастер добавлен")
    # Убираем экран выбора фото и присылаем только карточку мастера
    if call.message is not None:
        try:
            await call.message.delete()
        except TelegramAPIError as exc:
            logger.debug("Не удалось удалить сообщение: %s", exc)
        await _send_card(call.message, db, artist_id)


@router.message(ArtistAdd.photo)
async def msg_photo_fallback(message: Message) -> None:
    await message.answer(
        "Отправьте фото или нажмите «⏭ Без фото».", reply_markup=artist_photo_kb()
    )


@router.callback_query(F.data.regexp(r"^adm:artist:\d+$"))
async def cb_item(call: CallbackQuery, db: Database) -> None:
    artist_id = int(call.data.split(":")[2])
    artists = ArtistRepository(db)
    artist = await artists.get(artist_id)
    if artist is None:
        await call.answer("Мастер не найден", show_alert=True)
        return
    styles = await artists.styles_of(artist_id)
    await safe_edit_photo(
        call,
        photo_ref(artist["photo_id"]),
        _card_text(artist, styles),
        artist_item_kb(artist),
    )
    await call.answer()


# ---------- стили мастера ----------


@router.callback_query(F.data.regexp(r"^adm:astyle:\d+$"))
async def cb_styles(call: CallbackQuery, db: Database) -> None:
    artist_id = int(call.data.split(":")[2])
    await _show_styles(call, db, artist_id)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:astyle:\d+:\d+$"))
async def cb_style_toggle(call: CallbackQuery, db: Database) -> None:
    _, _, raw_artist, raw_style = call.data.split(":")
    artist_id, style_id = int(raw_artist), int(raw_style)

    artists = ArtistRepository(db)
    if await artists.get(artist_id) is None:
        await call.answer("Мастер не найден", show_alert=True)
        return
    if await StyleRepository(db).get(style_id) is None:
        await call.answer("Стиль не найден", show_alert=True)
        return

    selected = {int(style["id"]) for style in await artists.styles_of(artist_id)}
    if style_id in selected:
        selected.discard(style_id)
    else:
        selected.add(style_id)
    await artists.set_styles(artist_id, sorted(selected))

    # После каждого тапа перерисовываем список стилей
    await _show_styles(call, db, artist_id)
    await call.answer("Готово")


# ---------- портфолио ----------


@router.callback_query(F.data.regexp(r"^adm:aportfolio:\d+$"))
async def cb_portfolio(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    await state.clear()
    artist_id = int(call.data.split(":")[2])
    await _show_portfolio(call, db, artist_id)
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:apview:\d+:\d+$"))
async def cb_portfolio_item(call: CallbackQuery, db: Database) -> None:
    _, _, raw_artist, raw_item = call.data.split(":")
    await _show_work(call, db, int(raw_artist), int(raw_item))
    await call.answer()


@router.callback_query(F.data.regexp(r"^adm:apadd:\d+$"))
async def cb_portfolio_add(call: CallbackQuery, state: FSMContext) -> None:
    artist_id = int(call.data.split(":")[2])
    await state.clear()
    await state.set_state(PortfolioAdd.photo)
    await state.update_data(artist_id=artist_id)
    await replace_message(
        call,
        "🖼 <b>Новая работа</b>\n\n"
        "Отправьте фото уже сделанной работы — оно попадёт в портфолио.",
        cancel_kb(),
    )
    await call.answer()


@router.message(PortfolioAdd.photo, F.photo)
async def msg_portfolio_photo(
    message: Message, state: FSMContext, db: Database
) -> None:
    data = await state.get_data()
    await state.clear()
    artist_id = int(data.get("artist_id", 0))

    await PortfolioRepository(db).add(
        artist_id=artist_id, photo_id=message.photo[-1].file_id
    )
    await _show_portfolio(message, db, artist_id)


@router.message(PortfolioAdd.photo)
async def msg_portfolio_fallback(message: Message) -> None:
    await message.answer(
        "Нужно фото работы. Отправьте фото или нажмите «✖️ Отмена».",
        reply_markup=cancel_kb(),
    )


@router.callback_query(F.data.regexp(r"^adm:apdel:\d+:\d+$"))
async def cb_portfolio_delete(call: CallbackQuery, db: Database) -> None:
    _, _, raw_artist, raw_item = call.data.split(":")
    artist_id, item_id = int(raw_artist), int(raw_item)

    item = await PortfolioRepository(db).get(item_id)
    if item is None or int(item["artist_id"]) != artist_id:
        await call.answer("Работа не найдена", show_alert=True)
        return

    await PortfolioRepository(db).delete(item_id)
    await call.answer("Работа удалена")
    await _show_portfolio(call, db, artist_id)


# ---------- редактирование ----------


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
        try:
            name = parse_title(raw, max_len=NAME_MAX)
        except ValueError:
            await message.answer(
                f"Имя должно быть от 2 до {NAME_MAX} символов.",
                reply_markup=cancel_kb(),
            )
            return
        await artists.rename(artist_id, name)
    elif field == "comment":
        comment = "" if raw == "-" else raw
        if len(comment) > COMMENT_MAX:
            await message.answer(
                f"Слишком длинный комментарий (до {COMMENT_MAX} символов).",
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
