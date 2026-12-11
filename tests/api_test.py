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
    PortfolioRepository,
    SketchRepository,
    StyleRepository,
)
from bot.services.notifications import (  # noqa: E402
    notify_artist_cancelled,
    notify_artist_new_booking,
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


async def upload_photo(client: TestClient, headers: dict, kind: str | None = None):
    """Загружает маленький PNG и возвращает ответ сервера."""
    form = FormData()
    form.add_field("photo", PNG, filename="photo.png", content_type="image/png")
    url = f"/api/upload?kind={kind}" if kind else "/api/upload"
    response = await client.post(url, data=form, headers=headers)
    check(response.status == 200, f"загрузка ({kind}): {response.status}")
    return await response.json()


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

    admin_tg_id = int(config.admin_ids[0])
    admin_user = {"id": admin_tg_id, "first_name": "Админ", "username": "admin"}
    admin_headers = {
        "X-Telegram-Init-Data": make_init_data(admin_user, token)
    }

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
        check(data["is_admin"] is False, "обычный клиент стал админом")
        check(data["artists"][0]["styles"] == [], "у мастера не должно быть стилей")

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
        check(int(sketch["quantity"] or 0) == 0, "запись не списала остаток")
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

        # 8a. у клиента отменённая запись исчезает из списка
        response = await client.get("/api/bookings", headers=headers)
        mine_after_cancel = (await response.json())["items"]
        check(
            all(item["id"] != booking_id for item in mine_after_cancel),
            "отменённая запись осталась в списке клиента",
        )

        # 8b. эскиз снова доступен клиенту в каталоге
        response = await client.get("/api/sketches", headers=headers)
        catalog = {item["id"]: item for item in (await response.json())["items"]}
        check(
            catalog[sketch_id]["status"] == "available",
            "в каталоге эскиз всё ещё забронирован",
        )

        # 8c. админ по-прежнему видит, что клиент отказался
        response = await client.get(
            "/api/admin/bookings?status=cancelled", headers=admin_headers
        )
        check(
            any(item["id"] == booking_id for item in (await response.json())["items"]),
            "админ не видит отменённую клиентом запись",
        )

        # 9. загрузка референса и запись «своя идея»
        uploaded = await upload_photo(client, headers)
        check(
            (config.data_dir / "uploads" / uploaded["upload_id"]).is_file(),
            "файла нет",
        )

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

        # 10a. консультация: тот же слот, без эскиза, видна клиенту и админу
        # слот выше уже занят «своей идеей» — берём следующий свободный у мастера
        response = await client.get(
            f"/api/slots?date={date}&artist_id={artist_id}", headers=headers
        )
        consult_slots = (await response.json())["slots"]
        check(bool(consult_slots), "нет свободного слота для консультации")
        consult_slot = consult_slots[0]
        consult_payload = {
            "artist_id": artist_id,
            "date": date,
            "time": consult_slot,
            "name": "Иван Петров",
            "phone": "+7 900 111-22-33",
            "comment": "Обсудить идею тату",
        }
        response = await client.post(
            "/api/consultations", json=consult_payload, headers=headers
        )
        check(response.status == 200, f"консультация: {response.status}")
        consult_created = await response.json()
        consult_id = consult_created["id"]
        check(consult_created["kind"] == "consultation", "нет kind в ответе")
        check(consult_created["artist"] == "Аня", "мастер не попал в ответ")

        consult_row = await bookings.get(consult_id)
        check(consult_row is not None, "консультации нет в БД")
        check(consult_row["kind"] == "consultation", "kind не сохранился")
        check(consult_row["sketch_id"] is None, "у консультации есть эскиз")
        check(consult_row["status"] == "new", "статус консультации не new")

        # тот же слот у того же мастера второй раз не продаётся
        response = await client.post(
            "/api/consultations", json=consult_payload, headers=headers
        )
        check(response.status == 400, "консультация заняла чужой слот")

        # валидация: короткое имя и плохой телефон отклоняются
        bad_payload = dict(consult_payload, name="Я", time="11:00")
        response = await client.post(
            "/api/consultations", json=bad_payload, headers=headers
        )
        check(response.status == 400, "консультация с коротким именем прошла")

        bad_payload = dict(consult_payload, phone="123", time="11:00")
        response = await client.post(
            "/api/consultations", json=bad_payload, headers=headers
        )
        check(response.status == 400, "консультация с плохим телефоном прошла")

        # клиент видит консультацию в «Мои записи» с kind
        response = await client.get("/api/bookings", headers=headers)
        mine_consult = (await response.json())["items"]
        consult_item = next(
            (item for item in mine_consult if item["id"] == consult_id), None
        )
        check(consult_item is not None, "консультации нет в списке клиента")
        check(consult_item["kind"] == "consultation", "kind не пришёл клиенту")

        # админ видит консультацию в списке записей
        response = await client.get(
            "/api/admin/bookings?status=new", headers=admin_headers
        )
        admin_consult = (await response.json())["items"]
        consult_admin = next(
            (item for item in admin_consult if item["id"] == consult_id), None
        )
        check(consult_admin is not None, "админ не видит консультацию")
        check(consult_admin["kind"] == "consultation", "kind не пришёл админу")

        # 10. статика Mini App отдаётся
        response = await client.get("/")
        check(response.status == 200, "index.html не отдаётся")
        html = await response.text()
        check('<div id="app"' in html, "index.html не тот")

        response = await client.get("/static/app.js")
        check(response.status == 200, "app.js не отдаётся")
        await response.read()

        response = await client.get("/static/styles.css")
        check(response.status == 200, "styles.css не отдаётся")
        await response.read()

        # ---------- админский API ----------

        # 11. обычный клиент не получает доступ к админке (403)
        response = await client.get("/api/admin/overview", headers=headers)
        check(
            response.status == 403,
            f"не-админ должен получить 403, получил {response.status}",
        )
        forbidden = await response.json()
        check(forbidden.get("error") == "forbidden", "неверный текст ошибки 403")

        # 12. админ из ADMIN_IDS видит статистику (200)
        response = await client.get("/api/admin/overview", headers=admin_headers)
        check(response.status == 200, f"overview: {response.status}")
        stats = (await response.json())["stats"]
        for key in (
            "users",
            "sketches",
            "artists",
            "bookings_total",
            "by_status",
            "revenue_planned",
            "revenue_done",
        ):
            check(key in stats, f"в статистике нет {key}")
        check(stats["bookings_total"] == 3, "в статистике неверное число записей")
        check(stats["by_status"].get("cancelled") == 1, "нет статусов записей")

        # 13. bootstrap помечает админа
        response = await client.get("/api/bootstrap", headers=admin_headers)
        admin_data = await response.json()
        check(admin_data["is_admin"] is True, "is_admin не выставлен")

        # 14. стили: создание и список
        response = await client.post(
            "/api/admin/styles",
            json={"title": "Олдскул", "emoji": "🖤"},
            headers=admin_headers,
        )
        check(response.status == 200, f"создание стиля: {response.status}")
        style2 = (await response.json())["id"]

        response = await client.get("/api/admin/styles", headers=admin_headers)
        style_items = (await response.json())["items"]
        check(len(style_items) == 2, "список стилей неполный")
        check(
            any(item["id"] == style2 and item["title"] == "Олдскул" for item in style_items),
            "нового стиля нет в списке",
        )

        # 15. мастера: создание с привязкой к стилю
        response = await client.post(
            "/api/admin/artists",
            json={"name": "Борис", "comment": "олдскул", "style_ids": [style2]},
            headers=admin_headers,
        )
        check(response.status == 200, f"создание мастера: {response.status}")
        artist2 = (await response.json())["id"]

        response = await client.get("/api/admin/artists", headers=admin_headers)
        artist_items = (await response.json())["items"]
        check(len(artist_items) == 2, "список мастеров неполный")
        saved = next(item for item in artist_items if item["id"] == artist2)
        check(saved["portfolio_count"] == 0, "портфолио не пустое")
        check(
            [item["id"] for item in saved["styles"]] == [style2],
            "стили мастера не сохранились",
        )

        # 16. фильтр мастеров по стилю
        response = await client.get(
            f"/api/artists?style_id={style2}", headers=admin_headers
        )
        filtered = (await response.json())["artists"]
        check(
            len(filtered) == 1 and filtered[0]["id"] == artist2,
            "фильтр по стилю вернул не того мастера",
        )
        check(filtered[0]["styles"][0]["title"] == "Олдскул", "нет стилей в ответе")

        # мастер «Аня» пока без стиля — фильтр по первому стилю пуст
        response = await client.get(
            f"/api/artists?style_id={style_id}", headers=admin_headers
        )
        check(
            (await response.json())["artists"] == [],
            "мастер без стиля попал в фильтр",
        )
        response = await client.post(
            f"/api/admin/artists/{artist_id}/update",
            json={"style_ids": [style_id]},
            headers=admin_headers,
        )
        check(response.status == 200, "не удалось обновить стили мастера")
        response = await client.get(
            f"/api/artists?style_id={style_id}", headers=admin_headers
        )
        filtered = (await response.json())["artists"]
        check(
            len(filtered) == 1 and filtered[0]["id"] == artist_id,
            "после привязки стиля мастер не найден",
        )

        # 17. портфолио: загрузка фото и добавление работы
        portfolio_upload = await upload_photo(client, admin_headers, "portfolio")
        response = await client.post(
            f"/api/admin/artists/{artist2}/portfolio",
            json={"upload_id": portfolio_upload["upload_id"], "title": "Дракон"},
            headers=admin_headers,
        )
        check(response.status == 200, f"добавление работы: {response.status}")
        portfolio_id = (await response.json())["id"]

        response = await client.get(
            f"/api/portfolio?artist_id={artist2}", headers=headers
        )
        portfolio_items = (await response.json())["items"]
        check(
            len(portfolio_items) == 1 and portfolio_items[0]["id"] == portfolio_id,
            "работа не попала в портфолио",
        )
        check(portfolio_items[0]["title"] == "Дракон", "потерялся заголовок работы")

        response = await client.get(portfolio_items[0]["photo_url"])
        check(response.status == 200, "фото работы не отдаётся")
        await response.read()

        # 17a. подписи-заглушки нормализуются в пустую строку
        stub_ids = []
        for stub_title in ("Без имени", "Без названия"):
            response = await client.post(
                f"/api/admin/artists/{artist2}/portfolio",
                json={
                    "upload_id": portfolio_upload["upload_id"],
                    "title": stub_title,
                },
                headers=admin_headers,
            )
            check(
                response.status == 200,
                f"работа с подписью {stub_title!r}: {response.status}",
            )
            stub_ids.append((await response.json())["id"])

        # подпись необязательна: работу можно добавить вообще без неё
        response = await client.post(
            f"/api/admin/artists/{artist2}/portfolio",
            json={"upload_id": portfolio_upload["upload_id"]},
            headers=admin_headers,
        )
        check(response.status == 200, f"работа без подписи: {response.status}")
        stub_ids.append((await response.json())["id"])

        # старая работа с заглушкой в базе тоже отдаётся с пустой подписью
        legacy_id = await PortfolioRepository(db).add(
            artist2,
            f"file:uploads/{portfolio_upload['upload_id']}",
            "Без имени",
        )

        response = await client.get(
            f"/api/portfolio?artist_id={artist2}", headers=headers
        )
        titles = {
            item["id"]: item["title"]
            for item in (await response.json())["items"]
        }
        for item_id in stub_ids + [legacy_id]:
            check(
                titles.get(item_id) == "",
                f"подпись-заглушка не нормализовалась: {titles.get(item_id)!r}",
            )
        check(titles.get(portfolio_id) == "Дракон", "обычная подпись пострадала")

        for item_id in stub_ids + [legacy_id]:
            response = await client.delete(
                f"/api/admin/portfolio/{item_id}", headers=admin_headers
            )
            check(response.status == 200, "не удалось убрать тестовую работу")

        # 18. удаление работы
        response = await client.delete(
            f"/api/admin/portfolio/{portfolio_id}", headers=admin_headers
        )
        check(response.status == 200, f"удаление работы: {response.status}")
        response = await client.get(
            f"/api/portfolio?artist_id={artist2}", headers=headers
        )
        check((await response.json())["items"] == [], "работа не удалилась")

        # 19. валидация: «abc» и «12abc» — не цена
        for bad_price in ("abc", "12abc"):
            response = await client.post(
                "/api/admin/sketches",
                json={"style_id": style2, "title": "Птица 2", "price": bad_price},
                headers=admin_headers,
            )
            check(
                response.status == 400,
                f"цена {bad_price!r}: ожидали 400, получили {response.status}",
            )
            error = await response.json()
            check("Цена" in error.get("error", ""), "непонятный текст ошибки цены")

        response = await client.post(
            "/api/admin/sketches",
            json={"style_id": style2, "title": "a", "price": 100},
            headers=admin_headers,
        )
        check(response.status == 400, "короткое название сохранилось")

        response = await client.post(
            "/api/admin/sketches",
            json={"style_id": style2, "title": "Птица 2", "price": 100, "size": "x" * 31},
            headers=admin_headers,
        )
        check(response.status == 400, "слишком длинный размер сохранился")

        # 20. создание эскиза админом (с уже загруженным фото)
        response = await client.post(
            "/api/admin/sketches",
            json={
                "style_id": style2,
                "title": "Дракон",
                "description": "на спину",
                "size": "15 см",
                "price": 5000,
                "upload_id": portfolio_upload["upload_id"],
            },
            headers=admin_headers,
        )
        check(response.status == 200, f"создание эскиза: {response.status}")
        sketch2 = (await response.json())["id"]

        saved = await sketches.get(sketch2)
        check(saved is not None and saved["price"] == 5000, "эскиз не сохранён")
        check(
            str(saved["photo_id"]).startswith("file:uploads/"),
            "фото эскиза не привязано",
        )

        response = await client.get(
            f"/api/admin/sketches?style_id={style2}", headers=admin_headers
        )
        admin_sketches = (await response.json())["items"]
        check(
            len(admin_sketches) == 1 and admin_sketches[0]["id"] == sketch2,
            "админский список эскизов неверен",
        )
        check(admin_sketches[0]["photo_url"], "нет ссылки на фото эскиза")
        check(
            admin_sketches[0]["quantity"] == 1,
            "у нового эскиза должен быть остаток 1 шт.",
        )

        response = await client.get(admin_sketches[0]["photo_url"])
        check(response.status == 200, "фото эскиза не отдаётся")
        await response.read()

        response = await client.get("/api/sketches", headers=headers)
        catalog = (await response.json())["items"]
        check(
            any(item["id"] == sketch2 for item in catalog),
            "новый эскиз не попал в каталог",
        )

        # 21. правка эскиза и скрытие
        response = await client.post(
            f"/api/admin/sketches/{sketch2}/update",
            json={"price": 7000, "title": "Дракон 2"},
            headers=admin_headers,
        )
        check(response.status == 200, f"правка эскиза: {response.status}")
        saved = await sketches.get(sketch2)
        check(saved["price"] == 7000 and saved["title"] == "Дракон 2", "правка не прошла")

        response = await client.post(
            f"/api/admin/sketches/{sketch2}/toggle", headers=admin_headers
        )
        toggled = await response.json()
        check(toggled["is_active"] is False, "эскиз не скрылся")
        response = await client.get("/api/sketches", headers=headers)
        catalog = (await response.json())["items"]
        check(
            all(item["id"] != sketch2 for item in catalog),
            "скрытый эскиз виден клиентам",
        )
        await client.post(
            f"/api/admin/sketches/{sketch2}/toggle", headers=admin_headers
        )

        # 22. записи в админке
        response = await client.get(
            "/api/admin/bookings?status=all&limit=50", headers=admin_headers
        )
        check(response.status == 200, f"admin bookings: {response.status}")
        admin_rows = (await response.json())["items"]
        check(len(admin_rows) == 3, "админ видит не все записи")
        row = next(item for item in admin_rows if item["id"] == custom_id)
        check(row["customer"] == "Иван Петров", "имя клиента потерялось")
        check(row["phone"], "телефон клиента потерялся")
        check(row["status_label"], "нет подписи статуса")
        check(row["is_custom"] is True, "своя идея не помечена")

        response = await client.get(
            "/api/admin/bookings?status=new", headers=admin_headers
        )
        check(len((await response.json())["items"]) == 2, "фильтр статуса не работает")

        # 23. смена статуса и удаление записи
        response = await client.post(
            f"/api/admin/bookings/{custom_id}/status",
            json={"status": "confirmed"},
            headers=admin_headers,
        )
        check(response.status == 200, f"смена статуса: {response.status}")
        check(
            (await bookings.get(custom_id))["status"] == "confirmed",
            "статус записи не изменился",
        )

        response = await client.delete(
            f"/api/admin/bookings/{booking_id}", headers=admin_headers
        )
        check(response.status == 200, f"удаление записи: {response.status}")
        check(await bookings.get(booking_id) is None, "запись не удалилась")

        response = await client.delete(
            "/api/admin/bookings?status=cancelled", headers=admin_headers
        )
        check((await response.json())["removed"] == 0, "удалять было нечего")

        response = await client.delete(
            "/api/admin/bookings?status=all", headers=admin_headers
        )
        check((await response.json())["removed"] == 2, "очистка не удалила запись")

        response = await client.get("/api/admin/overview", headers=admin_headers)
        stats = (await response.json())["stats"]
        check(stats["bookings_total"] == 0, "записи остались после очистки")

        # 24. график: закрытый день и заблокированный час
        response = await client.get("/api/admin/schedule", headers=admin_headers)
        schedule = await response.json()
        check(bool(schedule["days"]), "в графике нет дней")
        check(bool(schedule["slots"]), "в графике нет часов")

        day = schedule["days"][1]["date"]
        response = await client.post(
            "/api/admin/schedule/day",
            json={"date": day, "closed": True},
            headers=admin_headers,
        )
        check(response.status == 200, "не удалось закрыть день")
        response = await client.get("/api/admin/schedule", headers=admin_headers)
        schedule = await response.json()
        closed_day = next(item for item in schedule["days"] if item["date"] == day)
        check(closed_day["closed"] is True, "день не закрылся")

        response = await client.post(
            "/api/admin/schedule/slot",
            json={"date": day, "time": schedule["slots"][0], "blocked": True},
            headers=admin_headers,
        )
        check(response.status == 200, "не удалось заблокировать час")
        response = await client.get("/api/admin/schedule", headers=admin_headers)
        schedule = await response.json()
        blocked_day = next(item for item in schedule["days"] if item["date"] == day)
        check(blocked_day["blocked_count"] == 1, "час не заблокировался")

        response = await client.post(
            "/api/admin/schedule/day",
            json={"date": day, "closed": False},
            headers=admin_headers,
        )
        check(response.status == 200, "не удалось открыть день")

        # 25. доступность и слоты для конкретного мастера
        response = await client.get(
            f"/api/days?artist_id={artist_id}", headers=headers
        )
        check(response.status == 200, f"дни мастера: {response.status}")
        artist_days = (await response.json())["days"]
        check(bool(artist_days), "нет дней для мастера")

        response = await client.get(
            f"/api/slots?date={date}&artist_id={artist_id}", headers=headers
        )
        check(response.status == 200, f"слоты мастера: {response.status}")
        check("slots" in await response.json(), "нет поля slots")

        # 26. выходной мастера: админский API и публичные эндпоинты
        response = await client.get(
            f"/api/admin/artists/{artist_id}/days", headers=admin_headers
        )
        check(response.status == 200, f"дни мастера: {response.status}")
        artist_off_days = (await response.json())["days"]
        check(bool(artist_off_days), "нет дней для выходных мастера")
        check(
            all({"date", "label", "off"} <= set(item) for item in artist_off_days),
            "неверный формат дней выходных",
        )

        off_date = date
        off_today = next(
            item for item in artist_off_days if item["date"] == off_date
        )
        check(off_today["off"] is False, "день по умолчанию помечен выходным")

        response = await client.get(
            f"/api/slots?date={off_date}&artist_id={artist_id}", headers=headers
        )
        off_slots = (await response.json())["slots"]
        check(bool(off_slots), "до выходного у мастера нет слотов")

        # обычный клиент выходные не настраивает
        response = await client.get(
            f"/api/admin/artists/{artist_id}/days", headers=headers
        )
        check(
            response.status == 403,
            f"выходные мастера: ожидали 403, получили {response.status}",
        )
        response = await client.post(
            f"/api/admin/artists/{artist_id}/days",
            json={"date": off_date, "off": True},
            headers=headers,
        )
        check(
            response.status == 403,
            f"смена выходного клиентом: ожидали 403, получили {response.status}",
        )

        # дата проверяется
        response = await client.post(
            f"/api/admin/artists/{artist_id}/days",
            json={"date": "2026-13-40", "off": True},
            headers=admin_headers,
        )
        check(response.status == 400, "некорректная дата выходного принята")

        response = await client.post(
            f"/api/admin/artists/{artist_id}/days",
            json={"date": off_date, "off": True},
            headers=admin_headers,
        )
        check(response.status == 200, f"включение выходного: {response.status}")
        check((await response.json())["ok"] is True, "нет ok в ответе")

        response = await client.get(
            f"/api/slots?date={off_date}&artist_id={artist_id}", headers=headers
        )
        check(
            (await response.json())["slots"] == [],
            "в выходной у мастера остались слоты",
        )

        response = await client.get(
            f"/api/days?artist_id={artist_id}", headers=headers
        )
        marked_day = next(
            item
            for item in (await response.json())["days"]
            if item["date"] == off_date
        )
        check(marked_day["available"] is False, "выходной не помечен в днях")

        response = await client.get(
            f"/api/artists?date={off_date}&time={off_slots[0]}", headers=headers
        )
        free_artists = (await response.json())["artists"]
        check(
            all(item["id"] != artist_id for item in free_artists),
            "мастер на выходном предложен клиенту",
        )

        off_payload = {
            "sketch_id": sketch_id,
            "artist_id": artist_id,
            "date": off_date,
            "time": off_slots[0],
            "name": "Иван Петров",
            "phone": "+7 900 111-22-33",
            "comment": "в выходной",
        }
        response = await client.post(
            "/api/bookings", json=off_payload, headers=headers
        )
        check(
            response.status == 400,
            f"запись на выходной: ожидали 400, получили {response.status}",
        )
        error = await response.json()
        check(
            "не работает" in error.get("error", ""),
            "непонятный текст ошибки выходного",
        )

        # 27. снятие выходного возвращает слоты
        response = await client.post(
            f"/api/admin/artists/{artist_id}/days",
            json={"date": off_date, "off": False},
            headers=admin_headers,
        )
        check(response.status == 200, f"снятие выходного: {response.status}")

        response = await client.get(
            f"/api/slots?date={off_date}&artist_id={artist_id}", headers=headers
        )
        check(
            (await response.json())["slots"] == off_slots,
            "снятие выходного не вернуло слоты",
        )

        response = await client.get(
            f"/api/days?artist_id={artist_id}", headers=headers
        )
        marked_day = next(
            item
            for item in (await response.json())["days"]
            if item["date"] == off_date
        )
        check(marked_day["available"] is True, "день не открылся после снятия")

        # 28. скрытие мастера убирает его из фильтра по стилю
        response = await client.post(
            f"/api/admin/artists/{artist2}/toggle", headers=admin_headers
        )
        check((await response.json())["is_active"] is False, "мастер не скрылся")
        response = await client.get(
            f"/api/artists?style_id={style2}", headers=headers
        )
        check(
            (await response.json())["artists"] == [],
            "скрытый мастер попал в фильтр",
        )
        await client.post(
            f"/api/admin/artists/{artist2}/toggle", headers=admin_headers
        )

        # 29. удаление мастера и стиля
        response = await client.delete(
            f"/api/admin/artists/{artist2}", headers=admin_headers
        )
        check(response.status == 200, f"удаление мастера: {response.status}")
        response = await client.delete(
            f"/api/admin/styles/{style2}", headers=admin_headers
        )
        check(response.status == 200, f"удаление стиля: {response.status}")
        check(await sketches.get(sketch2) is None, "эскиз удалённого стиля остался")

        # ---------- склад эскизов (quantity) ----------

        # 29a. после отмены на шаге 8 эскиз вернулся на склад с остатком 1
        saved = await sketches.get(sketch_id)
        check(
            int(saved["quantity"] or 0) == 1,
            "после отмены у эскиза должен быть остаток 1",
        )

        # 29b. создание эскиза с quantity=2
        response = await client.post(
            "/api/admin/sketches",
            json={
                "style_id": style_id,
                "title": "Склад",
                "description": "проверка количества",
                "price": 3000,
                "quantity": 2,
            },
            headers=admin_headers,
        )
        check(response.status == 200, f"создание эскиза с quantity: {response.status}")
        stock_id = (await response.json())["id"]

        response = await client.get(
            f"/api/admin/sketches?style_id={style_id}", headers=admin_headers
        )
        stock_row = next(
            item
            for item in (await response.json())["items"]
            if item["id"] == stock_id
        )
        check(stock_row["quantity"] == 2, "quantity не пришёл в админский список")

        response = await client.get("/api/sketches", headers=headers)
        stock_catalog = {
            item["id"]: item for item in (await response.json())["items"]
        }
        check(stock_catalog[stock_id]["quantity"] == 2, "quantity не пришёл в каталог")

        response = await client.get(
            f"/api/slots?date={date}&artist_id={artist_id}", headers=headers
        )
        stock_slots = (await response.json())["slots"]
        check(len(stock_slots) >= 3, "для теста склада мало свободных слотов")

        async def book_stock(slot: str):
            return await client.post(
                "/api/bookings",
                json={
                    "sketch_id": stock_id,
                    "artist_id": artist_id,
                    "date": date,
                    "time": slot,
                    "name": "Склад Тест",
                    "phone": "+7 900 555-66-77",
                    "comment": "склад",
                },
                headers=headers,
            )

        # 29c. две записи списывают склад до нуля
        stock_bookings = []
        for stock_slot in stock_slots[:2]:
            response = await book_stock(stock_slot)
            check(response.status == 200, f"запись со склада: {response.status}")
            stock_bookings.append((await response.json())["id"])

        saved = await sketches.get(stock_id)
        check(int(saved["quantity"] or 0) == 0, "две записи не списали склад")
        check(saved["status"] == "booked", "эскиз не закрылся после списания")

        response = await client.get("/api/sketches", headers=headers)
        stock_catalog = {
            item["id"]: item for item in (await response.json())["items"]
        }
        check(
            stock_catalog[stock_id]["quantity"] == 0
            and stock_catalog[stock_id]["status"] == "booked",
            "каталог не показал нулевой остаток",
        )

        # 29d. третья запись — «эскиз закончился»
        response = await book_stock(stock_slots[2])
        check(
            response.status == 400,
            f"третья запись: ожидали 400, получили {response.status}",
        )
        error = await response.json()
        check(
            "закончился" in error.get("error", ""),
            f"непонятный текст ошибки склада: {error}",
        )

        # 29e. отмена возвращает единицу — эскиз снова доступен
        response = await client.post(
            f"/api/bookings/{stock_bookings[0]}/cancel", headers=headers
        )
        check(response.status == 200, f"отмена записи со склада: {response.status}")
        saved = await sketches.get(stock_id)
        check(int(saved["quantity"] or 0) == 1, "отмена не вернула единицу")
        check(
            saved["status"] == "available",
            "эскиз не вернулся в продажу после отмены",
        )

        # 29f. админская корректировка: 0 закрывает эскиз
        response = await client.post(
            f"/api/admin/sketches/{stock_id}/update",
            json={"quantity": 0},
            headers=admin_headers,
        )
        check(response.status == 200, f"обнуление склада: {response.status}")
        saved = await sketches.get(stock_id)
        check(
            int(saved["quantity"] or 0) == 0 and saved["status"] == "booked",
            "обнуление склада не закрыло эскиз",
        )
        response = await book_stock(stock_slots[2])
        check(response.status == 400, "запись с нулевым остатком прошла")

        # 29g. завоз 5 шт. разблокирует эскиз
        response = await client.post(
            f"/api/admin/sketches/{stock_id}/update",
            json={"quantity": 5},
            headers=admin_headers,
        )
        check(response.status == 200, f"завоз 5 шт.: {response.status}")
        saved = await sketches.get(stock_id)
        check(
            int(saved["quantity"] or 0) == 5 and saved["status"] == "available",
            "завоз 5 шт. не открыл эскиз",
        )
        response = await book_stock(stock_slots[2])
        check(response.status == 200, f"запись после завоза: {response.status}")
        stock_bookings.append((await response.json())["id"])
        saved = await sketches.get(stock_id)
        check(
            int(saved["quantity"] or 0) == 4,
            "запись не списала единицу после завоза",
        )

        # 29h. валидация количества: 0…999
        for bad_quantity in (-1, 1000, "abc"):
            response = await client.post(
                f"/api/admin/sketches/{stock_id}/update",
                json={"quantity": bad_quantity},
                headers=admin_headers,
            )
            check(
                response.status == 400,
                f"количество {bad_quantity!r}: ожидали 400, "
                f"получили {response.status}",
            )
            error = await response.json()
            check(
                "Количество" in error.get("error", ""),
                "непонятный текст ошибки количества",
            )

        response = await client.post(
            "/api/admin/sketches",
            json={
                "style_id": style_id,
                "title": "Склад 2",
                "price": 100,
                "quantity": 1000,
            },
            headers=admin_headers,
        )
        check(response.status == 400, "quantity=1000 при создании принят")

        # 29i. убираем тестовые записи и эскиз
        for stock_booking in stock_bookings:
            response = await client.delete(
                f"/api/admin/bookings/{stock_booking}", headers=admin_headers
            )
            check(response.status == 200, "не удалось убрать запись склада")
        response = await client.delete(
            f"/api/admin/sketches/{stock_id}", headers=admin_headers
        )
        check(response.status == 200, f"удаление эскиза склада: {response.status}")

        # 29j. «набит» больше не блокирует эскиз: наличие только по quantity
        response = await client.post(
            "/api/admin/sketches",
            json={
                "style_id": style_id,
                "title": "Бывший набит",
                "price": 1500,
                "quantity": 0,
            },
            headers=admin_headers,
        )
        check(response.status == 200, f"создание эскиза с нулём: {response.status}")
        legacy_id = (await response.json())["id"]

        # Имитируем старую базу: у эскиза остался статус «набит»
        await db.execute(
            "UPDATE sketches SET status = 'done' WHERE id = ?", (legacy_id,)
        )
        check(
            (await sketches.get(legacy_id))["status"] == "done",
            "не удалось сымитировать старый статус done",
        )

        # API статус вычисляет: «done» наружу не отдаётся никогда
        response = await client.get("/api/sketches", headers=headers)
        legacy_catalog = {
            item["id"]: item for item in (await response.json())["items"]
        }
        check(
            legacy_catalog[legacy_id]["status"] == "booked",
            "каталог отдал «done» вместо вычисленного статуса",
        )
        response = await client.get(
            f"/api/admin/sketches?style_id={style_id}", headers=admin_headers
        )
        legacy_admin_row = next(
            item
            for item in (await response.json())["items"]
            if item["id"] == legacy_id
        )
        check(
            legacy_admin_row["status"] == "booked",
            "админский API отдал «done» вместо вычисленного статуса",
        )

        response = await client.get(
            f"/api/slots?date={date}&artist_id={artist_id}", headers=headers
        )
        legacy_slots = (await response.json())["slots"]
        check(bool(legacy_slots), "нет свободных слотов для проверки бывшего done")

        def legacy_payload(slot: str) -> dict:
            return {
                "sketch_id": legacy_id,
                "artist_id": artist_id,
                "date": date,
                "time": slot,
                "name": "Бывший Набит",
                "phone": "+7 900 777-88-99",
                "comment": "бывший done",
            }

        response = await client.post(
            "/api/bookings", json=legacy_payload(legacy_slots[0]), headers=headers
        )
        check(response.status == 400, "запись на закончившийся эскиз прошла")

        # Админ добавляет 2 шт.: старый «набит» больше не мешает
        response = await client.post(
            f"/api/admin/sketches/{legacy_id}/update",
            json={"quantity": 2},
            headers=admin_headers,
        )
        check(response.status == 200, f"завоз бывшему done: {response.status}")
        saved = await sketches.get(legacy_id)
        check(
            int(saved["quantity"] or 0) == 2 and saved["status"] == "available",
            "завоз не открыл эскиз со старым статусом done",
        )

        # Запись проходит и списывает одну штуку
        response = await client.post(
            "/api/bookings", json=legacy_payload(legacy_slots[0]), headers=headers
        )
        check(response.status == 200, f"запись после завоза: {response.status}")
        legacy_booking = (await response.json())["id"]
        saved = await sketches.get(legacy_id)
        check(int(saved["quantity"] or 0) == 1, "запись не списала единицу")

        # Завершение записи не ставит «набит» и не трогает остаток
        response = await client.post(
            f"/api/admin/bookings/{legacy_booking}/status",
            json={"status": "done"},
            headers=admin_headers,
        )
        check(response.status == 200, f"завершение записи: {response.status}")
        saved = await sketches.get(legacy_id)
        check(
            int(saved["quantity"] or 0) == 1,
            "завершение записи изменило остаток эскиза",
        )
        check(
            saved["status"] == "available",
            "завершение записи пометило эскиз «набитым»",
        )

        # Остаток есть — эскиз по-прежнему продаётся
        response = await client.get(
            f"/api/slots?date={date}&artist_id={artist_id}", headers=headers
        )
        next_slots = (await response.json())["slots"]
        check(bool(next_slots), "после завершения записи не осталось слотов")
        response = await client.post(
            "/api/bookings", json=legacy_payload(next_slots[0]), headers=headers
        )
        check(
            response.status == 200,
            f"после done эскиз перестал продаваться: {response.status}",
        )
        legacy_second = (await response.json())["id"]

        # убираем за собой
        for legacy_booking_id in (legacy_booking, legacy_second):
            response = await client.delete(
                f"/api/admin/bookings/{legacy_booking_id}", headers=admin_headers
            )
            check(
                response.status == 200,
                "не удалось убрать запись бывшего набитого эскиза",
            )
        response = await client.delete(
            f"/api/admin/sketches/{legacy_id}", headers=admin_headers
        )
        check(response.status == 200, "не удалось убрать бывший набитый эскиз")

        # ---------- кабинет мастера ----------

        # 30. админ создаёт мастера с Telegram ID; id и tg_id видны в списке
        artist_tg = 555001
        response = await client.post(
            "/api/admin/artists",
            json={
                "name": "Кабинет",
                "comment": "кабинет мастера",
                "tg_id": artist_tg,
            },
            headers=admin_headers,
        )
        check(response.status == 200, f"мастер с tg_id: {response.status}")
        cabinet_artist = (await response.json())["id"]

        response = await client.get("/api/admin/artists", headers=admin_headers)
        cabinet_item = next(
            item
            for item in (await response.json())["items"]
            if item["id"] == cabinet_artist
        )
        check(
            cabinet_item["tg_id"] == artist_tg,
            f"tg_id не вернулся в списке: {cabinet_item['tg_id']!r}",
        )
        check(cabinet_item["name"] == "Кабинет", "имя мастера потерялось")

        # занятый tg_id — понятная ошибка 400
        response = await client.post(
            "/api/admin/artists",
            json={"name": "Дубль", "tg_id": artist_tg},
            headers=admin_headers,
        )
        check(
            response.status == 400,
            f"занятый tg_id: ожидали 400, получили {response.status}",
        )
        error = await response.json()
        check(
            "Telegram" in error.get("error", ""),
            f"непонятный текст ошибки занятого tg_id: {error}",
        )

        # неверный формат tg_id
        for bad_tg in ("1123", "abc", 1234567890123456):
            response = await client.post(
                "/api/admin/artists",
                json={"name": "Плохой TG", "tg_id": bad_tg},
                headers=admin_headers,
            )
            check(
                response.status == 400,
                f"tg_id {bad_tg!r}: ожидали 400, получили {response.status}",
            )

        # мастер без Telegram ID тоже допустим
        response = await client.post(
            "/api/admin/artists",
            json={"name": "Без телеграма"},
            headers=admin_headers,
        )
        check(response.status == 200, f"мастер без tg_id: {response.status}")
        second_artist = (await response.json())["id"]
        response = await client.get("/api/admin/artists", headers=admin_headers)
        second_item = next(
            item
            for item in (await response.json())["items"]
            if item["id"] == second_artist
        )
        check(second_item["tg_id"] is None, "tg_id без привязки должен быть null")

        # update: занятый tg_id другого мастера — 400, свой же — можно, null — снимает
        response = await client.post(
            f"/api/admin/artists/{second_artist}/update",
            json={"tg_id": artist_tg},
            headers=admin_headers,
        )
        check(
            response.status == 400,
            f"update занятым tg_id: ожидали 400, получили {response.status}",
        )
        response = await client.post(
            f"/api/admin/artists/{cabinet_artist}/update",
            json={"tg_id": artist_tg},
            headers=admin_headers,
        )
        check(response.status == 200, "свой же tg_id не даёт сохранить мастеру")
        response = await client.post(
            f"/api/admin/artists/{second_artist}/update",
            json={"tg_id": artist_tg - 1},
            headers=admin_headers,
        )
        check(response.status == 200, f"update tg_id: {response.status}")
        response = await client.post(
            f"/api/admin/artists/{second_artist}/update",
            json={"tg_id": None},
            headers=admin_headers,
        )
        check(response.status == 200, "снятие tg_id не прошло")
        response = await client.get("/api/admin/artists", headers=admin_headers)
        cleared = next(
            item
            for item in (await response.json())["items"]
            if item["id"] == second_artist
        )
        check(cleared["tg_id"] is None, "tg_id не снялся")

        # второй мастер с Telegram ID: нужен для проверки «только своё»
        other_tg = artist_tg + 10
        response = await client.post(
            f"/api/admin/artists/{second_artist}/update",
            json={"tg_id": other_tg},
            headers=admin_headers,
        )
        check(response.status == 200, "не удалось привязать второго мастера")
        other_artist_headers = {
            "X-Telegram-Init-Data": make_init_data(
                {"id": other_tg, "first_name": "Второй"}, token
            )
        }

        artist_headers = {
            "X-Telegram-Init-Data": make_init_data(
                {"id": artist_tg, "first_name": "Мастер", "username": "master"},
                token,
            )
        }

        # 31. bootstrap: мастер распознан, обычный клиент — нет
        response = await client.get("/api/bootstrap", headers=artist_headers)
        check(response.status == 200, f"bootstrap мастера: {response.status}")
        artist_bootstrap = await response.json()
        check(artist_bootstrap["is_artist"] is True, "мастер не распознан в bootstrap")
        artist_card = artist_bootstrap["artist"]
        check(
            artist_card is not None and artist_card["id"] == cabinet_artist,
            f"неверная карточка мастера: {artist_card}",
        )
        check(
            {"id", "name", "comment", "photo_url", "styles"} <= set(artist_card),
            "в карточке мастера не все поля",
        )
        check(artist_card["name"] == "Кабинет", "имя в карточке мастера неверное")

        response = await client.get("/api/bootstrap", headers=headers)
        client_bootstrap = await response.json()
        check(
            client_bootstrap["is_artist"] is False,
            "обычный клиент стал мастером",
        )
        check(
            client_bootstrap["artist"] is None,
            "у обычного клиента появилась карточка мастера",
        )

        response = await client.get("/api/bootstrap", headers=other_artist_headers)
        check(
            (await response.json())["is_artist"] is True,
            "второй мастер не распознан",
        )

        # 32. чужому пользователю кабинет недоступен (403)
        for path in (
            "/api/artist/overview",
            "/api/artist/bookings",
            "/api/artist/profile",
            "/api/artist/portfolio",
            "/api/artist/days",
        ):
            response = await client.get(path, headers=headers)
            check(
                response.status == 403,
                f"{path}: ожидали 403, получили {response.status}",
            )
            body = await response.json()
            check(body.get("error") == "forbidden", f"{path}: неверный текст 403")

        for path, payload in (
            ("/api/artist/bookings/1/status", {"status": "confirmed"}),
            ("/api/artist/profile", {"name": "Хакер"}),
            ("/api/artist/portfolio", {"upload_id": "0" * 32 + ".png"}),
            ("/api/artist/days", {"date": date, "off": True}),
        ):
            response = await client.post(path, json=payload, headers=headers)
            check(
                response.status == 403,
                f"POST {path}: ожидали 403, получили {response.status}",
            )
        response = await client.delete(
            "/api/artist/portfolio/1", headers=headers
        )
        check(response.status == 403, "удаление работы чужим пользователем")

        # 33. записи к мастеру и уведомление о новом заказе
        response = await client.get(
            f"/api/slots?date={date}&artist_id={cabinet_artist}", headers=headers
        )
        cabinet_slots = (await response.json())["slots"]
        check(len(cabinet_slots) >= 3, "для кабинета мало свободных слотов")

        cabinet_bookings = []
        for index in range(3):
            payload = {
                "sketch_id": None,
                "artist_id": cabinet_artist,
                "date": date,
                "time": cabinet_slots[index],
                "name": "Клиент Кабинета",
                "phone": "+7 900 000-00-00",
                "custom_text": "Своя идея для кабинета мастера",
            }
            response = await client.post(
                "/api/bookings", json=payload, headers=headers
            )
            check(response.status == 200, f"запись к мастеру: {response.status}")
            cabinet_bookings.append((await response.json())["id"])
        first_booking, second_booking, third_booking = cabinet_bookings

        artist_messages = [
            text
            for kind, chat_id, text in stub.sent
            if kind == "message" and chat_id == artist_tg
        ]
        check(
            any("Новый заказ" in text for text in artist_messages),
            "мастер не получил уведомление о новом заказе",
        )
        check(
            any("Клиент Кабинета" in text for text in artist_messages),
            "в уведомлении нет данных клиента",
        )

        # 34. список и статистика мастера
        response = await client.get(
            "/api/artist/bookings?status=all&limit=50", headers=artist_headers
        )
        check(response.status == 200, f"записи мастера: {response.status}")
        cabinet_rows = (await response.json())["items"]
        cabinet_ids = {row["id"] for row in cabinet_rows}
        check(
            set(cabinet_bookings) <= cabinet_ids,
            "мастер не видит свои записи",
        )
        first_row = next(
            row for row in cabinet_rows if row["id"] == first_booking
        )
        check(first_row["customer"] == "Клиент Кабинета", "потерялось имя клиента")
        check(first_row["phone"] == "+7 900 000-00-00", "потерялся телефон")
        check(first_row["status"] == "new", "неверный статус записи")
        check(first_row["status_label"], "нет подписи статуса")
        check(first_row["label"], "нет подписи даты")
        check(first_row["is_custom"] is True, "своя идея не помечена")
        check(
            {"id", "date", "label", "time", "customer", "phone", "sketch",
             "is_custom", "status", "status_label"} <= set(first_row),
            "в записи мастера не все поля",
        )

        response = await client.get(
            "/api/artist/bookings?status=new", headers=artist_headers
        )
        new_ids = {row["id"] for row in (await response.json())["items"]}
        check(set(cabinet_bookings) <= new_ids, "фильтр статуса не работает")

        response = await client.get(
            "/api/artist/bookings?status=bad", headers=artist_headers
        )
        check(response.status == 400, "некорректный фильтр статуса принят")

        response = await client.get("/api/artist/overview", headers=artist_headers)
        check(response.status == 200, f"статистика мастера: {response.status}")
        overview = await response.json()
        check(overview["artist"]["id"] == cabinet_artist, "неверный мастер в статистике")
        stats = overview["stats"]
        for key in ("bookings_total", "by_status", "revenue_done", "upcoming"):
            check(key in stats, f"в статистике нет {key}")
        check(stats["bookings_total"] >= 3, "неверное число записей мастера")
        check(stats["by_status"].get("new", 0) >= 3, "нет разбивки по статусам")
        check(stats["upcoming"] >= 3, "неверное число ближайших записей")

        # 35. статусы: только свои записи и только допустимые переходы
        response = await client.post(
            f"/api/artist/bookings/{first_booking}/status",
            json={"status": "done"},
            headers=artist_headers,
        )
        check(response.status == 400, f"new→done: ожидали 400, получили {response.status}")
        response = await client.post(
            f"/api/artist/bookings/{first_booking}/status",
            json={"status": "cancelled"},
            headers=artist_headers,
        )
        check(
            response.status == 400,
            f"недопустимый статус в кабинете: {response.status}",
        )

        # чужой мастер не может менять статус
        response = await client.post(
            f"/api/artist/bookings/{second_booking}/status",
            json={"status": "confirmed"},
            headers=other_artist_headers,
        )
        check(response.status == 400, "чужой мастер изменил статус записи")

        response = await client.post(
            f"/api/artist/bookings/{first_booking}/status",
            json={"status": "confirmed"},
            headers=artist_headers,
        )
        check(response.status == 200, f"new→confirmed: {response.status}")
        check(
            (await bookings.get(first_booking))["status"] == "confirmed",
            "статус не сохранился",
        )
        response = await client.post(
            f"/api/artist/bookings/{first_booking}/status",
            json={"status": "done"},
            headers=artist_headers,
        )
        check(response.status == 200, f"confirmed→done: {response.status}")
        check(
            (await bookings.get(first_booking))["status"] == "done",
            "статус done не сохранился",
        )
        response = await client.post(
            f"/api/artist/bookings/{first_booking}/status",
            json={"status": "declined"},
            headers=artist_headers,
        )
        check(response.status == 400, "done→declined должен быть отклонён")

        response = await client.post(
            f"/api/artist/bookings/{second_booking}/status",
            json={"status": "declined"},
            headers=artist_headers,
        )
        check(response.status == 200, f"new→declined: {response.status}")
        check(
            (await bookings.get(second_booking))["status"] == "declined",
            "отклонение не сохранилось",
        )

        # 36. профиль: имя, комментарий, фото, стили
        profile_upload = await upload_photo(client, artist_headers, "artist")
        response = await client.get("/api/artist/profile", headers=artist_headers)
        check(response.status == 200, f"профиль мастера: {response.status}")
        profile = await response.json()
        check(profile["artist"]["id"] == cabinet_artist, "чужой профиль в ответе")
        check(
            profile["artist"]["tg_id"] == artist_tg,
            "в профиле неверный tg_id",
        )
        check(profile["artist"]["styles"] == [], "у нового мастера есть стили")
        check(
            any(style["id"] == style_id for style in profile["styles"]),
            "в профиле нет справочника стилей",
        )

        response = await client.post(
            "/api/artist/profile",
            json={
                "name": "Кабинет 2",
                "comment": "новый комментарий",
                "upload_id": profile_upload["upload_id"],
                "style_ids": [style_id],
            },
            headers=artist_headers,
        )
        check(response.status == 200, f"сохранение профиля: {response.status}")
        response = await client.get("/api/artist/profile", headers=artist_headers)
        saved_profile = (await response.json())["artist"]
        check(saved_profile["name"] == "Кабинет 2", "имя профиля не сохранилось")
        check(
            saved_profile["comment"] == "новый комментарий",
            "комментарий профиля не сохранился",
        )
        check(saved_profile["photo_url"], "фото профиля не сохранилось")
        check(
            [style["id"] for style in saved_profile["styles"]] == [style_id],
            "стили профиля не сохранились",
        )
        response = await client.get(saved_profile["photo_url"])
        check(response.status == 200, "фото профиля не отдаётся")
        await response.read()

        # 37. портфолио мастера: add/list/delete, чужая работа не удаляется
        work_upload = await upload_photo(client, artist_headers, "portfolio")
        response = await client.post(
            "/api/artist/portfolio",
            json={"upload_id": work_upload["upload_id"], "title": "Работа мастера"},
            headers=artist_headers,
        )
        check(response.status == 200, f"добавление работы: {response.status}")
        work_id = (await response.json())["id"]

        response = await client.get("/api/artist/portfolio", headers=artist_headers)
        check(response.status == 200, f"портфолио мастера: {response.status}")
        works = (await response.json())["items"]
        check(
            len(works) == 1
            and works[0]["id"] == work_id
            and works[0]["title"] == "Работа мастера",
            "работа не попала в портфолио мастера",
        )
        response = await client.get(works[0]["photo_url"])
        check(response.status == 200, "фото работы не отдаётся")
        await response.read()

        response = await client.delete(
            f"/api/artist/portfolio/{work_id}", headers=other_artist_headers
        )
        check(response.status == 400, "чужой мастер удалил работу")

        response = await client.delete(
            f"/api/artist/portfolio/{work_id}", headers=artist_headers
        )
        check(response.status == 200, f"удаление работы: {response.status}")
        response = await client.get("/api/artist/portfolio", headers=artist_headers)
        check((await response.json())["items"] == [], "работа не удалилась")

        # 38. выходные мастера
        response = await client.get("/api/artist/days", headers=artist_headers)
        check(response.status == 200, f"выходные мастера: {response.status}")
        artist_days = (await response.json())["days"]
        check(bool(artist_days), "нет дней для выходных мастера")
        check(
            all({"date", "label", "off"} <= set(item) for item in artist_days),
            "неверный формат выходных мастера",
        )
        off_day = artist_days[0]["date"]
        response = await client.post(
            "/api/artist/days",
            json={"date": off_day, "off": True},
            headers=artist_headers,
        )
        check(response.status == 200, f"включение выходного: {response.status}")
        response = await client.get("/api/artist/days", headers=artist_headers)
        off_item = next(
            item for item in (await response.json())["days"] if item["date"] == off_day
        )
        check(off_item["off"] is True, "выходной не включился")
        response = await client.post(
            "/api/artist/days",
            json={"date": "2026-13-40", "off": True},
            headers=artist_headers,
        )
        check(response.status == 400, "некорректная дата выходного принята")
        response = await client.post(
            "/api/artist/days",
            json={"date": off_day, "off": False},
            headers=artist_headers,
        )
        check(response.status == 200, "выходной не снимается")
        response = await client.get("/api/artist/days", headers=artist_headers)
        off_item = next(
            item for item in (await response.json())["days"] if item["date"] == off_day
        )
        check(off_item["off"] is False, "выходной не снялся")

        # 39. отмена клиентом — мастер получает уведомление
        response = await client.post(
            f"/api/bookings/{third_booking}/cancel", headers=headers
        )
        check(response.status == 200, f"отмена записи клиентом: {response.status}")
        check(
            (await bookings.get(third_booking))["status"] == "cancelled",
            "запись не отменилась",
        )
        cancel_messages = [
            text
            for kind, chat_id, text in stub.sent
            if kind == "message" and chat_id == artist_tg
        ]
        check(
            any("отменён" in text for text in cancel_messages),
            "мастер не получил уведомление об отмене",
        )

        # 40. уведомления безопасны: без tg_id и с недоступным ботом
        class BrokenBot:
            async def send_message(self, chat_id, text, **kwargs):  # noqa: ANN001
                raise RuntimeError("бот недоступен")

        sample_booking = {
            "id": 0,
            "date": date,
            "time": cabinet_slots[0],
            "customer_name": "Клиент",
            "phone": "+7 900 000-00-00",
            "is_custom": 1,
            "comment": None,
        }
        await notify_artist_new_booking(
            stub, {"id": 900, "tg_id": None}, sample_booking, None
        )
        await notify_artist_cancelled(stub, {"id": 900, "tg_id": None}, sample_booking)
        await notify_artist_new_booking(
            BrokenBot(), {"id": 901, "tg_id": artist_tg}, sample_booking, "Эскиз"
        )
        await notify_artist_cancelled(
            BrokenBot(), {"id": 901, "tg_id": artist_tg}, sample_booking
        )

        print(
            "✅ API OK: авторизация, каталог, слоты, мастера, запись, отмена, "
            "загрузка, админка, стили, портфолио, валидация, график, "
            "кабинет мастера, уведомления"
        )
    finally:
        await client.close()
        await db.close()


if __name__ == "__main__":
    asyncio.run(run())
