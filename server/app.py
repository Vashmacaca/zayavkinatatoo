"""HTTP-сервер Mini App: API + статика + прокси фотографий."""

from __future__ import annotations

import json
import logging
import os
import re
import uuid
from aiogram import Bot
from aiohttp import web

from bot.config import BASE_DIR, config
from bot.database import Database
from bot.database.repositories import (
    ArtistRepository,
    BlockedSlotRepository,
    BookingRepository,
    ClosedDayRepository,
    SketchRepository,
    StyleRepository,
    UserRepository,
)
from bot.services.booking_service import BookingError, BookingService
from bot.services.notify import notify_admins
from bot.utils.slots import human_date, human_date_long
from bot.utils.texts import booking_status_label, money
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
MAX_UPLOAD = 8 * 1024 * 1024


def _service(db: Database) -> BookingService:
    return BookingService(
        db=db,
        bookings=BookingRepository(db),
        sketches=SketchRepository(db),
        closed_days=ClosedDayRepository(db),
        blocked_slots=BlockedSlotRepository(db),
        artists=ArtistRepository(db),
    )


def _error(message: str, status: int = 400) -> web.Response:
    return web.json_response({"error": message}, status=status)


async def _current_user(request: web.Request):
    db: Database = request.app["db"]
    tg_user = request["tg_user"]
    return await UserRepository(db).ensure(
        tg_id=int(tg_user["id"]),
        username=tg_user.get("username"),
        first_name=tg_user.get("first_name"),
    )


# ---------------------------------------------------------------- API


async def bootstrap(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    user = await _current_user(request)

    styles = await StyleRepository(db).list_active()
    artists = await ArtistRepository(db).list_active()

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
            "styles": [
                {
                    "id": int(style["id"]),
                    "title": style["title"],
                    "emoji": style["emoji"],
                    "description": style["description"],
                }
                for style in styles
            ],
            "artists": [
                {
                    "id": int(artist["id"]),
                    "name": artist["name"],
                    "comment": artist["comment"],
                    "photo_url": media_url("artist", int(artist["id"]))
                    if artist["photo_id"]
                    else None,
                }
                for artist in artists
            ],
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
                "status": row["status"],
                "photo_url": media_url("sketch", int(row["id"])),
            }
        )
    return web.json_response({"items": result})


async def _all_sketches(repo: SketchRepository):
    """Все активные эскизы (без фильтра по стилю)."""
    return await repo.db.fetch_all(
        "SELECT * FROM sketches WHERE is_active = 1 ORDER BY id DESC"
    )


async def days(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    service = _service(db)
    day_list, unavailable = await service.available_days()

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
    if not DATE_RE.match(date):
        return _error("Некорректная дата")

    service = _service(db)
    free = await service.free_slots(date)
    return web.json_response({"date": date, "slots": free})


async def artists_for_slot(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    date = request.query.get("date", "").strip()
    time = request.query.get("time", "").strip()
    if not DATE_RE.match(date) or not TIME_RE.match(time):
        return _error("Некорректная дата или время")

    service = _service(db)
    artists = await service.free_artists(date, time)

    return web.json_response(
        {
            "artists": [
                {
                    "id": int(artist["id"]),
                    "name": artist["name"],
                    "comment": artist["comment"],
                    "photo_url": media_url("artist", int(artist["id"]))
                    if artist["photo_id"]
                    else None,
                }
                for artist in artists
            ]
        }
    )


async def create_booking(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    bot: Bot = request.app["bot"]
    user = await _current_user(request)

    try:
        payload = await request.json()
    except json.JSONDecodeError:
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
        if not UPLOAD_RE.match(upload_id):
            return _error("Некорректный файл")
        path = config.data_dir / "uploads" / upload_id
        if not path.is_file():
            return _error("Файл не найден, загрузите ещё раз")
        custom_photo = f"file:uploads/{upload_id}"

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

    return web.json_response(
        {
            "id": booking_id,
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
                "can_cancel": row["status"] in {"new", "confirmed"},
            }
        )
    return web.json_response({"items": items})


async def cancel_booking(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    user = await _current_user(request)

    raw_id = request.match_info.get("booking_id", "")
    if not raw_id.isdigit():
        return _error("Некорректный номер записи")

    try:
        await _service(db).cancel_by_client(int(raw_id), int(user["id"]))
    except BookingError as exc:
        return _error(str(exc))

    return web.json_response({"ok": True})


async def upload(request: web.Request) -> web.Response:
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
async def errors_middleware(request: web.Request, handler):
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except Exception:  # noqa: BLE001
        logger.exception("Ошибка при обработке %s", request.path)
        return web.json_response({"error": "Внутренняя ошибка"}, status=500)


async def index(request: web.Request) -> web.Response:
    return web.FileResponse(WEBAPP_DIR / "index.html")


async def favicon(request: web.Request) -> web.Response:
    raise web.HTTPNoContent()


def create_app(db: Database, bot: Bot) -> web.Application:
    app = web.Application(client_max_size=MAX_UPLOAD + 1024 * 1024)
    app["db"] = db
    app["bot"] = bot

    app.middlewares.append(errors_middleware)
    app.middlewares.append(auth_middleware)

    app.router.add_get("/api/bootstrap", bootstrap)
    app.router.add_get("/api/sketches", sketches)
    app.router.add_get("/api/days", days)
    app.router.add_get("/api/slots", slots)
    app.router.add_get("/api/artists", artists_for_slot)
    app.router.add_post("/api/bookings", create_booking)
    app.router.add_get("/api/bookings", my_bookings)
    app.router.add_post("/api/bookings/{booking_id}/cancel", cancel_booking)
    app.router.add_post("/api/upload", upload)

    app.router.add_get("/media/artist/{artist_id}", media_artist)
    app.router.add_get("/media/sketch/{sketch_id}", media_sketch)
    app.router.add_get("/media/upload/{name}", media_upload)

    app.router.add_get("/", index)
    app.router.add_get("/favicon.ico", favicon)
    app.router.add_static("/static/", path=WEBAPP_DIR, name="static")

    return app
