"""Аккуратная правка сообщений: текст, подпись или новое сообщение."""

from __future__ import annotations

import logging

from aiogram.enums import ParseMode
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, InputMediaPhoto

logger = logging.getLogger(__name__)


async def safe_edit(
    call: CallbackQuery,
    text: str,
    reply_markup: InlineKeyboardMarkup | None = None,
) -> None:
    message = call.message
    if message is None:
        return

    try:
        if message.photo or message.video or message.document:
            await message.edit_caption(caption=text, reply_markup=reply_markup)
        else:
            await message.edit_text(text, reply_markup=reply_markup)
        return
    except TelegramBadRequest as exc:
        if "message is not modified" in str(exc):
            return
        logger.debug("edit не удался: %s", exc)
    except TelegramAPIError as exc:
        logger.debug("edit не удался: %s", exc)

    try:
        await message.answer(text, reply_markup=reply_markup)
    except TelegramAPIError as exc:
        logger.warning("Не удалось отправить сообщение: %s", exc)


async def replace_message(
    call: CallbackQuery,
    text: str,
    reply_markup: InlineKeyboardMarkup | None = None,
) -> None:
    """Показывает текстовый экран вместо текущего сообщения.

    Если сообщение — фото/видео/файл (например, карточка эскиза), оно
    удаляется и отправляется новое текстовое. Иначе следующий шаг сценария
    навсегда остался бы подписью к фотографии.
    """
    message = call.message
    if message is None:
        return

    if message.photo or message.video or message.document:
        try:
            await message.delete()
        except TelegramAPIError as exc:
            logger.debug("Не удалось удалить сообщение: %s", exc)
            await safe_edit(call, text, reply_markup)
            return
        try:
            await message.answer(text, reply_markup=reply_markup)
            return
        except TelegramAPIError as exc:
            logger.warning("Не удалось отправить сообщение: %s", exc)
            return

    await safe_edit(call, text, reply_markup)


async def safe_edit_photo(
    call: CallbackQuery,
    photo_id: str | None,
    text: str,
    reply_markup: InlineKeyboardMarkup | None = None,
) -> None:
    """Карточка с фото: меняет подпись или само фото, если оно другое.

    Важно для карусели мастеров: при листании должна меняться и фотография,
    а не только текст под ней.
    """
    message = call.message
    if message is None:
        return

    if photo_id:
        if message.photo:
            current_photo = message.photo[-1].file_id

            # То же фото — достаточно обновить подпись
            if current_photo == photo_id:
                try:
                    await message.edit_caption(caption=text, reply_markup=reply_markup)
                    return
                except TelegramBadRequest as exc:
                    if "message is not modified" in str(exc):
                        return

            # Другое фото — меняем медиа, оставляя сообщение на месте
            try:
                await message.edit_media(
                    media=InputMediaPhoto(
                        media=photo_id,
                        caption=text,
                        parse_mode=ParseMode.HTML,
                    ),
                    reply_markup=reply_markup,
                )
                return
            except TelegramBadRequest as exc:
                if "message is not modified" in str(exc):
                    return
                logger.debug("edit_media не удался: %s", exc)
            except TelegramAPIError as exc:
                logger.debug("edit_media не удался: %s", exc)

        # Текстовое сообщение — заменяем на фото с подписью
        try:
            await message.delete()
        except TelegramAPIError:
            pass
        try:
            await message.answer_photo(
                photo=photo_id, caption=text, reply_markup=reply_markup
            )
            return
        except TelegramAPIError as exc:
            logger.warning("Не удалось отправить фото: %s", exc)

    # Фото не нужно (или не удалось его показать)
    if message.photo or message.video or message.document:
        try:
            await message.delete()
        except TelegramAPIError:
            pass
        try:
            await message.answer(text, reply_markup=reply_markup)
            return
        except TelegramAPIError as exc:
            logger.warning("Не удалось отправить сообщение: %s", exc)
        return

    await safe_edit(call, text, reply_markup)
