"""Запись на сеанс: проверка слотов, создание и смена статусов.

Вся логика «можно ли записаться» живёт здесь, а не в хендлерах.
"""

from __future__ import annotations

import sqlite3

import datetime

from bot.database.db import Database
from bot.database.repositories.artist_days_off import ArtistDayOffRepository
from bot.database.repositories.artists import ArtistRepository
from bot.database.repositories.blocked_slots import BlockedSlotRepository
from bot.database.repositories.bookings import BookingRepository
from bot.database.repositories.closed_days import ClosedDayRepository
from bot.database.repositories.sketches import SketchRepository, is_available
from bot.utils.slots import future_days, is_past_slot, work_slots

# Режимы очистки записей: какой набор статусов удаляется
CLEAN_MODES: dict[str, tuple[str, ...]] = {
    "cancelled": ("cancelled", "declined"),
    "done": ("done",),
    "all": ("new", "confirmed", "done", "declined", "cancelled"),
}


# Текст ошибки, когда склад эскиза пуст (показываем клиенту как есть)
SKETCH_OUT_OF_STOCK = "Эскиз закончился. Выберите другой или загрузите свою идею."

# Статусы записи, при которых эскиз уже списан со склада
ACTIVE_STATUSES = ("new", "confirmed")


class BookingError(Exception):
    """Ошибка, которую можно показать пользователю как есть."""


class BookingService:
    def __init__(
        self,
        db: Database,
        bookings: BookingRepository,
        sketches: SketchRepository,
        closed_days: ClosedDayRepository,
        blocked_slots: BlockedSlotRepository,
        artists: ArtistRepository | None = None,
        days_off: ArtistDayOffRepository | None = None,
    ) -> None:
        self.db = db
        self.bookings = bookings
        self.sketches = sketches
        self.closed_days = closed_days
        self.blocked_slots = blocked_slots
        self.artists = artists
        # Выходные мастеров: по умолчанию репозиторий поверх той же базы
        self.days_off = days_off or ArtistDayOffRepository(db)

    # ---------- доступность ----------

    async def available_days(
        self, now: datetime.datetime | None = None, artist_id: int | None = None
    ) -> tuple[list[str], set[str]]:
        """Возвращает (дни для выбора, недоступные дни).

        День недоступен, если он закрыт админом или у мастера не осталось слотов.
        """
        now = now or datetime.datetime.now()
        days = future_days(now)
        unavailable: set[str] = set()

        for date in days:
            if await self.closed_days.is_closed(date):
                unavailable.add(date)
                continue
            # Выходной конкретного мастера: день ему недоступен
            if artist_id is not None and await self.days_off.is_day_off(
                artist_id, date
            ):
                unavailable.add(date)
                continue
            if not await self.free_slots(date, now, artist_id):
                unavailable.add(date)

        return days, unavailable

    async def free_slots(
        self,
        date: str,
        now: datetime.datetime | None = None,
        artist_id: int | None = None,
    ) -> list[str]:
        now = now or datetime.datetime.now()
        if await self.closed_days.is_closed(date):
            return []
        # У выбранного мастера выходной — свободных слотов нет
        if artist_id is not None and await self.days_off.is_day_off(artist_id, date):
            return []

        blocked = await self.blocked_slots.times(date)
        active = await self.artists.list_active() if self.artists else []

        # Без выбранного мастера слот свободен, если свободен хотя бы один мастер
        if artist_id is None and active:
            # Мастера на выходном не участвуют в подсчёте свободных часов
            working = []
            for artist in active:
                if not await self.days_off.is_day_off(int(artist["id"]), date):
                    working.append(artist)

            free: list[str] = []
            for slot in work_slots():
                if slot in blocked or is_past_slot(date, slot, now):
                    continue
                if await self._slot_free_for_some_artist(date, slot, working):
                    free.append(slot)
            return free

        taken = await self.bookings.taken_times(date, artist_id)
        return [
            slot
            for slot in work_slots()
            if slot not in taken
            and slot not in blocked
            and not is_past_slot(date, slot, now)
        ]

    async def _slot_free_for_some_artist(self, date: str, time: str, artists) -> bool:
        for artist in artists:
            if not await self.bookings.slot_busy(date, time, int(artist["id"])):
                return True
        return False

    async def free_artists(self, date: str, time: str) -> list:
        """Мастера, которые работают и свободны в этот час."""
        if self.artists is None:
            return []
        result = []
        for artist in await self.artists.list_active():
            # Мастер на выходном в этот день в список не попадает
            if await self.days_off.is_day_off(int(artist["id"]), date):
                continue
            if not await self.bookings.slot_busy(date, time, int(artist["id"])):
                result.append(artist)
        return result

    # ---------- создание ----------

    async def create(self, user_id: int, form: dict) -> int:
        date = form["date"]
        time = form["time"]

        if date not in future_days():
            raise BookingError("Эта дата недоступна для записи. Выберите другую.")
        if await self.closed_days.is_closed(date):
            raise BookingError("Салон закрыт в этот день. Выберите другую дату.")
        if time not in work_slots():
            raise BookingError("Такого времени в графике нет. Выберите другой слот.")
        if is_past_slot(date, time):
            raise BookingError("Это время уже прошло. Выберите другой слот.")
        if await self.blocked_slots.is_blocked(date, time):
            raise BookingError(
                "Это время занято: мастер уже записал клиента. Выберите другой слот."
            )
        artist_id = form.get("artist_id")
        if artist_id is not None:
            artist = await self.artists.get(int(artist_id)) if self.artists else None
            if artist is None or not artist["is_active"]:
                raise BookingError("Мастер больше не принимает. Выберите другого.")
            artist_id = int(artist_id)
            # Выходной мастера: записаться к нему в этот день нельзя
            if await self.days_off.is_day_off(artist_id, date):
                raise BookingError("Мастер не работает в этот день")

        if await self.bookings.slot_busy(date, time, artist_id):
            raise BookingError("Это время только что заняли. Выберите другой слот.")

        kind = str(form.get("kind") or "booking")
        if kind not in ("booking", "consultation"):
            raise BookingError("Некорректный тип записи.")

        sketch_id = form.get("sketch_id")
        if kind == "consultation":
            # Консультация: эскиз не нужен и не списывается, идею можно описать
            # в комментарии (необязательно). Слот проверен выше так же, как у сеанса.
            sketch_id = None
        elif sketch_id:
            sketch = await self.sketches.get(int(sketch_id))
            if sketch is None or not sketch["is_active"]:
                raise BookingError("Эскиз больше недоступен.")
            # Склад: пока остаток > 0, одну и ту же работу можно заказать
            # несколько раз (на разные слоты). Наличие считаем только по
            # quantity и is_active — статус «набит» больше не существует.
            # Точно ту же проверку делает атомарный reserve() внутри транзакции.
            if not is_available(sketch):
                raise BookingError(SKETCH_OUT_OF_STOCK)
        elif not form.get("custom_photo_id") and not form.get("comment"):
            raise BookingError("Опишите идею или прикрепите референс.")

        # Всё, что ниже, выполняется атомарно: повторная проверка слота внутри
        # транзакции + атомарное списание эскиза со склада + уникальный индекс
        # в БД не дают двум клиентам занять одно и то же время у одного мастера
        # и не дают уйти в минус количеству эскиза.
        try:
            async with self.db.transaction():
                if await self.bookings.slot_busy(date, time, artist_id):
                    raise BookingError(
                        "Это время только что заняли. Выберите другой слот."
                    )

                if sketch_id and not await self.sketches.reserve(int(sketch_id)):
                    raise BookingError(SKETCH_OUT_OF_STOCK)

                booking_id = await self.bookings.create(
                    user_id=user_id,
                    sketch_id=int(sketch_id) if sketch_id else None,
                    artist_id=artist_id,
                    is_custom=bool(form.get("is_custom")),
                    custom_photo_id=form.get("custom_photo_id"),
                    customer_name=form["customer_name"],
                    phone=form["phone"],
                    date=date,
                    time=time,
                    comment=form.get("comment"),
                    kind=kind,
                )
        except sqlite3.IntegrityError:
            raise BookingError(
                "Это время только что заняли. Выберите другой слот."
            ) from None

        return booking_id

    # ---------- статусы ----------

    async def change_status(
        self, booking_id: int, status: str, notify_client: bool = True
    ) -> None:
        """Меняет статус записи.

        notify_client=False — клиент сам инициировал изменение (отмена),
        уведомлять его не нужно.
        """
        booking = await self.bookings.get(booking_id)
        if booking is None:
            raise BookingError("Запись не найдена.")
        if booking["status"] == status:
            raise BookingError("У записи уже такой статус.")

        previous = str(booking["status"])
        sketch_id = booking["sketch_id"]
        async with self.db.transaction():
            await self.bookings.set_status(booking_id, status)
            if notify_client:
                await self.bookings.mark_unseen(booking_id)
            if sketch_id:
                if status in {"declined", "cancelled"}:
                    # Возврат на склад — только если запись его реально держала:
                    # иначе повторная смена статуса (declined → cancelled)
                    # надула бы остаток.
                    if previous in ACTIVE_STATUSES:
                        await self.sketches.release(int(sketch_id))
                # confirmed/done: количество уже списано при создании, эскиз не
                # трогаем. «Набит» больше не ставится, поэтому завершение записи
                # не блокирует эскиз — он остаётся доступным, пока есть остаток.

    # ---------- удаление ----------

    async def delete_booking(self, booking_id: int) -> None:
        """Удаляет запись. Если она была активна — эскиз снова в продаже."""
        booking = await self.bookings.get(booking_id)
        if booking is None:
            raise BookingError("Запись не найдена.")

        async with self.db.transaction():
            if booking["status"] in ACTIVE_STATUSES and booking["sketch_id"]:
                await self.sketches.release(int(booking["sketch_id"]))
            await self.bookings.delete(booking_id)

    async def purge(self, statuses: tuple[str, ...]) -> int:
        """Удаляет все записи с указанными статусами. Возвращает количество."""
        if not statuses:
            return 0
        async with self.db.transaction():
            rows = await self.bookings.delete_by_statuses(tuple(statuses))
            for row in rows:
                if row["status"] in ACTIVE_STATUSES and row["sketch_id"]:
                    await self.sketches.release(int(row["sketch_id"]))
        return len(rows)

    async def cancel_by_client(self, booking_id: int, user_id: int) -> None:
        booking = await self.bookings.get(booking_id)
        if booking is None:
            raise BookingError("Запись не найдена.")
        if int(booking["user_id"]) != int(user_id):
            raise BookingError("Это не ваша запись.")
        if booking["status"] not in {"new", "confirmed"}:
            raise BookingError("Эту запись уже нельзя отменить.")

        slot = datetime.datetime.combine(
            datetime.date.fromisoformat(booking["date"]),
            datetime.time(*map(int, booking["time"].split(":"))),
        )
        if slot <= datetime.datetime.now():
            raise BookingError("Время визита уже прошло.")

        await self.change_status(booking_id, "cancelled", notify_client=False)
