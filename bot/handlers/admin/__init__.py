"""Админские роутеры. Каждый защищён фильтром IsAdmin."""

from aiogram import Router

from bot.handlers.admin import (
    artists,
    bookings,
    broadcast,
    panel,
    schedule,
    sketches,
    styles,
)

router = Router(name="admin")
router.include_router(panel.router)
router.include_router(styles.router)
router.include_router(artists.router)
router.include_router(sketches.router)
router.include_router(bookings.router)
router.include_router(schedule.router)
router.include_router(broadcast.router)

__all__ = ["router"]
