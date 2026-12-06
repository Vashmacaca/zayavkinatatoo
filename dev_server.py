"""Локальный сервер Mini App без запуска бота.

Нужен, чтобы посмотреть интерфейс в браузере:
    python dev_server.py
    http://localhost:8080

Включает DEV_MODE (API без Telegram) — только для разработки!
"""

from __future__ import annotations

import asyncio
import os

os.environ["DEV_MODE"] = "1"
os.environ.setdefault("DEV_USER_ID", "1")

from aiogram import Bot  # noqa: E402
from aiohttp import web  # noqa: E402

from bot.config import config  # noqa: E402
from bot.database import Database  # noqa: E402
from server.app import create_app  # noqa: E402


async def main() -> None:
    db = Database(config.db_path)
    await db.connect()

    bot = Bot(config.bot_token)
    app = create_app(db, bot)

    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, config.web_host, config.web_port).start()

    print(f"Mini App (dev): http://localhost:{config.web_port}")
    print("Telegram не нужен. Ctrl+C — остановить.")

    try:
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()
        await db.close()
        await bot.session.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
