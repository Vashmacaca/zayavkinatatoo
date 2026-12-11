"""Тексты, суммы и экранирование."""

from __future__ import annotations

import html

from bot.config import config
from bot.database.repositories.bookings import BOOKING_STATUSES
from bot.database.repositories.sketches import SKETCH_STATUSES
from bot.utils.slots import human_date


def money(amount: int) -> str:
    return f"{int(amount):,}".replace(",", " ") + f" {config.currency}"


def esc(value: object) -> str:
    return html.escape(str(value if value is not None else ""))


def booking_status_label(status: str) -> str:
    return BOOKING_STATUSES.get(status, status)


def sketch_status_label(status: str) -> str:
    return SKETCH_STATUSES.get(status, status)


def sketch_summary(sketch, style_title: str = "") -> str:
    lines = [f"<b>{esc(sketch['title'])}</b>", ""]
    if style_title:
        lines.append(f"Стиль: {esc(style_title)}")
    if sketch["size_cm"]:
        lines.append(f"Размер: {esc(sketch['size_cm'])}")
    if int(sketch["price"] or 0):
        lines.append(f"Стоимость: <b>{money(sketch['price'])}</b>")
    lines.append(f"Статус: {sketch_status_label(sketch['status'])}")
    if sketch["description"]:
        lines += ["", esc(sketch["description"])]
    return "\n".join(lines)


def booking_summary(row, *, max_len: int | None = None) -> str:
    """Текст карточки записи.

    max_len — ограничение длины для подписи к фото (в Telegram 1024 символа).
    Если текст не влезает, аккуратно укорачивается комментарий клиента.
    """

    def build(comment: str | None) -> str:
        lines = [
            f"<b>Запись №{row['id']}</b>",
            f"Статус: {booking_status_label(row['status'])}",
            "",
        ]

        kind = row["kind"] if "kind" in row.keys() else "booking"
        if kind == "consultation":
            lines.append("Тип: 💬 консультация")
        elif row["is_custom"]:
            lines.append("Эскиз: ✏️ своя идея (по референсу клиента)")
        elif row["sketch_title"]:
            lines.append(f"Эскиз: «{esc(row['sketch_title'])}»")
            if int(row["sketch_price"] or 0):
                lines.append(f"Стоимость: {money(row['sketch_price'])}")
        else:
            lines.append("Эскиз: —")

        artist_name = row["artist_name"] if "artist_name" in row.keys() else None
        if artist_name:
            lines.append(f"Мастер: {esc(artist_name)}")

        lines += [
            "",
            f"Когда: <b>{human_date(row['date'])}, {row['time']}</b>",
            f"Имя: {esc(row['customer_name'])}",
            f"Телефон: <code>{esc(row['phone'])}</code>",
        ]
        if comment:
            lines.append(f"Комментарий: {esc(comment)}")
        lines.append(f"Создана: {esc(row['created_at'])}")
        return "\n".join(lines)

    comment = row["comment"]
    text = build(comment)

    if max_len and len(text) > max_len and comment:
        overflow = len(text) - max_len
        keep = max(20, len(comment) - overflow - 3)
        text = build(comment[:keep].rstrip() + "…")

    if max_len and len(text) > max_len:
        text = build(None)

    return text
