"""Уведомления: новые заявки админам, статусы клиентам, рассылка."""

from __future__ import annotations

import asyncio
import logging

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError
from aiogram.types import FSInputFile

from bot.config import config
from bot.utils.photos import photo_ref
from bot.utils.texts import booking_summary

logger = logging.getLogger(__name__)


def _targets() -> list[int]:
    targets: list[int] = list(config.admin_ids)
    if config.admin_chat_id and config.admin_chat_id not in targets:
        targets.append(config.admin_chat_id)
    return targets


async def notify_admins(bot: Bot, booking, username: str | None) -> None:
    """Дублирует новую запись всем админам и в ADMIN_CHAT_ID."""
    kind = booking["kind"] if "kind" in booking.keys() else "booking"
    title = (
        "🔔 <b>Новая консультация</b>"
        if kind == "consultation"
        else "🔔 <b>Новая заявка на сеанс</b>"
    )
    text = title + "\n\n" + booking_summary(booking)
    if username:
        text += f"\n\nСвязаться: @{username}"

    photo = photo_ref(booking["custom_photo_id"])

    for chat_id in _targets():
        try:
            if isinstance(photo, FSInputFile):
                await bot.send_photo(chat_id, photo, caption=text)
            else:
                await bot.send_message(chat_id, text)
        except TelegramAPIError as exc:
            logger.warning("Не удалось уведомить %s: %s", chat_id, exc)


async def notify_client(bot: Bot, tg_id: int, text: str) -> None:
    try:
        await bot.send_message(tg_id, text)
    except TelegramAPIError as exc:
        logger.info("Не удалось уведомить клиента %s: %s", tg_id, exc)


async def notify_new_to_admins_simple(bot: Bot, text: str) -> None:
    for chat_id in _targets():
        try:
            await bot.send_message(chat_id, text)
        except TelegramAPIError as exc:
            logger.warning("Не удалось уведомить %s: %s", chat_id, exc)


async def broadcast(
    bot: Bot, user_ids: list[int], text: str, delay: float = 0.05
) -> tuple[int, int]:
    sent = 0
    failed = 0
    for user_id in user_ids:
        try:
            await bot.send_message(user_id, text)
            sent += 1
        except TelegramAPIError:
            failed += 1
        await asyncio.sleep(delay)
    return sent, failed
