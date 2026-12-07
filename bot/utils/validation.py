"""Валидация ввода админки: числа, названия и размеры.

Функции бросают ValueError с текстом, который можно показать админу как есть.
Одни и те же проверки используют и бот, и HTTP-API Mini App.
"""

from __future__ import annotations

import re

# Границы значений: одно место для бота и API
MAX_PRICE = 1_000_000
MAX_STOCK = 10_000
MAX_SIZE_LEN = 30

_PRICE_RE = re.compile(r"^[\d\s]+$")
_STOCK_RE = re.compile(r"^\d+$")

# Заглушки «поле не заполнено»
_EMPTY_MARKS = {"", "-", "—"}


def parse_price(raw: str) -> int:
    """Цена: только цифры и пробелы, от 0 до 1 000 000."""
    text = str(raw if raw is not None else "").strip()
    # "12abc" — это не цена: молча обрезать буквы нельзя
    if not _PRICE_RE.match(text):
        raise ValueError("Цена должна быть числом")
    digits = re.sub(r"\s+", "", text)
    if not digits:
        raise ValueError("Цена должна быть числом")

    value = int(digits)
    if value > MAX_PRICE:
        raise ValueError("Цена слишком большая (до 1 000 000)")
    return value


def parse_stock(raw: str) -> int:
    """Количество (склад): только цифры, от 0 до 10 000."""
    text = str(raw if raw is not None else "").strip()
    if not _STOCK_RE.match(text):
        raise ValueError("Количество должно быть числом")

    value = int(text)
    if value > MAX_STOCK:
        raise ValueError("Количество слишком большое (до 10 000)")
    return value


def parse_title(raw: str, min_len: int = 2, max_len: int = 60) -> str:
    """Название: 2–60 символов по умолчанию, лишние пробелы убираются."""
    text = " ".join(str(raw if raw is not None else "").split())
    if not min_len <= len(text) <= max_len:
        raise ValueError(
            f"Название должно быть от {min_len} до {max_len} символов"
        )
    return text


def parse_size(raw: str) -> str:
    """Размер: до 30 символов, «-»/«—» означают «не указан»."""
    text = " ".join(str(raw if raw is not None else "").split())
    if text in _EMPTY_MARKS:
        return ""
    if len(text) > MAX_SIZE_LEN:
        raise ValueError(f"Размер должен быть до {MAX_SIZE_LEN} символов")
    return text
