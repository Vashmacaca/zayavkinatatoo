"""Эскизы: каталог, статусы, CRUD для админки."""

from __future__ import annotations

import aiosqlite

from bot.database.db import Database

UPDATABLE_FIELDS = {
    "style_id",
    "title",
    "description",
    "size_cm",
    "price",
    "photo_id",
    "status",
    "quantity",
    "is_active",
}

# Склад эскиза: сколько штук может быть в наличии (0 — закончился)
MIN_QUANTITY = 0
MAX_QUANTITY = 999

# Статус эскиза: свободен / забронирован под запись / уже набит
SKETCH_STATUSES: dict[str, str] = {
    "available": "🟢 Свободен",
    "booked": "🟡 Забронирован",
    "done": "⚫️ Уже набит",
}


def check_quantity(value: object) -> int:
    """Приводит количество к целому 0…999, иначе ValueError."""
    try:
        quantity = int(value)
    except (TypeError, ValueError):
        raise ValueError(
            f"Количество должно быть целым числом от {MIN_QUANTITY} "
            f"до {MAX_QUANTITY}"
        ) from None
    if not MIN_QUANTITY <= quantity <= MAX_QUANTITY:
        raise ValueError(
            f"Количество должно быть от {MIN_QUANTITY} до {MAX_QUANTITY}"
        )
    return quantity


def quantity_status(quantity: int) -> str:
    """Статус нового/скорректированного эскиза по остатку."""
    return "available" if quantity > 0 else "booked"


class SketchRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def list_by_style(
        self,
        style_id: int,
        only_available: bool = False,
        only_active: bool = True,
    ) -> list[aiosqlite.Row]:
        sql = "SELECT * FROM sketches WHERE style_id = ?"
        if only_active:
            sql += " AND is_active = 1"
        if only_available:
            sql += " AND status = 'available' AND quantity > 0"
        sql += " ORDER BY id DESC"
        return await self.db.fetch_all(sql, (style_id,))

    async def list_available(self, limit: int | None = None) -> list[aiosqlite.Row]:
        sql = (
            "SELECT * FROM sketches "
            "WHERE is_active = 1 AND status = 'available' AND quantity > 0 "
            "ORDER BY id DESC"
        )
        if limit:
            sql += f" LIMIT {int(limit)}"
        return await self.db.fetch_all(sql)

    async def list_active(self, limit: int = 60) -> list[aiosqlite.Row]:
        return await self.db.fetch_all(
            "SELECT * FROM sketches WHERE is_active = 1 ORDER BY id DESC LIMIT ?",
            (limit,),
        )

    async def get(self, sketch_id: int) -> aiosqlite.Row | None:
        return await self.db.fetch_one("SELECT * FROM sketches WHERE id = ?", (sketch_id,))

    async def create(
        self,
        style_id: int,
        title: str,
        photo_id: str,
        description: str = "",
        size_cm: str = "",
        price: int = 0,
        quantity: int = 1,
    ) -> int:
        quantity = check_quantity(quantity)
        return await self.db.insert(
            """
            INSERT INTO sketches
                (style_id, title, photo_id, description, size_cm, price,
                 quantity, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                style_id,
                title,
                photo_id,
                description,
                size_cm,
                price,
                quantity,
                quantity_status(quantity),
            ),
        )

    async def update(self, sketch_id: int, **fields) -> None:
        clean = {k: v for k, v in fields.items() if k in UPDATABLE_FIELDS}
        if not clean:
            return
        params: list[object] = list(clean.values())
        assignments = ", ".join(f"{key} = ?" for key in clean)
        if "quantity" in clean:
            # Завоз/корректировка: статус пересчитываем по остатку
            clean_quantity = check_quantity(clean["quantity"])
            params[list(clean).index("quantity")] = clean_quantity
            assignments += (
                ", status = CASE WHEN status = 'done' THEN 'done' "
                "WHEN ? > 0 AND is_active = 1 THEN 'available' "
                "ELSE 'booked' END"
            )
            params.append(clean_quantity)
        params.append(sketch_id)
        await self.db.execute(
            f"UPDATE sketches SET {assignments} WHERE id = ?", params
        )

    async def set_status(self, sketch_id: int, status: str) -> None:
        await self.db.execute(
            "UPDATE sketches SET status = ? WHERE id = ?", (status, sketch_id)
        )

    async def reserve(self, sketch_id: int) -> bool:
        """Атомарно списывает одну штуку эскиза под запись.

        False — если эскиз закончился, скрыт или уже набит. Один и тот же
        эскиз можно заказать несколько раз, пока quantity > 0.
        """
        cur = await self.db.execute(
            "UPDATE sketches SET quantity = quantity - 1, "
            "status = CASE WHEN quantity - 1 <= 0 THEN 'booked' "
            "ELSE status END "
            "WHERE id = ? AND quantity > 0 AND status != 'done' "
            "AND is_active = 1",
            (sketch_id,),
        )
        changed = cur.rowcount
        await cur.close()
        return bool(changed)

    async def release(self, sketch_id: int) -> bool:
        """Возвращает одну штуку в наличие (отмена/отказ по записи)."""
        cur = await self.db.execute(
            "UPDATE sketches SET quantity = quantity + 1, "
            "status = CASE WHEN status = 'booked' AND is_active = 1 "
            "THEN 'available' ELSE status END "
            "WHERE id = ? AND status != 'done' AND quantity < ?",
            (sketch_id, MAX_QUANTITY),
        )
        changed = cur.rowcount
        await cur.close()
        return bool(changed)

    async def set_quantity(self, sketch_id: int, value: int) -> None:
        """Админская корректировка остатка: 0…999 + пересчёт статуса."""
        quantity = check_quantity(value)
        await self.db.execute(
            "UPDATE sketches SET quantity = ?, "
            "status = CASE WHEN status = 'done' THEN 'done' "
            "WHEN ? > 0 AND is_active = 1 THEN 'available' "
            "ELSE 'booked' END "
            "WHERE id = ?",
            (quantity, quantity, sketch_id),
        )

    async def set_active(self, sketch_id: int, active: bool) -> None:
        """Скрытие/показ эскиза. Скрытый эскиз не продаётся, показ — по остатку."""
        is_active = 1 if active else 0
        await self.db.execute(
            "UPDATE sketches SET is_active = ?, "
            "status = CASE WHEN status = 'done' THEN 'done' "
            "WHEN ? = 1 AND quantity > 0 THEN 'available' "
            "ELSE 'booked' END "
            "WHERE id = ?",
            (is_active, is_active, sketch_id),
        )

    async def delete(self, sketch_id: int) -> None:
        await self.db.execute("DELETE FROM sketches WHERE id = ?", (sketch_id,))

    async def count(self, only_active: bool = True) -> int:
        sql = "SELECT COUNT(*) FROM sketches"
        if only_active:
            sql += " WHERE is_active = 1"
        return int(await self.db.scalar(sql))

    async def count_available(self) -> int:
        return int(
            await self.db.scalar(
                "SELECT COUNT(*) FROM sketches "
                "WHERE is_active = 1 AND status = 'available' AND quantity > 0"
            )
        )
