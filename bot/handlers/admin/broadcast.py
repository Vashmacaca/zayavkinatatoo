"""Админка: рассылка клиентам."""

from __future__ import annotations

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from bot.database.db import Database
from bot.database.repositories.users import UserRepository
from bot.filters.is_admin import protect_admin_router
from bot.keyboards.admin import broadcast_confirm_kb
from bot.keyboards.common import cancel_kb
from bot.services.notify import broadcast
from bot.states.admin import Broadcast
from bot.utils.telegram import safe_edit

router = protect_admin_router(Router(name="admin_broadcast"))


@router.callback_query(F.data == "adm:broadcast")
async def cb_start(call: CallbackQuery, state: FSMContext, db: Database) -> None:
    await state.clear()
    await state.set_state(Broadcast.content)
    total = await UserRepository(db).count()
    await safe_edit(
        call,
        "📣 <b>Рассылка</b>\n\n"
        f"Получателей: <b>{total}</b>\n\n"
        "Отправьте текст. Поддерживается HTML: "
        "<code><b>жирный</b></code>, <code><i>курсив</i></code>.",
        cancel_kb(),
    )
    await call.answer()


@router.message(Broadcast.content)
async def msg_content(message: Message, state: FSMContext) -> None:
    text = (message.html_text or "").strip()
    if len(text) < 3:
        await message.answer("Слишком короткое сообщение.", reply_markup=cancel_kb())
        return

    await state.update_data(text=text)
    await state.set_state(Broadcast.confirm)
    await message.answer(
        "📣 <b>Предпросмотр</b>\n\n" f"{text}\n\n" "Отправляем всем?",
        reply_markup=broadcast_confirm_kb(),
    )


@router.callback_query(Broadcast.confirm, F.data == "adm:broadcast:send")
async def cb_send(
    call: CallbackQuery, state: FSMContext, db: Database, bot=None
) -> None:
    if bot is None:
        return

    data = await state.get_data()
    text = data.get("text", "")
    await state.clear()

    if not text:
        await call.answer("Текст потерян, начните заново", show_alert=True)
        return

    users = await UserRepository(db).active_ids()
    await safe_edit(call, f"📣 Отправляю… Получателей: {len(users)}")
    await call.answer("Рассылка запущена")

    sent, failed = await broadcast(bot, users, text)
    await safe_edit(
        call,
        "📣 <b>Рассылка завершена</b>\n\n"
        f"✅ Доставлено: <b>{sent}</b>\n"
        f"⚠️ Не доставлено: <b>{failed}</b>",
    )
