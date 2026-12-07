"""Эскизы: каталог, наличие, CRUD для админки.

Единственный источник правды о наличии — количество (`quantity`) и видимость
(`is_active`). Поле `status` осталось только для совместимости: оно всегда
вычисляется и принимает значения `available` / `booked`. Значение `done`
(«набит») больше не используется никогда.
"""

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
    "quantity",
    "is_active",
}

# Склад эскиза: сколько штук может быть в наличии (0 — закончился)
MIN_QUANTITY = 0
MAX_QUANTITY = 999

# Подписи вычисляемого статуса: у эскиза их всего две — «набит» больше нет
SKETCH_STATUSES: dict[str, str] = {
    "available": "В наличии",
    "booked": "Закончился",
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


def quantity_status(quantity: int, is_active: bool = True) -> str:
    """Вычисляемый статус по остатку и видимости: «в наличии» или «закончился»."""
    return "available" if is_active and quantity > 0 else "booked"


def is_available(sketch) -> bool:
    """Эскиз доступен клиенту: остаток > 0 и админ его не скрыл."""
    return bool(sketch["is_active"]) and int(sketch["quantity"] or 0) > 0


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
            # Наличие считаем по остатку, а не по устаревшему status
            sql += " AND is_active = 1 AND quantity > 0"
        sql += " ORDER BY id DESC"
        return await self.db.fetch_all(sql, (style_id,))

    async def list_available(self, limit: int | None = None) -> list[aiosqlite.Row]:
        sql = (
            "SELECT * FROM sketches "
            "WHERE is_active = 1 AND quantity > 0 "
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
                # Новый эскиз сразу активен, статус — только по остатку
                quantity_status(quantity),
            ),
        )

    async def update(self, sketch_id: int, **fields) -> None:
        """Обновляет поля эскиза. `status` не принимается: он вычисляемый."""
        clean = {k: v for k, v in fields.items() if k in UPDATABLE_FIELDS}
        if not clean:
            return

        params: list[object] = list(clean.values())
        assignments = ", ".join(f"{key} = ?" for key in clean)

        has_quantity = "quantity" in clean
        has_active = "is_active" in clean
        quantity_value = 0
        if has_quantity:
            # Завоз/корректировка: значение проверяем, статус пересчитываем
            quantity_value = check_quantity(clean["quantity"])
            params[list(clean).index("quantity")] = quantity_value
        active_value = 1 if clean.get("is_active") else 0

        extra: list[object] = []
        if has_quantity and has_active:
            check = "? > 0 AND ? = 1"
            extra = [quantity_value, active_value]
        elif has_quantity:
            check = "? > 0 AND is_active = 1"
            extra = [quantity_value]
        elif has_active:
            check = "quantity > 0 AND ? = 1"
            extra = [active_value]
        else:
            check = ""

        if check:
            assignments += (
                f", status = CASE WHEN {check} "
                "THEN 'available' ELSE 'booked' END"
            )
            params.extend(extra)

        params.append(sketch_id)
        await self.db.execute(
            f"UPDATE sketches SET {assignments} WHERE id = ?", params
        )

    async def reserve(self, sketch_id: int) -> bool:
        """Атомарно списывает одну штуку эскиза под запись.

        False — если эскиз закончился или скрыт. Один и тот же эскиз можно
        заказать несколько раз, пока quantity > 0.
        """
        cur = await self.db.execute(
            "UPDATE sketches SET quantity = quantity - 1, "
            "status = CASE WHEN quantity - 1 <= 0 THEN 'booked' "
            "ELSE 'available' END "
            "WHERE id = ? AND quantity > 0 AND is_active = 1",
            (sketch_id,),
        )
        changed = cur.rowcount
        await cur.close()
        return bool(changed)

    async def release(self, sketch_id: int) -> bool:
        """Возвращает одну штуку в наличие (отмена/отказ по записи)."""
        cur = await self.db.execute(
            "UPDATE sketches SET quantity = MIN(quantity + 1, ?), "
            "status = CASE WHEN is_active = 1 THEN 'available' "
            "ELSE 'booked' END "
            "WHERE id = ? AND quantity < ?",
            (MAX_QUANTITY, sketch_id, MAX_QUANTITY),
        )
        changed = cur.rowcount
        await cur.close()
        return bool(changed)

    async def set_quantity(self, sketch_id: int, value: int) -> None:
        """Админская корректировка остатка: 0…999 + пересчёт статуса.

        Проверки «эскиз набит» здесь нет — количество всегда главнее.
        """
        quantity = check_quantity(value)
        await self.db.execute(
            "UPDATE sketches SET quantity = ?, "
            "status = CASE WHEN ? > 0 AND is_active = 1 THEN 'available' "
            "ELSE 'booked' END "
            "WHERE id = ?",
            (quantity, quantity, sketch_id),
        )

    async def set_active(self, sketch_id: int, active: bool) -> None:
        """Скрытие/показ эскиза. Скрытый эскиз не продаётся, показ — по остатку."""
        is_active = 1 if active else 0
        await self.db.execute(
            "UPDATE sketches SET is_active = ?, "
            "status = CASE WHEN ? = 1 AND quantity > 0 THEN 'available' "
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
                "WHERE is_active = 1 AND quantity > 0"
            )
        )
