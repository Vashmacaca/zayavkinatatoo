"""Репозитории: единственное место, где есть SQL-запросы."""

from bot.database.repositories.artist_days_off import ArtistDayOffRepository
from bot.database.repositories.artists import ArtistRepository
from bot.database.repositories.blocked_slots import BlockedSlotRepository
from bot.database.repositories.bookings import BookingRepository
from bot.database.repositories.closed_days import ClosedDayRepository
from bot.database.repositories.portfolio import PortfolioRepository
from bot.database.repositories.sketches import SketchRepository
from bot.database.repositories.styles import StyleRepository
from bot.database.repositories.users import UserRepository

__all__ = [
    "ArtistDayOffRepository",
    "ArtistRepository",
    "BlockedSlotRepository",
    "BookingRepository",
    "ClosedDayRepository",
    "PortfolioRepository",
    "SketchRepository",
    "StyleRepository",
    "UserRepository",
]
