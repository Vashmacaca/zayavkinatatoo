"""Тесты защиты от двойного бронирования (гонка запросов и миграция дублей)."""

from __future__ import annotations

import asyncio
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.setdefault("BOT_TOKEN", "0:race-test-token")
os.environ.setdefault("ADMIN_IDS", "1")

from bot.database.db import Database  # noqa: E402
from bot.database.repositories import (  # noqa: E402
    ArtistRepository,
    BlockedSlotRepository,
    BookingRepository,
    ClosedDayRepository,
    SketchRepository,
    StyleRepository,
    UserRepository,
)
from bot.services.booking_service import BookingError, BookingService  # noqa: E402
from bot.utils.slots import future_days, work_slots  # noqa: E402


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def build_service(db: Database) -> BookingService:
    return BookingService(
        db=db,
        bookings=BookingRepository(db),
        sketches=SketchRepository(db),
        closed_days=ClosedDayRepository(db),
        blocked_slots=BlockedSlotRepository(db),
        artists=ArtistRepository(db),
    )


def payload(date: str, time: str, sketch_id=None, artist_id=None) -> dict:
    return {
        "sketch_id": sketch_id,
        "artist_id": artist_id,
        "is_custom": sketch_id is None,
        "custom_photo_id": "ref" if sketch_id is None else None,
        "customer_name": "Иван",
        "phone": "+7 900 111-22-33",
        "date": date,
        "time": time,
        "comment": "тест",
    }


async def test_race() -> None:
    db = Database(Path(tempfile.mkdtemp(prefix="race-")) / "db.sqlite")
    await db.connect()
    try:
        users = UserRepository(db)
        styles = StyleRepository(db)
        sketches = SketchRepository(db)
        artists = ArtistRepository(db)
        service = build_service(db)
        bookings = BookingRepository(db)

        user = await users.ensure(100, "race", "Тест")
        user_id = int(user["id"])
        style_id = await styles.create("Стиль", "🎨")
        artist_a = await artists.create("Аня")
        artist_b = await artists.create("Борис")
        sketch_a = await sketches.create(style_id, "Эскиз А", "photo-a", price=1000)
        sketch_b = await sketches.create(style_id, "Эскиз Б", "photo-b", price=1000)

        date = future_days()[-1]
        time = work_slots()[0]

        # 1. Две одновременные заявки на одно время к одному мастеру
        results = await asyncio.gather(
            service.create(user_id, payload(date, time, sketch_a, artist_a)),
            service.create(user_id, payload(date, time, sketch_a, artist_a)),
            return_exceptions=True,
        )
        ok = [r for r in results if isinstance(r, int)]
        errors = [r for r in results if isinstance(r, BookingError)]
        check(len(ok) == 1, f"должна пройти ровно одна заявка, прошло {len(ok)}")
        check(len(errors) == 1, f"должна быть одна ошибка, получено: {results}")
        check(
            await bookings.slot_busy(date, time, artist_a),
            "слот должен считаться занятым",
        )

        # 2. У другого мастера это время остаётся свободным
        second = await service.create(
            user_id, payload(date, time, sketch_b, artist_b)
        )
        check(second > 0, "второй мастер должен принять то же время")

        # 3. Свободные слоты мастера больше не содержат это время
        free = await service.free_slots(date, artist_id=artist_a)
        check(time not in free, "занятое время не должно быть свободным")

        # 4. Повторная попытка после записи отклоняется
        try:
            await service.create(user_id, payload(date, time, None, artist_a))
        except BookingError:
            pass
        else:
            raise AssertionError("повторная заявка на занятое время должна падать")

        # 5. Один эскиз нельзя забронировать дважды (даже на разные слоты)
        sketch_c = await sketches.create(style_id, "Эскиз С", "photo-c", price=1000)
        time2 = work_slots()[1]
        results = await asyncio.gather(
            service.create(user_id, payload(date, time2, sketch_c, artist_a)),
            service.create(
                user_id, payload(date, work_slots()[2], sketch_c, artist_a)
            ),
            return_exceptions=True,
        )
        ok2 = [r for r in results if isinstance(r, int)]
        check(len(ok2) == 1, f"эскиз должен уйти только одной заявке, ушёл {len(ok2)}")

        print("RACE OK: дубли слотов и эскизов не проходят")
    finally:
        await db.close()


async def test_migration_dedup() -> None:
    path = Path(tempfile.mkdtemp(prefix="migrate-")) / "old.sqlite"

    # Старая база с двумя активными записями на одно время
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE users (id INTEGER PRIMARY KEY, tg_id INTEGER UNIQUE);
        CREATE TABLE sketches (
            id INTEGER PRIMARY KEY, style_id INTEGER, title TEXT, description TEXT,
            size_cm TEXT, price INTEGER, photo_id TEXT, status TEXT DEFAULT 'available',
            is_active INTEGER DEFAULT 1, created_at TEXT
        );
        CREATE TABLE bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, sketch_id INTEGER,
            is_custom INTEGER DEFAULT 0, custom_photo_id TEXT, customer_name TEXT,
            phone TEXT, date TEXT, time TEXT, comment TEXT, status TEXT DEFAULT 'new',
            created_at TEXT, updated_at TEXT
        );
        INSERT INTO users (id, tg_id) VALUES (1, 100);
        INSERT INTO sketches (id, style_id, title, price, photo_id, status)
            VALUES (1, 1, 'Эскиз', 1000, 'p', 'booked');
        INSERT INTO bookings (user_id, sketch_id, customer_name, phone, date, time, status)
            VALUES (1, NULL, 'Первый', '+7', '2030-01-01', '11:00', 'new');
        INSERT INTO bookings (user_id, sketch_id, customer_name, phone, date, time, status)
            VALUES (1, 1, 'Дубль', '+7', '2030-01-01', '11:00', 'confirmed');
        """
    )
    conn.commit()
    conn.close()

    db = Database(path)
    await db.connect()
    try:
        rows = await db.fetch_all(
            "SELECT id, status FROM bookings ORDER BY id"
        )
        statuses = [str(row["status"]) for row in rows]
        check(statuses[0] == "new", f"первая запись должна остаться, а не {statuses[0]}")
        check(
            statuses[1] == "declined",
            f"дубль должен стать declined, а не {statuses[1]}",
        )

        indexes = {
            str(row["name"])
            for row in await db.fetch_all(
                "SELECT name FROM sqlite_master WHERE type = 'index'"
            )
        }
        check(
            "idx_booking_unique_artist_slot" in indexes,
            "уникальный индекс по мастеру не создан",
        )

        # Вторая попытка вставить дубль в обход сервиса — БД должна отклонить
        try:
            await db.execute(
                "INSERT INTO bookings (user_id, customer_name, phone, date, time, status) "
                "VALUES (1, 'Ещё', '+7', '2030-01-01', '11:00', 'new')"
            )
        except sqlite3.IntegrityError:
            pass
        else:
            raise AssertionError("БД должна запрещать дубль без мастера")

        print("MIGRATION OK: дубли отклонены, уникальные индексы на месте")
    finally:
        await db.close()


async def main() -> None:
    await test_race()
    await test_migration_dedup()


if __name__ == "__main__":
    asyncio.run(main())
