"""Клавиатуры бота: админка и общие."""

from bot.keyboards.admin import (
    admin_menu_kb,
    artist_item_kb,
    artist_photo_kb,
    artists_admin_kb,
    booking_admin_kb,
    bookings_filters_kb,
    bookings_list_kb,
    broadcast_confirm_kb,
    clean_kb,
    confirm_kb,
    schedule_day_kb,
    schedule_days_kb,
    sketch_admin_kb,
    sketches_admin_kb,
    style_item_kb,
    styles_admin_kb,
)
from bot.keyboards.common import back_kb, cancel_kb

__all__ = [
    "admin_menu_kb",
    "artist_item_kb",
    "artist_photo_kb",
    "artists_admin_kb",
    "back_kb",
    "booking_admin_kb",
    "bookings_filters_kb",
    "bookings_list_kb",
    "broadcast_confirm_kb",
    "cancel_kb",
    "clean_kb",
    "confirm_kb",
    "schedule_day_kb",
    "schedule_days_kb",
    "sketch_admin_kb",
    "sketches_admin_kb",
    "style_item_kb",
    "styles_admin_kb",
]
