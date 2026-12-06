"""Работа с датами и слотами записи."""

from __future__ import annotations

import datetime

from bot.config import config

WEEKDAYS = ("пн", "вт", "ср", "чт", "пт", "сб", "вс")
MONTHS = (
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
)


def work_slots() -> list[str]:
    """Все слоты дня по графику: 11:00, 12:30, ... (до WORK_END)."""
    slots: list[str] = []
    minutes = config.work_start * 60
    end = config.work_end * 60
    while minutes < end:
        slots.append(f"{minutes // 60:02d}:{minutes % 60:02d}")
        minutes += config.slot_minutes
    return slots


def date_str(value: datetime.date) -> str:
    return value.strftime("%Y-%m-%d")


def parse_date(value: str) -> datetime.date:
    return datetime.date.fromisoformat(value)


def human_date(value: str) -> str:
    """'2026-05-12' -> '12.05, вт'."""
    day = parse_date(value)
    return f"{day.strftime('%d.%m')}, {WEEKDAYS[day.weekday()]}"


def human_date_long(value: str) -> str:
    day = parse_date(value)
    return f"{day.day} {MONTHS[day.month - 1]}, {WEEKDAYS[day.weekday()]}"


def future_days(now: datetime.datetime | None = None) -> list[str]:
    """Дни, открытые для записи: с сегодня на DAYS_AHEAD вперёд, без выходных."""
    now = now or datetime.datetime.now()
    today = now.date()
    days: list[str] = []
    for offset in range(config.days_ahead + 1):
        day = today + datetime.timedelta(days=offset)
        if day.isoweekday() in config.closed_weekdays:
            continue
        days.append(date_str(day))
    return days


def is_past_slot(
    date: str, time: str, now: datetime.datetime | None = None
) -> bool:
    """Слот уже прошёл (или до него меньше часа)."""
    now = now or datetime.datetime.now()
    day = parse_date(date)
    hour, minute = (int(part) for part in time.split(":"))
    moment = datetime.datetime.combine(day, datetime.time(hour, minute))
    return moment <= now + datetime.timedelta(hours=1)


def slot_datetime(date: str, time: str) -> datetime.datetime:
    day = parse_date(date)
    hour, minute = (int(part) for part in time.split(":"))
    return datetime.datetime.combine(day, datetime.time(hour, minute))
