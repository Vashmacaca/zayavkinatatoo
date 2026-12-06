"""Тесты Mini App API через aiohttp test client (без реального Telegram)."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.setdefault("BOT_TOKEN", "0:api-test-token")
os.environ.setdefault("ADMIN_IDS", "999")

from aiohttp import FormData  # noqa: E402
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from bot.config import config  # noqa: E402
from bot.database import Database  # noqa: E402
from bot.database.repositories import (  # noqa: E402
    ArtistRepository,
    BookingRepository,
    SketchRepository,
    StyleRepository,
)
from server.app import create_app  # noqa: E402


class StubBot:
    """Заглушка бота: запоминает отправленные сообщения вместо сети."""

    def __init__(self) -> None:
        self.sent: list[tuple] = []

    async def send_message(self, chat_id, text, **kwargs):  # noqa: ANN001
        self.sent.append(("message", chat_id, text))

    async def send_photo(self, chat_id, photo, caption=None, **kwargs):  # noqa: ANN001
        self.sent.append(("photo", chat_id, caption))


def make_init_data(user: dict, token: str) -> str:
    payload = {
        "auth_date": str(int(time.time())),
        "query_id": "AAHdF6IQAAAAAN0XohDhrOrc",
        "user": json.dumps(user, separators=(",", ":")),
    }
    data_check = "\n".join(f"{key}={payload[key]}" for key in sorted(payload))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    payload["hash"] = hmac.new(
        secret, data_check.encode(), hashlib.sha256
    ).hexdigest()
    return urlencode(payload)


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d49444154789c6360000002000100ffff03000006000557bfabd4000000"
    "0049454e44ae426082"
)


async def run() -> None:
    db_path = Path(tempfile.mkdtemp(prefix="miniapp-test-")) / "studio.db"
    db = Database(db_path)
    await db.connect()

    styles = StyleRepository(db)
    sketches = SketchRepository(db)
    artists = ArtistRepository(db)
    bookings = BookingRepository(db)

    style_id = await styles.create("Лайнворк", "🖤")
    sketch_id = await sketches.create(
        style_id, "Птица", photo_id="photo-1", size_cm="12 см", price=8000
    )
    artist_id = await artists.create("Аня", "лайнуорк", photo_id=None)

    stub = StubBot()
    app = create_app(db, stub)
    client = TestClient(TestServer(app))
    await client.start_server()

    token = config.bot_token
    tg_user = {"id": 777, "first_name": "Иван", "username": "ivan"}
    init_data = make_init_data(tg_user, token)
    headers = {"X-Telegram-Init-Data": init_data}

    try:
        # 1. без авторизации — 401
        response = await client.get("/api/bootstrap")
        check(response.status == 401, f"ожидали 401, получили {response.status}")

        # 2. приветственные данные
        response = await client.get("/api/bootstrap", headers=headers)
        check(response.status == 200, f"bootstrap: {response.status}")
        data = await response.json()
        check(data["salon"]["name"], "нет данных салона")
        check(len(data["styles"]) == 1, "стили не пришли")
        check(len(data["artists"]) == 1, "мастера не пришли")

        # 3. каталог
        response = await client.get("/api/sketches", headers=headers)
        items = (await response.json())["items"]
        check(len(items) == 1 and items[0]["title"] == "Птица", "каталог пуст")
        check(items[0]["price_label"], "нет цены")

        # 4. дни и слоты
        response = await client.get("/api/days", headers=headers)
        days = (await response.json())["days"]
        available = [day for day in days if day["available"]]
        check(bool(available), "нет доступных дней")
        date = available[-1]["date"]

        response = await client.get(f"/api/slots?date={date}", headers=headers)
        slots = (await response.json())["slots"]
        check(bool(slots), "нет свободных слотов")
        slot = slots[0]

        # 5. мастера на слот
        response = await client.get(
            f"/api/artists?date={date}&time={slot}", headers=headers
        )
        free = (await response.json())["artists"]
        check(len(free) == 1 and free[0]["name"] == "Аня", "мастер не найден")

        # 6. создание записи
        payload = {
            "sketch_id": sketch_id,
            "artist_id": artist_id,
            "date": date,
            "time": slot,
            "name": "Иван Петров",
            "phone": "+7 900 111-22-33",
            "comment": "на предплечье",
        }
        response = await client.post("/api/bookings", json=payload, headers=headers)
        check(response.status == 200, f"создание записи: {response.status}")
        created = await response.json()
        booking_id = created["id"]
        check(created["artist"] == "Аня", "мастер не попал в ответ")

        booking = await bookings.get(booking_id)
        check(booking is not None and booking["status"] == "new", "записи нет в БД")
        sketch = await sketches.get(sketch_id)
        check(sketch["status"] == "booked", "эскиз не забронирован")
        check(
            any(item[0] == "message" for item in stub.sent),
            "админ не получил уведомление",
        )

        # 7. мои записи
        response = await client.get("/api/bookings", headers=headers)
        mine = (await response.json())["items"]
        check(len(mine) == 1 and mine[0]["id"] == booking_id, "запись не вернулась")

        # 8. отмена
        response = await client.post(
            f"/api/bookings/{booking_id}/cancel", headers=headers
        )
        check(response.status == 200, f"отмена: {response.status}")
        booking = await bookings.get(booking_id)
        check(booking["status"] == "cancelled", "статус не изменился")
        sketch = await sketches.get(sketch_id)
        check(sketch["status"] == "available", "эскиз не вернулся в продажу")

        # 9. загрузка референса и запись «своя идея»
        form = FormData()
        form.add_field("photo", PNG, filename="ref.png", content_type="image/png")
        response = await client.post("/api/upload", data=form, headers=headers)
        check(response.status == 200, f"загрузка: {response.status}")
        uploaded = await response.json()
        check((config.data_dir / "uploads" / uploaded["upload_id"]).is_file(), "файла нет")

        response = await client.get(uploaded["url"])
        check(response.status == 200, "картинка не отдаётся")
        await response.read()

        response = await client.get(uploaded["url"].split("?")[0])
        check(response.status == 403, "подпись картинки не проверяется")

        custom_payload = {
            "sketch_id": None,
            "artist_id": artist_id,
            "date": date,
            "time": slot,
            "name": "Иван Петров",
            "phone": "+7 900 111-22-33",
            "custom_text": "Минимализм, запястье",
            "upload_id": uploaded["upload_id"],
        }
        response = await client.post(
            "/api/bookings", json=custom_payload, headers=headers
        )
        check(response.status == 200, f"своя идея: {response.status}")
        custom_id = (await response.json())["id"]

        custom_row = await bookings.get(custom_id)
        check(
            str(custom_row["custom_photo_id"]).startswith("file:uploads/"),
            "файл не привязан к записи",
        )
        check(
            any(item[0] == "photo" for item in stub.sent),
            "референс не ушёл админу",
        )

        # 10. статика Mini App отдаётся
        response = await client.get("/")
        check(response.status == 200, "index.html не отдаётся")
        html = await response.text()
        check("TatuBot" in html, "index.html не тот")

        response = await client.get("/static/app.js")
        check(response.status == 200, "app.js не отдаётся")
        await response.read()

        response = await client.get("/static/styles.css")
        check(response.status == 200, "styles.css не отдаётся")
        await response.read()

        print("✅ API OK: авторизация, каталог, слоты, мастера, запись, отмена, загрузка")
    finally:
        await client.close()
        await db.close()


if __name__ == "__main__":
    asyncio.run(run())
