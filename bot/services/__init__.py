"""Бизнес-логика бота, не зависящая от Telegram API."""

from bot.services.booking_service import BookingError, BookingService
from bot.services.notify import (
    broadcast,
    notify_admins,
    notify_client,
    notify_new_to_admins_simple,
)

__all__ = [
    "BookingError",
    "BookingService",
    "broadcast",
    "notify_admins",
    "notify_client",
    "notify_new_to_admins_simple",
]
