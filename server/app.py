"""HTTP-сервер Mini App: API + статика + прокси фотографий."""

from __future__ import annotations

import datetime
import logging
import os
import re
import uuid

from aiogram import Bot
from aiohttp import web

from bot.config import BASE_DIR, config
from bot.database import Database
from bot.database.repositories import (
    ArtistDayOffRepository,
    ArtistRepository,
    BlockedSlotRepository,
    BookingRepository,
    ClosedDayRepository,
    PortfolioRepository,
    SketchRepository,
    StyleRepository,
    UserRepository,
)
from bot.database.repositories.sketches import (
    MAX_QUANTITY,
    MIN_QUANTITY,
    quantity_status,
)
from bot.services.booking_service import CLEAN_MODES, BookingError, BookingService
from bot.services.notifications import (
    notify_artist_cancelled,
    notify_artist_new_booking,
)
from bot.services.notify import notify_admins
from bot.utils.slots import (
    future_days,
    human_date,
    human_date_long,
    parse_date,
    work_slots,
)
from bot.utils.texts import booking_status_label, money
from bot.utils.validation import parse_price, parse_size, parse_title
from server.auth import validate_init_data
from server.photos import (
    check_signature,
    local_photo_path,
    media_url,
    telegram_photo,
)

logger = logging.getLogger(__name__)

WEBAPP_DIR = BASE_DIR / "webapp"
UPLOAD_RE = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp)$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^\d{2}:\d{2}$")
# Telegram ID: целое число из 5–15 цифр, минус (для групп/каналов) допустим
TG_ID_RE = re.compile(r"^-?\d{5,15}$")
MAX_UPLOAD = 8 * 1024 * 1024

# Префикс значения photo_id для файлов, загруженных через Mini App
UPLOAD_PREFIX = "file:uploads/"

# Типы загрузок: подсказка для фронтенда, на хранение не влияет
UPLOAD_KINDS = ("sketch", "artist", "portfolio", "reference")

# Статусы, которые админ может выставить записи из API
ADMIN_BOOKING_STATUSES = ("confirmed", "done", "declined", "cancelled")
BOOKING_FILTERS = {"all", "new", "confirmed", "done", "declined", "cancelled"}

# Кабинет мастера: какие статусы он вправе ставить и какие переходы допустимы
ARTIST_BOOKING_STATUSES = ("confirmed", "done", "declined")
ARTIST_STATUS_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "new": ("confirmed", "declined"),
    "confirmed": ("done", "declined"),
}

DEFAULT_STYLE_EMOJI = "🎨"
DESCRIPTION_MAX = 700
COMMENT_MAX = 500
STYLE_DESCRIPTION_MAX = 200
PORTFOLIO_TITLE_MAX = 60

# Заглушки старых подписей работ: в API отдаём их как пустую строку
PORTFOLIO_TITLE_STUBS = ("Без имени", "Без названия")


def _service(db: Database) -> BookingService:
    return BookingService(
        db=db,
        bookings=BookingRepository(db),
        sketches=SketchRepository(db),
        closed_days=ClosedDayRepository(db),
        blocked_slots=BlockedSlotRepository(db),
        artists=ArtistRepository(db),
        days_off=ArtistDayOffRepository(db),
    )


def _error(message: str, status: int = 400) -> web.Response:
    return web.json_response({"error": message}, status=status)


def _is_admin(request: web.Request) -> bool:
    """Telegram id пользователя из initData входит в ADMIN_IDS."""
    tg_user = request.get("tg_user") or {}
    try:
        return int(tg_user.get("id", 0)) in config.admin_ids
    except (TypeError, ValueError):
        return False


async def _current_user(request: web.Request):
    db: Database = request.app["db"]
    tg_user = request["tg_user"]
    return await UserRepository(db).ensure(
        tg_id=int(tg_user["id"]),
        username=tg_user.get("username"),
        first_name=tg_user.get("first_name"),
    )


def _parse_tg_id(payload: dict) -> int | None:
    """Telegram ID из запроса админки: None (нет привязки) или int.

    Формат: целое число из 5–15 цифр, минус допустим (группы/каналы).
    """
    raw = payload.get("tg_id")
    if raw is None:
        return None
    if isinstance(raw, bool):
        raise ValueError("Telegram ID должен быть числом")
    text = str(raw).strip()
    if not TG_ID_RE.match(text):
        raise ValueError("Telegram ID — целое число из 5–15 цифр")
    return int(text)


def _parse_quantity(value: object) -> int:
    """Количество эскиза из запроса админки: целое число от 0 до 999."""
    if isinstance(value, bool):
        raise ValueError("Количество должно быть целым числом от 0 до 999")
    if isinstance(value, int):
        quantity = value
    elif isinstance(value, float) and value.is_integer():
        quantity = int(value)
    elif isinstance(value, str) and value.strip().isdigit():
        quantity = int(value.strip())
    else:
        raise ValueError("Количество должно быть целым числом от 0 до 999")

    if not MIN_QUANTITY <= quantity <= MAX_QUANTITY:
        raise ValueError(
            f"Количество должно быть от {MIN_QUANTITY} до {MAX_QUANTITY}"
        )
    return quantity


async def _current_artist(request: web.Request):
    """Мастер, привязанный к Telegram ID текущего пользователя, или None."""
    db: Database = request.app["db"]
    tg_user = request.get("tg_user") or {}
    try:
        tg_id = int(tg_user.get("id", 0))
    except (TypeError, ValueError):
        return None
    if not tg_id:
        return None
    return await ArtistRepository(db).get_by_tg_id(tg_id)


# ---------------------------------------------------------------- разбор JSON


async def _payload(request: web.Request) -> dict | None:
    """Тело запроса как объект JSON. None — если тело не объект/не JSON."""
    try:
        data = await request.json()
    except (ValueError, TypeError):
        return None
    return data if isinstance(data, dict) else None


def _text(payload: dict, key: str) -> str:
    value = payload.get(key)
    return "" if value is None else str(value).strip()


def _upload_photo_id(raw_upload_id: str) -> str:
    """upload_id -> photo_id вида 'file:uploads/<файл>' с проверкой файла."""
    upload_id = str(raw_upload_id or "").strip()
    if not upload_id:
        raise ValueError("Файл не загружен")
    if not UPLOAD_RE.match(upload_id):
        raise ValueError("Некорректный файл")
    if not (config.data_dir / "uploads" / upload_id).is_file():
        raise ValueError("Файл не найден, загрузите ещё раз")
    return f"{UPLOAD_PREFIX}{upload_id}"


def _style_ids(payload: dict) -> list[int] | None:
    """style_ids из запроса: None — не меняем, список — заменяем набор."""
    raw = payload.get("style_ids")
    if raw is None:
        return None
    if not isinstance(raw, list):
        raise ValueError("Стили должны быть списком")
    result: list[int] = []
    for value in raw:
        try:
            result.append(int(value))
        except (TypeError, ValueError):
            raise ValueError("Некорректный стиль") from None
    return result


async def _check_styles(db: Database, style_ids: list[int]) -> None:
    repo = StyleRepository(db)
    for style_id in style_ids:
        if await repo.get(style_id) is None:
            raise ValueError("Стиль не найден")


# ---------------------------------------------------------------- представления


async def _artist_item(artists: ArtistRepository, artist) -> dict:
    styles = await artists.styles_of(int(artist["id"]))
    return {
        "id": int(artist["id"]),
        "name": artist["name"],
        "comment": artist["comment"],
        "photo_url": media_url("artist", int(artist["id"]))
        if artist["photo_id"]
        else None,
        "styles": [
            {"id": int(style["id"]), "title": style["title"]} for style in styles
        ],
    }


def _sketch_status(row) -> str:
    """Вычисляемый статус эскиза для API: значение `done` не используется."""
    return quantity_status(int(row["quantity"] or 0), bool(row["is_active"]))


def _admin_sketch_item(row) -> dict:
    return {
        "id": int(row["id"]),
        "style_id": int(row["style_id"]),
        "title": row["title"],
        "description": row["description"],
        "size": row["size_cm"],
        "price": int(row["price"] or 0),
        "status": _sketch_status(row),
        "quantity": int(row["quantity"] or 0),
        "is_active": bool(row["is_active"]),
        "photo_url": media_url("sketch", int(row["id"]))
        if row["photo_id"]
        else None,
    }


def _portfolio_photo_url(item) -> str | None:
    """Ссылка на картинку работы: загруженный файл или прокси из Telegram."""
    photo_id = str(item["photo_id"] or "")
    if photo_id.startswith(UPLOAD_PREFIX):
        return media_url("upload", photo_id[len(UPLOAD_PREFIX) :])
    if photo_id:
        return media_url("portfolio", int(item["id"]))
    return None


def _portfolio_title(raw: str | None) -> str:
    """Подпись работы: пустая и заглушки «Без имени»/«Без названия» -> ''."""
    title = str(raw or "").strip()
    return "" if title in PORTFOLIO_TITLE_STUBS else title


# ---------------------------------------------------------------- API


async def bootstrap(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    user = await _current_user(request)

    styles = await StyleRepository(db).list_active()
    artist_repo = ArtistRepository(db)
    artists = await artist_repo.list_active()
    current_artist = await _current_artist(request)

    return web.json_response(
        {
            "salon": {
                "name": config.salon_name,
                "address": config.address,
                "phone": config.phone,
                "support": config.support_contact,
                "map_url": config.map_url,
                "currency": config.currency,
                "work": f"{config.work_start}:00–{config.work_end}:00",
            },
            "me": {
                "first_name": user["first_name"] or "",
                "username": user["username"] or "",
            },
            "is_admin": _is_admin(request),
            "is_artist": current_artist is not None,
            "artist": (
                await _artist_item(artist_repo, current_artist)
                if current_artist is not None
                else None
            ),
            "styles": [
                {
                    "id": int(style["id"]),
                    "title": style["title"],
                    "emoji": style["emoji"],
                    "description": style["description"],
                }
                for style in styles
            ],
            "artists": [await _artist_item(artist_repo, artist) for artist in artists],
        }
    )


async def sketches(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_style = request.query.get("style", "").strip()

    repo = SketchRepository(db)
    if raw_style.isdigit():
        rows = await repo.list_by_style(int(raw_style), only_available=False)
    else:
        rows = await repo.list_active()

    result = []
    for row in rows:
        if not row["is_active"]:
            continue
        result.append(
            {
                "id": int(row["id"]),
                "style_id": int(row["style_id"]),
                "title": row["title"],
                "description": row["description"],
                "size": row["size_cm"],
                "price": int(row["price"] or 0),
                "price_label": money(row["price"]) if int(row["price"] or 0) else "по договорённости",
                "status": _sketch_status(row),
                "quantity": int(row["quantity"] or 0),
                "photo_url": media_url("sketch", int(row["id"])),
            }
        )
    return web.json_response({"items": result})


async def _all_sketches(repo: SketchRepository):
    """Все эскизы (включая скрытые) — для админки."""
    return await repo.db.fetch_all("SELECT * FROM sketches ORDER BY id DESC")


async def artists(request: web.Request) -> web.Response:
    """Мастера: по стилю и/или свободные на конкретный слот."""
    db: Database = request.app["db"]
    raw_style = request.query.get("style_id", "").strip()
    date = request.query.get("date", "").strip()
    time = request.query.get("time", "").strip()

    style_id = None
    if raw_style:
        if not raw_style.isdigit():
            return _error("Некорректный стиль")
        style_id = int(raw_style)

    repo = ArtistRepository(db)
    if date or time:
        if not DATE_RE.match(date) or not TIME_RE.match(time):
            return _error("Некорректная дата или время")
        rows = await _service(db).free_artists(date, time)
        if style_id is not None:
            allowed = {
                int(artist["id"])
                for artist in await repo.artists_by_style(style_id)
            }
            rows = [row for row in rows if int(row["id"]) in allowed]
    elif style_id is not None:
        rows = await repo.artists_by_style(style_id)
    else:
        rows = await repo.list_active()

    return web.json_response(
        {"artists": [await _artist_item(repo, artist) for artist in rows]}
    )


async def days(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_artist = request.query.get("artist_id", "").strip()
    artist_id = None
    if raw_artist:
        if not raw_artist.isdigit():
            return _error("Некорректный мастер")
        artist_id = int(raw_artist)

    service = _service(db)
    day_list, unavailable = await service.available_days(artist_id=artist_id)

    return web.json_response(
        {
            "days": [
                {
                    "date": date,
                    "label": human_date(date),
                    "long": human_date_long(date),
                    "available": date not in unavailable,
                }
                for date in day_list
            ]
        }
    )


async def slots(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    date = request.query.get("date", "").strip()
    raw_artist = request.query.get("artist_id", "").strip()
    if not DATE_RE.match(date):
        return _error("Некорректная дата")

    artist_id = None
    if raw_artist:
        if not raw_artist.isdigit():
            return _error("Некорректный мастер")
        artist_id = int(raw_artist)

    service = _service(db)
    free = await service.free_slots(date, artist_id=artist_id)
    return web.json_response({"date": date, "slots": free})


async def portfolio(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_artist = request.query.get("artist_id", "").strip()
    if not raw_artist.isdigit():
        return _error("Укажите мастера")

    items = await PortfolioRepository(db).list_for_artist(int(raw_artist))
    return web.json_response(
        {
            "items": [
                {
                    "id": int(item["id"]),
                    "photo_url": _portfolio_photo_url(item),
                    "title": _portfolio_title(item["title"]),
                }
                for item in items
            ]
        }
    )


async def create_booking(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    bot: Bot = request.app["bot"]
    user = await _current_user(request)

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    name = str(payload.get("name") or "").strip()
    phone = str(payload.get("phone") or "").strip()
    date = str(payload.get("date") or "").strip()
    time = str(payload.get("time") or "").strip()
    comment = str(payload.get("comment") or "").strip()
    custom_text = str(payload.get("custom_text") or "").strip()
    upload_id = str(payload.get("upload_id") or "").strip()

    if not 2 <= len(name) <= 60:
        return _error("Укажите имя (2–60 символов)")
    if not 10 <= len(re.sub(r"\D", "", phone)) <= 15:
        return _error("Укажите корректный телефон")
    if not DATE_RE.match(date) or not TIME_RE.match(time):
        return _error("Выберите дату и время")

    sketch_id = payload.get("sketch_id")
    artist_id = payload.get("artist_id")
    sketch_id = int(sketch_id) if sketch_id else None
    artist_id = int(artist_id) if artist_id else None

    custom_photo = None
    if upload_id:
        try:
            custom_photo = _upload_photo_id(upload_id)
        except ValueError as exc:
            return _error(str(exc))

    if sketch_id is None and not custom_photo and len(custom_text) < 10:
        return _error("Опишите идею или прикрепите референс")

    form = {
        "sketch_id": sketch_id,
        "artist_id": artist_id,
        "is_custom": sketch_id is None,
        "custom_photo_id": custom_photo,
        "customer_name": name,
        "phone": phone,
        "date": date,
        "time": time,
        "comment": custom_text or comment or None,
    }

    try:
        booking_id = await _service(db).create(int(user["id"]), form)
    except BookingError as exc:
        return _error(str(exc))

    row = await BookingRepository(db).with_sketch(booking_id)
    if row is not None:
        await notify_admins(bot, row, username=user["username"])

    # Мастер, к которому записались, получает отдельное уведомление.
    # Функция безопасная: без tg_id или с недоступным ботом просто пишет в лог.
    if artist_id is not None and row is not None:
        artist_row = await ArtistRepository(db).get(int(artist_id))
        if artist_row is not None:
            await notify_artist_new_booking(
                bot, artist_row, row, row["sketch_title"]
            )

    return web.json_response(
        {
            "id": booking_id,
            "date": date,
            "label": human_date_long(date),
            "time": time,
            "artist": row["artist_name"] if row is not None else None,
        }
    )


async def create_consultation(request: web.Request) -> web.Response:
    """Запись на консультацию: тот же слот мастера, но без эскиза.

    Пишется в bookings с kind='consultation' — поэтому слоты, выходные
    мастера, blocked_slots, статусы, админка и кабинет мастера работают
    без отдельных таблиц и проверок.
    """
    db: Database = request.app["db"]
    bot: Bot = request.app["bot"]
    user = await _current_user(request)

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    name = str(payload.get("name") or "").strip()
    phone = str(payload.get("phone") or "").strip()
    date = str(payload.get("date") or "").strip()
    time = str(payload.get("time") or "").strip()
    comment = str(payload.get("comment") or "").strip()

    if not 2 <= len(name) <= 60:
        return _error("Укажите имя (2–60 символов)")
    if not 10 <= len(re.sub(r"\D", "", phone)) <= 15:
        return _error("Укажите корректный телефон")
    if not DATE_RE.match(date) or not TIME_RE.match(time):
        return _error("Выберите дату и время")
    if len(comment) > COMMENT_MAX:
        return _error(f"Слишком длинный комментарий (до {COMMENT_MAX} символов)")

    raw_artist = payload.get("artist_id")
    if raw_artist is None or raw_artist == "":
        artist_id = None
    elif isinstance(raw_artist, bool) or not str(raw_artist).strip().isdigit():
        return _error("Некорректный мастер")
    else:
        artist_id = int(str(raw_artist).strip())

    form = {
        "kind": "consultation",
        "sketch_id": None,
        "artist_id": artist_id,
        "is_custom": False,
        "custom_photo_id": None,
        "customer_name": name,
        "phone": phone,
        "date": date,
        "time": time,
        "comment": comment or None,
    }

    try:
        booking_id = await _service(db).create(int(user["id"]), form)
    except BookingError as exc:
        return _error(str(exc))

    row = await BookingRepository(db).with_sketch(booking_id)
    if row is not None:
        await notify_admins(bot, row, username=user["username"])

    if artist_id is not None and row is not None:
        artist_row = await ArtistRepository(db).get(int(artist_id))
        if artist_row is not None:
            await notify_artist_new_booking(bot, artist_row, row, None)

    return web.json_response(
        {
            "id": booking_id,
            "kind": "consultation",
            "date": date,
            "label": human_date_long(date),
            "time": time,
            "artist": row["artist_name"] if row is not None else None,
        }
    )


async def my_bookings(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    user = await _current_user(request)

    rows = await BookingRepository(db).for_user(int(user["id"]), limit=30)
    items = []
    for row in rows:
        items.append(
            {
                "id": int(row["id"]),
                "status": row["status"],
                "status_label": booking_status_label(row["status"]),
                "date": row["date"],
                "label": human_date(row["date"]),
                "time": row["time"],
                "artist": row["artist_name"] if "artist_name" in row.keys() else None,
                "sketch": row["sketch_title"] if "sketch_title" in row.keys() else None,
                "is_custom": bool(row["is_custom"]),
                "kind": row["kind"] if "kind" in row.keys() else "booking",
                "can_cancel": row["status"] in {"new", "confirmed"},
            }
        )
    return web.json_response({"items": items})


async def cancel_booking(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    bot: Bot = request.app["bot"]
    user = await _current_user(request)

    raw_id = request.match_info.get("booking_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный номер записи")

    try:
        await _service(db).cancel_by_client(int(raw_id), int(user["id"]))
    except BookingError as exc:
        return _error(str(exc))

    # Уведомляем мастера, у которого была запись (если он привязан к Telegram)
    booking = await BookingRepository(db).get(int(raw_id))
    if booking is not None and booking["artist_id"] is not None:
        artist_row = await ArtistRepository(db).get(int(booking["artist_id"]))
        if artist_row is not None:
            await notify_artist_cancelled(bot, artist_row, booking)

    return web.json_response({"ok": True})


# ---------------------------------------------------------------- кабинет мастера
# Доступ проверяет artist_middleware: request["artist"] — карточка мастера,
# привязанного к Telegram ID текущего пользователя.


async def artist_overview(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]
    artist_id = int(artist["id"])

    bookings = BookingRepository(db)
    return web.json_response(
        {
            "artist": await _artist_item(ArtistRepository(db), artist),
            "stats": {
                "bookings_total": await bookings.count_for_artist(artist_id),
                "by_status": await bookings.counts_by_status_for_artist(artist_id),
                "revenue_done": await bookings.done_sum_for_artist(artist_id),
                "upcoming": await bookings.upcoming_for_artist(
                    artist_id, datetime.date.today().isoformat()
                ),
            },
        }
    )


async def artist_bookings(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]

    status = request.query.get("status", "all").strip() or "all"
    if status not in BOOKING_FILTERS:
        return _error("Некорректный статус")

    raw_limit = request.query.get("limit", "50").strip()
    limit = int(raw_limit) if raw_limit.isdigit() else 50
    limit = max(1, min(limit, 200))

    rows = await BookingRepository(db).list_for_artist(
        int(artist["id"]), None if status == "all" else status, limit
    )
    items = [
        {
            "id": int(row["id"]),
            "date": row["date"],
            "label": human_date(row["date"]),
            "time": row["time"],
            "customer": row["customer_name"],
            "phone": row["phone"],
            "sketch": row["sketch_title"] if "sketch_title" in row.keys() else None,
            "is_custom": bool(row["is_custom"]),
            "kind": row["kind"] if "kind" in row.keys() else "booking",
            "status": row["status"],
            "status_label": booking_status_label(row["status"]),
        }
        for row in rows
    ]
    return web.json_response({"items": items})


async def artist_booking_status(request: web.Request) -> web.Response:
    """Мастер меняет статус только своей записи и только допустимым переходом."""
    db: Database = request.app["db"]
    artist = request["artist"]

    raw_id = request.match_info.get("booking_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный номер записи")

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    status = _text(payload, "status")
    if status not in ARTIST_BOOKING_STATUSES:
        return _error("Некорректный статус")

    booking = await BookingRepository(db).get(int(raw_id))
    if (
        booking is None
        or booking["artist_id"] is None
        or int(booking["artist_id"]) != int(artist["id"])
    ):
        return _error("Запись не найдена")

    allowed = ARTIST_STATUS_TRANSITIONS.get(str(booking["status"]), ())
    if status not in allowed:
        return _error("Этот статус сейчас недоступен")

    try:
        await _service(db).change_status(int(raw_id), status)
    except BookingError as exc:
        return _error(str(exc))
    return web.json_response({"ok": True})


async def artist_profile(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]
    artist_repo = ArtistRepository(db)

    artist_data = await _artist_item(artist_repo, artist)
    artist_data["tg_id"] = (
        int(artist["tg_id"]) if artist["tg_id"] is not None else None
    )
    styles = await StyleRepository(db).list_active()
    return web.json_response(
        {
            "artist": artist_data,
            "styles": [
                {"id": int(style["id"]), "title": style["title"]}
                for style in styles
            ],
        }
    )


async def artist_profile_save(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]
    artist_id = int(artist["id"])
    repo = ArtistRepository(db)

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    name = None
    comment = None
    photo_id = None
    style_ids: list[int] | None = None
    try:
        if "name" in payload:
            name = parse_title(_text(payload, "name"))
        if "comment" in payload:
            comment = _text(payload, "comment")
        if "upload_id" in payload and _text(payload, "upload_id"):
            photo_id = _upload_photo_id(_text(payload, "upload_id"))
        style_ids = _style_ids(payload)
    except ValueError as exc:
        return _error(str(exc))

    if comment is not None and len(comment) > COMMENT_MAX:
        return _error(f"Слишком длинный комментарий (до {COMMENT_MAX} символов)")
    if style_ids:
        try:
            await _check_styles(db, style_ids)
        except ValueError as exc:
            return _error(str(exc))

    await repo.update(artist_id, name=name, comment=comment)
    if photo_id is not None:
        await repo.set_photo(artist_id, photo_id)
    if style_ids is not None:
        await repo.set_styles(artist_id, style_ids)
    return web.json_response({"ok": True})


async def artist_portfolio(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]

    items = await PortfolioRepository(db).list_for_artist(int(artist["id"]))
    return web.json_response(
        {
            "items": [
                {
                    "id": int(item["id"]),
                    "photo_url": _portfolio_photo_url(item),
                    "title": _portfolio_title(item["title"]),
                }
                for item in items
            ]
        }
    )


async def artist_portfolio_add(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    try:
        photo_id = _upload_photo_id(_text(payload, "upload_id"))
    except ValueError as exc:
        return _error(str(exc))

    title = _portfolio_title(_text(payload, "title"))
    if len(title) > PORTFOLIO_TITLE_MAX:
        return _error(f"Подпись должна быть до {PORTFOLIO_TITLE_MAX} символов")

    item_id = await PortfolioRepository(db).add(
        artist_id=int(artist["id"]), photo_id=photo_id, title=title
    )
    return web.json_response({"id": item_id})


async def artist_portfolio_delete(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]

    raw_id = request.match_info.get("item_id", "")
    if not raw_id.isdigit():
        return _error("Некорректная работа")

    repo = PortfolioRepository(db)
    item = await repo.get(int(raw_id))
    # Чужую работу удалить нельзя: id мастера берётся из tg_id, а не из запроса
    if item is None or int(item["artist_id"]) != int(artist["id"]):
        return _error("Работа не найдена")

    await repo.delete(int(raw_id))
    return web.json_response({"ok": True})


async def artist_days(request: web.Request) -> web.Response:
    """Ближайшие дни мастера: работает / выходной."""
    db: Database = request.app["db"]
    artist = request["artist"]

    days_list = future_days()
    off_map: dict[str, bool] = {}
    if days_list:
        off_map = await ArtistDayOffRepository(db).days_off_for(
            int(artist["id"]), days_list[0], days_list[-1]
        )

    return web.json_response(
        {
            "days": [
                {
                    "date": date,
                    "label": human_date(date),
                    "off": bool(off_map.get(date)),
                }
                for date in days_list
            ]
        }
    )


async def artist_day_set(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    artist = request["artist"]

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    date = _text(payload, "date")
    if not DATE_RE.match(date):
        return _error("Некорректная дата")
    try:
        parse_date(date)
    except ValueError:
        return _error("Некорректная дата")

    await ArtistDayOffRepository(db).set_day_off(
        int(artist["id"]), date, bool(payload.get("off"))
    )
    return web.json_response({"ok": True})


async def upload(request: web.Request) -> web.Response:
    kind = request.query.get("kind", "").strip()
    if kind and kind not in UPLOAD_KINDS:
        return _error("Некорректный тип загрузки")

    if not request.content_type.startswith("multipart/"):
        return _error("Ожидается файл")

    uploads = config.data_dir / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)

    reader = await request.multipart()
    part = await reader.next()
    if part is None or part.name != "photo":
        return _error("Поле photo не найдено")

    extension = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}.get(
        part.headers.get("Content-Type", "").split(";")[0]
    )
    if extension is None:
        return _error("Поддерживаются JPG, PNG и WEBP")

    filename = f"{uuid.uuid4().hex}.{extension}"
    target = uploads / filename

    size = 0
    with target.open("wb") as handle:
        while True:
            chunk = await part.read_chunk(64 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_UPLOAD:
                handle.close()
                target.unlink(missing_ok=True)
                return _error("Файл больше 8 МБ")
            handle.write(chunk)

    return web.json_response(
        {"upload_id": filename, "url": media_url("upload", filename)}
    )


# ---------------------------------------------------------------- админский API


async def admin_overview(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    bookings = BookingRepository(db)

    stats = {
        "users": await UserRepository(db).count(),
        "sketches": await SketchRepository(db).count(),
        "artists": await ArtistRepository(db).count(),
        "bookings_total": await bookings.count_all(),
        "by_status": await bookings.counts_by_status(),
        "revenue_planned": await bookings.planned_sum(),
        "revenue_done": await bookings.done_sum(),
    }
    return web.json_response({"stats": stats})


async def admin_bookings(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    status = request.query.get("status", "all").strip() or "all"
    if status not in BOOKING_FILTERS:
        return _error("Некорректный статус")

    raw_limit = request.query.get("limit", "50").strip()
    limit = int(raw_limit) if raw_limit.isdigit() else 50
    limit = max(1, min(limit, 200))

    rows = await BookingRepository(db).list_filtered(
        None if status == "all" else status, limit
    )
    items = [
        {
            "id": int(row["id"]),
            "status": row["status"],
            "status_label": booking_status_label(row["status"]),
            "date": row["date"],
            "label": human_date(row["date"]),
            "time": row["time"],
            "customer": row["customer_name"],
            "phone": row["phone"],
            "artist": row["artist_name"] if "artist_name" in row.keys() else None,
            "sketch": row["sketch_title"] if "sketch_title" in row.keys() else None,
            "is_custom": bool(row["is_custom"]),
            "kind": row["kind"] if "kind" in row.keys() else "booking",
        }
        for row in rows
    ]
    return web.json_response({"items": items})


async def admin_booking_status(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("booking_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный номер записи")

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    status = _text(payload, "status")
    if status not in ADMIN_BOOKING_STATUSES:
        return _error("Некорректный статус")

    try:
        await _service(db).change_status(int(raw_id), status)
    except BookingError as exc:
        return _error(str(exc))
    return web.json_response({"ok": True})


async def admin_booking_delete(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("booking_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный номер записи")

    try:
        await _service(db).delete_booking(int(raw_id))
    except BookingError as exc:
        return _error(str(exc))
    return web.json_response({"ok": True})


async def admin_bookings_purge(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    mode = request.query.get("status", "").strip()
    if mode not in CLEAN_MODES:
        return _error("Некорректный статус")

    removed = await _service(db).purge(CLEAN_MODES[mode])
    return web.json_response({"removed": removed})


async def admin_sketches(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_style = request.query.get("style_id", "").strip()
    repo = SketchRepository(db)

    if raw_style:
        if not raw_style.isdigit():
            return _error("Некорректный стиль")
        rows = await repo.list_by_style(int(raw_style), only_active=False)
    else:
        rows = await _all_sketches(repo)

    return web.json_response({"items": [_admin_sketch_item(row) for row in rows]})


async def admin_sketch_create(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    try:
        style_id = int(payload.get("style_id"))
    except (TypeError, ValueError):
        return _error("Выберите стиль")
    if await StyleRepository(db).get(style_id) is None:
        return _error("Стиль не найден")

    try:
        title = parse_title(_text(payload, "title"))
        price = parse_price(_text(payload, "price"))
        size_cm = parse_size(_text(payload, "size"))
        # Количество по умолчанию — 1 шт., диапазон 0…999
        quantity = _parse_quantity(payload.get("quantity", 1))
        photo_id = ""
        upload_id = _text(payload, "upload_id")
        if upload_id:
            photo_id = _upload_photo_id(upload_id)
    except ValueError as exc:
        return _error(str(exc))

    description = _text(payload, "description")
    if len(description) > DESCRIPTION_MAX:
        return _error(f"Слишком длинное описание (до {DESCRIPTION_MAX} символов)")

    sketch_id = await SketchRepository(db).create(
        style_id=style_id,
        title=title,
        photo_id=photo_id,
        description=description,
        size_cm=size_cm,
        price=price,
        quantity=quantity,
    )
    return web.json_response({"id": sketch_id})


async def admin_sketch_update(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("sketch_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный эскиз")

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    repo = SketchRepository(db)
    if await repo.get(int(raw_id)) is None:
        return _error("Эскиз не найден")

    fields: dict = {}
    try:
        if "title" in payload:
            fields["title"] = parse_title(_text(payload, "title"))
        if "size" in payload:
            fields["size_cm"] = parse_size(_text(payload, "size"))
        if "price" in payload:
            fields["price"] = parse_price(_text(payload, "price"))
        if "quantity" in payload:
            # Завоз/корректировка склада: 0…999, статус пересчитает репозиторий
            fields["quantity"] = _parse_quantity(payload.get("quantity"))
        if "upload_id" in payload and _text(payload, "upload_id"):
            fields["photo_id"] = _upload_photo_id(_text(payload, "upload_id"))
    except ValueError as exc:
        return _error(str(exc))

    if "description" in payload:
        description = _text(payload, "description")
        if len(description) > DESCRIPTION_MAX:
            return _error(f"Слишком длинное описание (до {DESCRIPTION_MAX} символов)")
        fields["description"] = description

    await repo.update(int(raw_id), **fields)
    return web.json_response({"ok": True})


async def admin_sketch_toggle(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("sketch_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный эскиз")

    repo = SketchRepository(db)
    sketch = await repo.get(int(raw_id))
    if sketch is None:
        return _error("Эскиз не найден")

    is_active = not bool(sketch["is_active"])
    await repo.set_active(int(raw_id), is_active)
    return web.json_response({"ok": True, "is_active": is_active})


async def admin_sketch_delete(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("sketch_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный эскиз")

    repo = SketchRepository(db)
    if await repo.get(int(raw_id)) is None:
        return _error("Эскиз не найден")

    await repo.delete(int(raw_id))
    return web.json_response({"ok": True})


async def admin_artists(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    repo = ArtistRepository(db)
    portfolio = PortfolioRepository(db)

    items = []
    for artist in await repo.list_all():
        item = await _artist_item(repo, artist)
        item["tg_id"] = (
            int(artist["tg_id"]) if artist["tg_id"] is not None else None
        )
        item["is_active"] = bool(artist["is_active"])
        item["portfolio_count"] = await portfolio.count_for_artist(int(artist["id"]))
        items.append(item)
    return web.json_response({"items": items})


async def admin_artist_create(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    try:
        name = parse_title(_text(payload, "name"))
        style_ids = _style_ids(payload)
        tg_id = _parse_tg_id(payload)
        photo_id = None
        upload_id = _text(payload, "upload_id")
        if upload_id:
            photo_id = _upload_photo_id(upload_id)
    except ValueError as exc:
        return _error(str(exc))

    comment = _text(payload, "comment")
    if len(comment) > COMMENT_MAX:
        return _error(f"Слишком длинный комментарий (до {COMMENT_MAX} символов)")

    if style_ids:
        try:
            await _check_styles(db, style_ids)
        except ValueError as exc:
            return _error(str(exc))

    try:
        artist_id = await ArtistRepository(db).create(
            name=name, comment=comment, photo_id=photo_id, tg_id=tg_id
        )
    except ValueError as exc:
        # Занятый tg_id: понятная ошибка для админки
        return _error(str(exc))
    if style_ids is not None:
        await ArtistRepository(db).set_styles(artist_id, style_ids)
    return web.json_response({"id": artist_id})


async def admin_artist_update(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("artist_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный мастер")

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    repo = ArtistRepository(db)
    if await repo.get(int(raw_id)) is None:
        return _error("Мастер не найден")

    name = None
    comment = None
    photo_id = None
    style_ids: list[int] | None = None
    tg_id: int | None = None
    tg_id_given = "tg_id" in payload
    try:
        if "name" in payload:
            name = parse_title(_text(payload, "name"))
        if "comment" in payload:
            comment = _text(payload, "comment")
        if "upload_id" in payload and _text(payload, "upload_id"):
            photo_id = _upload_photo_id(_text(payload, "upload_id"))
        style_ids = _style_ids(payload)
        if tg_id_given:
            tg_id = _parse_tg_id(payload)
    except ValueError as exc:
        return _error(str(exc))

    if comment is not None and len(comment) > COMMENT_MAX:
        return _error(f"Слишком длинный комментарий (до {COMMENT_MAX} символов)")
    if style_ids:
        try:
            await _check_styles(db, style_ids)
        except ValueError as exc:
            return _error(str(exc))

    # Привязку к Telegram меняем первой: при занятом tg_id ничего не сохраняем
    if tg_id_given:
        try:
            await repo.set_tg_id(int(raw_id), tg_id)
        except ValueError as exc:
            return _error(str(exc))

    await repo.update(int(raw_id), name=name, comment=comment)
    if photo_id is not None:
        await repo.set_photo(int(raw_id), photo_id)
    if style_ids is not None:
        await repo.set_styles(int(raw_id), style_ids)
    return web.json_response({"ok": True})


async def admin_artist_toggle(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("artist_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный мастер")

    repo = ArtistRepository(db)
    artist = await repo.get(int(raw_id))
    if artist is None:
        return _error("Мастер не найден")

    is_active = not bool(artist["is_active"])
    await repo.set_active(int(raw_id), is_active)
    return web.json_response({"ok": True, "is_active": is_active})


async def admin_artist_delete(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("artist_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный мастер")

    repo = ArtistRepository(db)
    if await repo.get(int(raw_id)) is None:
        return _error("Мастер не найден")

    await repo.delete(int(raw_id))
    return web.json_response({"ok": True})


async def admin_artist_days(request: web.Request) -> web.Response:
    """Выходные мастера на период записи (тот же период, что и в графике)."""
    db: Database = request.app["db"]
    raw_id = request.match_info.get("artist_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный мастер")
    artist_id = int(raw_id)
    if await ArtistRepository(db).get(artist_id) is None:
        return _error("Мастер не найден")

    days_list = future_days()
    off_map: dict[str, bool] = {}
    if days_list:
        off_map = await ArtistDayOffRepository(db).days_off_for(
            artist_id, days_list[0], days_list[-1]
        )

    return web.json_response(
        {
            "days": [
                {
                    "date": date,
                    "label": human_date(date),
                    "off": bool(off_map.get(date)),
                }
                for date in days_list
            ]
        }
    )


async def admin_artist_day_set(request: web.Request) -> web.Response:
    """Включает или снимает выходной мастера на конкретную дату."""
    db: Database = request.app["db"]
    raw_id = request.match_info.get("artist_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный мастер")
    artist_id = int(raw_id)

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    date = _text(payload, "date")
    if not DATE_RE.match(date):
        return _error("Некорректная дата")
    try:
        parse_date(date)
    except ValueError:
        return _error("Некорректная дата")

    if await ArtistRepository(db).get(artist_id) is None:
        return _error("Мастер не найден")

    await ArtistDayOffRepository(db).set_day_off(
        artist_id, date, bool(payload.get("off"))
    )
    return web.json_response({"ok": True})


async def admin_portfolio_add(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("artist_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный мастер")
    if await ArtistRepository(db).get(int(raw_id)) is None:
        return _error("Мастер не найден")

    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    try:
        photo_id = _upload_photo_id(_text(payload, "upload_id"))
    except ValueError as exc:
        return _error(str(exc))

    # Подпись необязательна: пустая строка и заглушка сохраняются как ''
    title = _portfolio_title(_text(payload, "title"))
    if len(title) > PORTFOLIO_TITLE_MAX:
        return _error(f"Подпись должна быть до {PORTFOLIO_TITLE_MAX} символов")

    item_id = await PortfolioRepository(db).add(
        artist_id=int(raw_id), photo_id=photo_id, title=title
    )
    return web.json_response({"id": item_id})


async def admin_portfolio_delete(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("item_id", "")
    if not raw_id.isdigit():
        return _error("Некорректная работа")

    repo = PortfolioRepository(db)
    if await repo.get(int(raw_id)) is None:
        return _error("Работа не найдена")

    await repo.delete(int(raw_id))
    return web.json_response({"ok": True})


async def admin_styles(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    rows = await StyleRepository(db).list_all()
    return web.json_response(
        {
            "items": [
                {
                    "id": int(row["id"]),
                    "title": row["title"],
                    "emoji": row["emoji"],
                    "description": row["description"],
                    "is_active": bool(row["is_active"]),
                }
                for row in rows
            ]
        }
    )


async def admin_style_create(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    try:
        title = parse_title(_text(payload, "title"))
    except ValueError as exc:
        return _error(str(exc))

    emoji = _text(payload, "emoji") or DEFAULT_STYLE_EMOJI
    emoji = emoji[:4]

    description = _text(payload, "description")
    if len(description) > STYLE_DESCRIPTION_MAX:
        return _error(
            f"Слишком длинное описание (до {STYLE_DESCRIPTION_MAX} символов)"
        )

    style_id = await StyleRepository(db).create(
        title=title, emoji=emoji, description=description
    )
    return web.json_response({"id": style_id})


async def admin_style_toggle(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("style_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный стиль")

    repo = StyleRepository(db)
    style = await repo.get(int(raw_id))
    if style is None:
        return _error("Стиль не найден")

    is_active = not bool(style["is_active"])
    await repo.set_active(int(raw_id), is_active)
    return web.json_response({"ok": True, "is_active": is_active})


async def admin_style_delete(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    raw_id = request.match_info.get("style_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный стиль")

    repo = StyleRepository(db)
    if await repo.get(int(raw_id)) is None:
        return _error("Стиль не найден")

    await repo.delete(int(raw_id))
    return web.json_response({"ok": True})


async def admin_schedule(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    days_list = future_days()

    closed: set[str] = set()
    closed_repo = ClosedDayRepository(db)
    for date in days_list:
        if await closed_repo.is_closed(date):
            closed.add(date)

    blocked: dict[str, int] = {}
    blocked_times: dict[str, list[str]] = {}
    if days_list:
        repo = BlockedSlotRepository(db)
        blocked = await repo.counts_between(days_list[0], days_list[-1])
        blocked_times = await repo.times_between(days_list[0], days_list[-1])

    return web.json_response(
        {
            "days": [
                {
                    "date": date,
                    "label": human_date(date),
                    "closed": date in closed,
                    "blocked_count": blocked.get(date, 0),
                    "blocked_slots": blocked_times.get(date, []),
                }
                for date in days_list
            ],
            "slots": work_slots(),
        }
    )


async def admin_schedule_day(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    date = _text(payload, "date")
    if not DATE_RE.match(date):
        return _error("Некорректная дата")

    repo = ClosedDayRepository(db)
    if bool(payload.get("closed")):
        await repo.add(date)
    else:
        await repo.remove(date)
    return web.json_response({"ok": True})


async def admin_schedule_slot(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    payload = await _payload(request)
    if payload is None:
        return _error("Некорректный запрос")

    date = _text(payload, "date")
    time = _text(payload, "time")
    if not DATE_RE.match(date) or not TIME_RE.match(time):
        return _error("Некорректная дата или время")
    if time not in work_slots():
        return _error("Нет такого времени в графике")

    repo = BlockedSlotRepository(db)
    if bool(payload.get("blocked")):
        await repo.add(date, time)
    else:
        await repo.remove(date, time)
    return web.json_response({"ok": True})


# ---------------------------------------------------------------- медиа


async def _send_media(request: web.Request, value: str | None, kind: str, identity: str):
    if not check_signature(kind, identity, request.query.get("s")):
        raise web.HTTPForbidden()

    path = local_photo_path(value)
    if path is not None:
        return web.FileResponse(path)

    if value:
        data = await telegram_photo(request.app["bot"], str(value))
        if data:
            return web.Response(body=data, content_type="image/jpeg")

    raise web.HTTPNotFound()


async def media_artist(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    identity = request.match_info["artist_id"]
    if not identity.isdigit():
        raise web.HTTPNotFound()

    artist = await ArtistRepository(db).get(int(identity))
    if artist is None:
        raise web.HTTPNotFound()
    return await _send_media(request, artist["photo_id"], "artist", identity)


async def media_sketch(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    identity = request.match_info["sketch_id"]
    if not identity.isdigit():
        raise web.HTTPNotFound()

    sketch = await SketchRepository(db).get(int(identity))
    if sketch is None:
        raise web.HTTPNotFound()
    return await _send_media(request, sketch["photo_id"], "sketch", identity)


async def media_portfolio(request: web.Request) -> web.Response:
    """Фото работы из портфолио: file_id из Telegram проксируется как картинка."""
    db: Database = request.app["db"]
    identity = request.match_info["item_id"]
    if not identity.isdigit():
        raise web.HTTPNotFound()

    item = await PortfolioRepository(db).get(int(identity))
    if item is None:
        raise web.HTTPNotFound()
    return await _send_media(request, item["photo_id"], "portfolio", identity)


async def media_upload(request: web.Request) -> web.Response:
    identity = request.match_info["name"]
    if not UPLOAD_RE.match(identity):
        raise web.HTTPNotFound()
    if not check_signature("upload", identity, request.query.get("s")):
        raise web.HTTPForbidden()

    path = config.data_dir / "uploads" / identity
    if not path.is_file():
        raise web.HTTPNotFound()
    return web.FileResponse(path)


# ---------------------------------------------------------------- каркас


@web.middleware
async def auth_middleware(request: web.Request, handler):
    if not request.path.startswith("/api/"):
        return await handler(request)

    init_data = request.headers.get("X-Telegram-Init-Data")
    tg_user = validate_init_data(init_data, config.bot_token)

    if tg_user is None and os.getenv("DEV_MODE") == "1":
        # Локальный запуск без Telegram: подставляем тестового пользователя
        tg_user = {"id": int(os.getenv("DEV_USER_ID", "1")), "first_name": "Тест"}

    if tg_user is None:
        return web.json_response({"error": "unauthorized"}, status=401)

    request["tg_user"] = tg_user
    return await handler(request)


@web.middleware
async def admin_middleware(request: web.Request, handler):
    """Все /api/admin/* доступны только Telegram id из ADMIN_IDS."""
    if not request.path.startswith("/api/admin"):
        return await handler(request)
    if not _is_admin(request):
        return web.json_response({"error": "forbidden"}, status=403)
    return await handler(request)


@web.middleware
async def artist_middleware(request: web.Request, handler):
    """Кабинет мастера: нужен Telegram ID, привязанный к artists.tg_id.

    Проверяется только путь /api/artist/ (слэш в конце), чтобы не задеть
    публичный список мастеров /api/artists.
    """
    if not request.path.startswith("/api/artist/"):
        return await handler(request)
    artist = await _current_artist(request)
    if artist is None:
        return web.json_response({"error": "forbidden"}, status=403)
    request["artist"] = artist
    return await handler(request)


@web.middleware
async def errors_middleware(request: web.Request, handler):
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except Exception:  # noqa: BLE001
        logger.exception("Ошибка при обработке %s", request.path)
        return web.json_response({"error": "Внутренняя ошибка"}, status=500)


@web.middleware
async def cache_middleware(request: web.Request, handler):
    """Статика и главная страница: всегда ревалидировать с сервером.

    Без Cache-Control WebView Telegram держит старые app.js по эвристике
    от Last-Modified, и обновления интерфейса не доходят до телефонов.
    """
    response = await handler(request)
    if request.path == "/" or request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response


async def index(request: web.Request) -> web.Response:
    response = web.FileResponse(WEBAPP_DIR / "index.html")
    response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response


async def favicon(request: web.Request) -> web.Response:
    raise web.HTTPNoContent()


def create_app(db: Database, bot: Bot) -> web.Application:
    app = web.Application(client_max_size=MAX_UPLOAD + 1024 * 1024)
    app["db"] = db
    app["bot"] = bot

    app.middlewares.append(errors_middleware)
    app.middlewares.append(cache_middleware)
    app.middlewares.append(auth_middleware)
    app.middlewares.append(admin_middleware)
    app.middlewares.append(artist_middleware)

    app.router.add_get("/api/bootstrap", bootstrap)
    app.router.add_get("/api/sketches", sketches)
    app.router.add_get("/api/days", days)
    app.router.add_get("/api/slots", slots)
    app.router.add_get("/api/artists", artists)
    app.router.add_get("/api/portfolio", portfolio)
    app.router.add_post("/api/bookings", create_booking)
    app.router.add_post("/api/consultations", create_consultation)
    app.router.add_get("/api/bookings", my_bookings)
    app.router.add_post("/api/bookings/{booking_id}/cancel", cancel_booking)
    app.router.add_post("/api/upload", upload)

    # кабинет мастера (доступ проверяет artist_middleware)
    app.router.add_get("/api/artist/overview", artist_overview)
    app.router.add_get("/api/artist/bookings", artist_bookings)
    app.router.add_post(
        "/api/artist/bookings/{booking_id}/status", artist_booking_status
    )
    app.router.add_get("/api/artist/profile", artist_profile)
    app.router.add_post("/api/artist/profile", artist_profile_save)
    app.router.add_get("/api/artist/portfolio", artist_portfolio)
    app.router.add_post("/api/artist/portfolio", artist_portfolio_add)
    app.router.add_delete(
        "/api/artist/portfolio/{item_id}", artist_portfolio_delete
    )
    app.router.add_get("/api/artist/days", artist_days)
    app.router.add_post("/api/artist/days", artist_day_set)

    # админский API (доступ проверяет admin_middleware)
    app.router.add_get("/api/admin/overview", admin_overview)
    app.router.add_get("/api/admin/bookings", admin_bookings)
    app.router.add_delete("/api/admin/bookings", admin_bookings_purge)
    app.router.add_post(
        "/api/admin/bookings/{booking_id}/status", admin_booking_status
    )
    app.router.add_delete("/api/admin/bookings/{booking_id}", admin_booking_delete)

    app.router.add_get("/api/admin/sketches", admin_sketches)
    app.router.add_post("/api/admin/sketches", admin_sketch_create)
    app.router.add_post(
        "/api/admin/sketches/{sketch_id}/update", admin_sketch_update
    )
    app.router.add_post(
        "/api/admin/sketches/{sketch_id}/toggle", admin_sketch_toggle
    )
    app.router.add_delete("/api/admin/sketches/{sketch_id}", admin_sketch_delete)

    app.router.add_get("/api/admin/artists", admin_artists)
    app.router.add_post("/api/admin/artists", admin_artist_create)
    app.router.add_post(
        "/api/admin/artists/{artist_id}/update", admin_artist_update
    )
    app.router.add_post(
        "/api/admin/artists/{artist_id}/toggle", admin_artist_toggle
    )
    app.router.add_delete("/api/admin/artists/{artist_id}", admin_artist_delete)
    app.router.add_get("/api/admin/artists/{artist_id}/days", admin_artist_days)
    app.router.add_post("/api/admin/artists/{artist_id}/days", admin_artist_day_set)
    app.router.add_post(
        "/api/admin/artists/{artist_id}/portfolio", admin_portfolio_add
    )
    app.router.add_delete("/api/admin/portfolio/{item_id}", admin_portfolio_delete)

    app.router.add_get("/api/admin/styles", admin_styles)
    app.router.add_post("/api/admin/styles", admin_style_create)
    app.router.add_post("/api/admin/styles/{style_id}/toggle", admin_style_toggle)
    app.router.add_delete("/api/admin/styles/{style_id}", admin_style_delete)

    app.router.add_get("/api/admin/schedule", admin_schedule)
    app.router.add_post("/api/admin/schedule/day", admin_schedule_day)
    app.router.add_post("/api/admin/schedule/slot", admin_schedule_slot)

    app.router.add_get("/media/artist/{artist_id}", media_artist)
    app.router.add_get("/media/sketch/{sketch_id}", media_sketch)
    app.router.add_get("/media/portfolio/{item_id}", media_portfolio)
    app.router.add_get("/media/upload/{name}", media_upload)

    app.router.add_get("/", index)
    app.router.add_get("/favicon.ico", favicon)
    app.router.add_static("/static/", path=WEBAPP_DIR, name="static")

    return app
