"""Проверка подписи Telegram WebApp initData."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from urllib.parse import parse_qsl

MAX_AGE_SECONDS = 24 * 60 * 60


def validate_init_data(init_data: str | None, bot_token: str) -> dict | None:
    """Возвращает объект пользователя Telegram или None, если подпись неверна."""
    if not init_data:
        return None

    pairs = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = pairs.pop("hash", "")
    if not received_hash:
        return None

    data_check_string = "\n".join(f"{key}={pairs[key]}" for key in sorted(pairs))
    secret_key = hmac.new(
        b"WebAppData", bot_token.encode("utf-8"), hashlib.sha256
    ).digest()
    calculated = hmac.new(
        secret_key, data_check_string.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    if not hmac.compare_digest(calculated, received_hash):
        return None

    try:
        auth_date = int(pairs.get("auth_date", "0"))
    except ValueError:
        return None
    if auth_date and time.time() - auth_date > MAX_AGE_SECONDS:
        return None

    raw_user = pairs.get("user")
    if not raw_user:
        return None

    try:
        user = json.loads(raw_user)
    except json.JSONDecodeError:
        return None

    if not isinstance(user, dict) or "id" not in user:
        return None
    return user
