"""Смоук-тест логики записи (без Telegram).

Запуск из папки проекта:
    python tests/smoke_test.py
"""

from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.setdefault("BOT_TOKEN", "0:smoke-test-token")
os.environ.setdefault("ADMIN_IDS", "1")
os.environ.setdefault("SLOT_MINUTES", "90")
os.environ.setdefault("CLOSED_WEEKDAYS", "1")

from bot.database.db import Database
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
from bot.utils.slots import work_slots


async def run() -> None:
    db_path = Path(tempfile.mkdtemp(prefix="tatubot-smoke-")) / "studio.db"
    db = Database(db_path)
    await db.connect()

    try:
        users = UserRepository(db)
        styles = StyleRepository(db)
        sketches = SketchRepository(db)
        bookings = BookingRepository(db)
        closed = ClosedDayRepository(db)
        blocked = BlockedSlotRepository(db)
        artists = ArtistRepository(db)
        service = BookingService(db, bookings, sketches, closed, blocked, artists)

        user = await users.ensure(700001, "client", "Клиент")
        user_id = int(user["id"])

        # 1. каталог
        style_id = await styles.create("Лайнворк", "🖤")
        sketch_id = await sketches.create(
            style_id, "Птица", photo_id="photo-1", size_cm="12 см", price=8000
        )
        assert await sketches.count_available() == 1

        # 2. календарь и слоты
        days, unavailable = await service.available_days()
        assert days, "должны быть дни для записи"
        date = days[-1]
        free = await service.free_slots(date)
        assert work_slots()[0] in free or free, "должны быть свободные слоты"
        time = free[0]

        # 3. запись
        booking_id = await service.create(
            user_id,
            {
                "sketch_id": sketch_id,
                "is_custom": False,
                "custom_photo_id": None,
                "customer_name": "Иван",
                "phone": "+7 900 111-22-33",
                "date": date,
                "time": time,
                "comment": "На предплечье",
            },
        )
        assert booking_id > 0

        sketch = await sketches.get(sketch_id)
        assert sketch["status"] == "booked", sketch["status"]
        assert int(sketch["quantity"] or 0) == 0, sketch["quantity"]
        assert await bookings.slot_busy(date, time)

        # 4. двойная запись на тот же слот не проходит
        try:
            await service.create(
                user_id,
                {
                    "sketch_id": None,
                    "is_custom": True,
                    "custom_photo_id": "ref-1",
                    "customer_name": "Иван",
                    "phone": "+7 900 111-22-33",
                    "date": date,
                    "time": time,
                    "comment": "своя идея",
                },
            )
        except BookingError:
            pass
        else:
            raise AssertionError("занятый слот должен отклоняться")

        # 5. отмена клиентом освобождает эскиз
        await service.cancel_by_client(booking_id, user_id)
        booking = await bookings.get(booking_id)
        assert booking["status"] == "cancelled", booking["status"]
        sketch = await sketches.get(sketch_id)
        assert sketch["status"] == "available", sketch["status"]
        assert await service.free_slots(date) and time in await service.free_slots(date)

        # 6. закрытый день не даёт записаться
        closed_date = days[0]
        await closed.add(closed_date, "отпуск")
        assert await service.free_slots(closed_date) == []
        _, unavailable_after = await service.available_days()
        assert closed_date in unavailable_after

        # 7. у каждого мастера свой график
        artist_a = await artists.create("Аня", "лайнуорк")
        artist_b = await artists.create("Борис", "реализм")

        artist_slot = (await service.free_slots(date, artist_id=artist_a))[0]
        artist_booking = await service.create(
            user_id,
            {
                "sketch_id": None,
                "artist_id": artist_a,
                "is_custom": True,
                "custom_photo_id": "ref-artist",
                "customer_name": "Иван",
                "phone": "+7 900 111-22-33",
                "date": date,
                "time": artist_slot,
                "comment": "своя идея",
            },
        )
        assert artist_booking > 0

        assert artist_slot not in await service.free_slots(date, artist_id=artist_a)
        assert artist_slot in await service.free_slots(date, artist_id=artist_b)
        # без выбранного мастера час доступен: у Бориса он свободен
        assert artist_slot in await service.free_slots(date)

        try:
            await service.create(
                user_id,
                {
                    "sketch_id": None,
                    "artist_id": artist_a,
                    "is_custom": True,
                    "custom_photo_id": "ref-2",
                    "customer_name": "Иван",
                    "phone": "+7 900 111-22-33",
                    "date": date,
                    "time": artist_slot,
                    "comment": "своя идея",
                },
            )
        except BookingError:
            pass
        else:
            raise AssertionError("занятый у мастера час должен отклоняться")

        booking_row = await bookings.with_sketch(artist_booking)
        assert booking_row["artist_name"] == "Аня", booking_row["artist_name"]

        # 8. час пропадает, только когда заняты ВСЕ мастера
        date2 = days[-2]
        free_a = set(await service.free_slots(date2, artist_id=artist_a))
        free_b = set(await service.free_slots(date2, artist_id=artist_b))
        both_free = sorted(free_a & free_b)
        assert both_free, "должен быть час, свободный у обоих мастеров"
        slot_both = both_free[0]

        for artist in (artist_a, artist_b):
            await service.create(
                user_id,
                {
                    "sketch_id": None,
                    "artist_id": artist,
                    "is_custom": True,
                    "custom_photo_id": "ref-both",
                    "customer_name": "Иван",
                    "phone": "+7 900 111-22-33",
                    "date": date2,
                    "time": slot_both,
                    "comment": "своя идея",
                },
            )

        assert slot_both not in await service.free_slots(date2), "час должен исчезнуть"
        assert await service.free_artists(date2, slot_both) == []

        # 8b. час, занятый по телефону, бот не предлагает
        manual_slot = (await service.free_slots(date))[0]
        await blocked.add(date, manual_slot, reason="запись по телефону")
        assert manual_slot not in await service.free_slots(date)
        try:
            await service.create(
                user_id,
                {
                    "sketch_id": sketch_id,
                    "is_custom": False,
                    "custom_photo_id": None,
                    "customer_name": "Иван",
                    "phone": "+7 900 111-22-33",
                    "date": date,
                    "time": manual_slot,
                    "comment": None,
                },
            )
        except BookingError:
            pass
        else:
            raise AssertionError("заблокированный час должен отклоняться")

        await blocked.remove(date, manual_slot)
        assert manual_slot in await service.free_slots(date), "час не освободился"

        # 9. завершение записи не ставит «набит» и не блокирует эскиз
        taken_all = await bookings.taken_times(date)
        free_left = [
            slot for slot in await service.free_slots(date) if slot not in taken_all
        ]
        assert free_left, "должен остаться хотя бы один полностью свободный слот"
        second_time = free_left[0]

        second = await service.create(
            user_id,
            {
                "sketch_id": sketch_id,
                "is_custom": False,
                "custom_photo_id": None,
                "customer_name": "Иван",
                "phone": "+7 900 111-22-33",
                "date": date,
                "time": second_time,
                "comment": None,
            },
        )
        await service.change_status(second, "confirmed")
        assert await bookings.planned_sum() == 8000
        await service.change_status(second, "done")
        sketch = await sketches.get(sketch_id)
        # «Набит» больше не ставится: при завершении записи эскиз не меняется
        assert sketch["status"] == "booked", sketch["status"]
        assert int(sketch["quantity"] or 0) == 0, sketch["quantity"]
        assert await bookings.done_sum() == 8000

        # завоз количества снова открывает эскиз — бывший «набит» не мешает
        await sketches.set_quantity(sketch_id, 2)
        sketch = await sketches.get(sketch_id)
        assert sketch["status"] == "available", sketch["status"]
        assert int(sketch["quantity"] or 0) == 2, sketch["quantity"]

        # 10. удаление записей
        extra_sketch = await sketches.create(
            style_id, "Волна", photo_id="photo-extra", price=5000
        )
        slot_del = (await service.free_slots(date2, artist_id=artist_a))[0]
        del_booking = await service.create(
            user_id,
            {
                "sketch_id": extra_sketch,
                "artist_id": artist_a,
                "is_custom": False,
                "custom_photo_id": None,
                "customer_name": "Иван",
                "phone": "+7 900 111-22-33",
                "date": date2,
                "time": slot_del,
                "comment": None,
            },
        )
        assert (await sketches.get(extra_sketch))["status"] == "booked"

        await service.delete_booking(del_booking)
        assert await bookings.get(del_booking) is None, "запись не удалилась"
        assert (
            await sketches.get(extra_sketch)
        )["status"] == "available", "эскиз не вернулся в продажу"

        # массовая очистка отменённых
        cancelled_before = await bookings.count_by_statuses(("cancelled", "declined"))
        assert cancelled_before > 0, "отменённая запись должна существовать"
        removed = await service.purge(("cancelled", "declined"))
        assert removed == cancelled_before
        assert await bookings.count_by_statuses(("cancelled", "declined")) == 0

        print("✅ SMOKE OK: календарь, слоты, запись, отмена, закрытые дни, статусы")
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(run())
