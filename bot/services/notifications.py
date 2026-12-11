"""Уведомления мастеру о заказах из Mini App.

Мастер получает сообщение в Telegram, только если к его карточке привязан
`tg_id`. Если мастер ни разу не запускал бота или заблокировал его, отправка
тихо падает в лог: запись клиента из-за этого не должна ломаться.
"""

from __future__ import annotations

import logging

from aiogram import Bot

from bot.utils.slots import human_date_long
from bot.utils.texts import esc

logger = logging.getLogger(__name__)


def _tg_id_of(artist) -> int | None:
    """Telegram ID мастера из строки БД или словаря; None — если не привязан."""
    if artist is None:
        return None
    try:
        raw = artist["tg_id"]
    except (KeyError, IndexError, TypeError):
        # Старая строка без колонки или словарь без ключа
        try:
            raw = artist.get("tg_id")  # type: ignore[union-attr]
        except AttributeError:
            return None
    if raw is None:
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _booking_value(booking, key: str) -> str:
    """Значение поля записи как строка (запись — строка БД или словарь)."""
    if booking is None:
        return ""
    try:
        value = booking[key]
    except (KeyError, IndexError, TypeError):
        try:
            value = booking.get(key)  # type: ignore[union-attr]
        except AttributeError:
            return ""
    return "" if value is None else str(value)


def _when(booking) -> str:
    """Дата и время заказа одной строкой."""
    date = _booking_value(booking, "date")
    time = _booking_value(booking, "time")
    if not date:
        return time
    try:
        label = human_date_long(date)
    except ValueError:
        label = date
    return f"{label}, {time}" if time else label


def new_booking_text(booking, sketch_title: str | None) -> str:
    """Текст уведомления «Новый заказ»."""
    lines = [
        f"🖋 <b>Новый заказ №{esc(_booking_value(booking, 'id'))}</b>",
        "",
        f"Когда: <b>{esc(_when(booking))}</b>",
        f"Клиент: {esc(_booking_value(booking, 'customer_name'))}",
        f"Телефон: <code>{esc(_booking_value(booking, 'phone'))}</code>",
    ]

    if _booking_value(booking, "kind") == "consultation":
        lines.append("Тип: консультация")
        comment = _booking_value(booking, "comment")
        if comment:
            lines.append(f"Комментарий: {esc(comment)}")
        return "\n".join(lines)

    raw_custom = _booking_value(booking, "is_custom")
    is_custom = raw_custom not in ("", "0", "False", "false")
    if is_custom or not sketch_title:
        lines.append("Работа: своя идея (референс клиента)")
    else:
        lines.append(f"Работа: «{esc(sketch_title)}»")

    comment = _booking_value(booking, "comment")
    if comment:
        lines.append(f"Комментарий: {esc(comment)}")
    return "\n".join(lines)


def cancelled_text(booking) -> str:
    """Текст уведомления «Заказ отменён клиентом»."""
    return "\n".join(
        [
            f"🚫 <b>Заказ №{esc(_booking_value(booking, 'id'))} отменён клиентом</b>",
            "",
            f"Когда: {esc(_when(booking))}",
            f"Клиент: {esc(_booking_value(booking, 'customer_name'))}",
            f"Телефон: <code>{esc(_booking_value(booking, 'phone'))}</code>",
        ]
    )


async def _send_to_artist(bot: Bot | None, chat_id: int, text: str, reason: str) -> None:
    """Отправляет сообщение мастеру, не давая ошибке сломать основной запрос."""
    if bot is None:
        logger.info("%s: бот недоступен, сообщение не отправлено", reason)
        return
    try:
        await bot.send_message(chat_id, text)
    except Exception as exc:  # noqa: BLE001 — уведомление не должно ронять API
        logger.warning(
            "Мастер %s не получил уведомление (%s): %s", chat_id, reason, exc
        )


async def notify_artist_new_booking(
    bot: Bot | None,
    artist,
    booking,
    sketch_title: str | None = None,
) -> None:
    """Сообщает мастеру о новом заказе.

    artist — строка artists (или словарь) с полем tg_id;
    booking — строка bookings (или словарь) с полями id/date/time/...
    """
    chat_id = _tg_id_of(artist)
    if chat_id is None:
        logger.info("У мастера не указан tg_id — уведомление пропущено")
        return
    try:
        text = new_booking_text(booking, sketch_title)
    except Exception:  # noqa: BLE001 — кривые данные не должны ронять API
        logger.exception("Не удалось собрать уведомление о новом заказе")
        return
    await _send_to_artist(bot, chat_id, text, "новый заказ")


async def notify_artist_cancelled(bot: Bot | None, artist, booking) -> None:
    """Сообщает мастеру, что клиент отменил заказ."""
    chat_id = _tg_id_of(artist)
    if chat_id is None:
        logger.info("У мастера не указан tg_id — уведомление об отмене пропущено")
        return
    try:
        text = cancelled_text(booking)
    except Exception:  # noqa: BLE001 — кривые данные не должны ронять API
        logger.exception("Не удалось собрать уведомление об отмене")
        return
    await _send_to_artist(bot, chat_id, text, "отмена заказа")
