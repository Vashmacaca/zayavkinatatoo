"""Конфигурация: бот, Mini App и база. Значения читаются из .env."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _parse_ids(raw: str | None) -> tuple[int, ...]:
    if not raw:
        return ()
    ids: list[int] = []
    for chunk in raw.replace(";", ",").split(","):
        chunk = chunk.strip()
        if chunk.lstrip("-").isdigit():
            ids.append(int(chunk))
    return tuple(ids)


def _parse_weekdays(raw: str | None, default: str = "") -> tuple[int, ...]:
    value = (raw or default).strip()
    if not value:
        return ()
    days = []
    for chunk in value.replace(";", ",").split(","):
        chunk = chunk.strip()
        if chunk.isdigit() and 1 <= int(chunk) <= 7:
            days.append(int(chunk))
    return tuple(sorted(set(days)))


def _int_env(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    return int(raw) if raw.lstrip("-").isdigit() else default


def _safe_timezone(raw: str | None) -> str:
    value = (raw or "").strip() or "Europe/Moscow"
    try:
        ZoneInfo(value)
    except Exception:  # noqa: BLE001
        return "Europe/Moscow"
    return value


@dataclass(frozen=True)
class Config:
    bot_token: str
    admin_ids: tuple[int, ...]
    admin_chat_id: int | None
    salon_name: str
    currency: str
    support_contact: str
    address: str
    phone: str
    map_url: str
    work_start: int
    work_end: int
    slot_minutes: int
    days_ahead: int
    closed_weekdays: tuple[int, ...]
    timezone: str
    webapp_url: str
    web_host: str
    web_port: int
    data_dir: Path
    db_path: Path


def load_config() -> Config:
    token = os.getenv("BOT_TOKEN", "").strip()
    if not token or ":" not in token:
        raise RuntimeError(
            "BOT_TOKEN не задан или неверного формата.\n"
            "Скопируйте .env.example в .env и вставьте токен из @BotFather."
        )

    chat_raw = os.getenv("ADMIN_CHAT_ID", "").strip()
    work_start = _int_env("WORK_START", 11)
    work_end = _int_env("WORK_END", 20)
    if work_end <= work_start:
        work_end = work_start + 1

    data_dir = BASE_DIR / "data"
    # PORT подставляют Render и Railway, WEB_PORT — наш собственный параметр
    web_port = _int_env("WEB_PORT", _int_env("PORT", 8080))

    # В Codespaces адрес приложения всегда можно вычислить из окружения —
    # это надёжнее, чем вписывать его в .env вручную.
    webapp_url = os.getenv("WEBAPP_URL", "").strip()
    codespace_name = os.getenv("CODESPACE_NAME", "").strip()
    forwarding_domain = os.getenv(
        "GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN", ""
    ).strip()
    if codespace_name and forwarding_domain:
        webapp_url = f"https://{codespace_name}-{web_port}.{forwarding_domain}"

    return Config(
        bot_token=token,
        admin_ids=_parse_ids(os.getenv("ADMIN_IDS")),
        admin_chat_id=int(chat_raw) if chat_raw.lstrip("-").isdigit() else None,
        salon_name=os.getenv("SALON_NAME", "Tattoo Studio").strip() or "Tattoo Studio",
        currency=os.getenv("CURRENCY", "₽").strip() or "₽",
        support_contact=os.getenv("SUPPORT_CONTACT", "").strip(),
        address=os.getenv("SALON_ADDRESS", "").strip(),
        phone=os.getenv("SALON_PHONE", "").strip(),
        map_url=os.getenv("SALON_MAP_URL", "").strip(),
        work_start=work_start,
        work_end=work_end,
        slot_minutes=max(30, _int_env("SLOT_MINUTES", 90)),
        days_ahead=max(1, min(_int_env("DAYS_AHEAD", 14), 60)),
        closed_weekdays=_parse_weekdays(os.getenv("CLOSED_WEEKDAYS"), "1"),
        timezone=_safe_timezone(os.getenv("TIMEZONE", "Europe/Moscow")),
        webapp_url=webapp_url,
        web_host=os.getenv("WEB_HOST", "0.0.0.0").strip() or "0.0.0.0",
        web_port=web_port,
        data_dir=data_dir,
        db_path=data_dir / "tattoo.db",
    )


config = load_config()
