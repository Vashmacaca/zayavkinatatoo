"""Запуск Mini App-сервера и Telegram-бота в одном процессе."""

from __future__ import annotations

import logging

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.exceptions import TelegramUnauthorizedError
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import BotCommand
from aiohttp import web

from bot.config import config
from bot.database import Database
from bot.database.repositories.users import UserRepository
from bot.handlers import build_root_router
from bot.middlewares.throttle import ThrottleMiddleware
from bot.middlewares.user import UserMiddleware
from server.app import create_app

logger = logging.getLogger(__name__)


async def _setup_commands(bot: Bot) -> None:
    commands = [
        BotCommand(command="start", description="Открыть приложение"),
        BotCommand(command="help", description="Как записаться"),
    ]
    if config.admin_ids:
        commands.append(BotCommand(command="admin", description="Админ-панель"))
    await bot.set_my_commands(commands)


async def run() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%H:%M:%S",
    )
    logging.getLogger("aiogram.event").setLevel(logging.WARNING)

    bot = Bot(
        token=config.bot_token,
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )

    try:
        me = await bot.get_me()
    except TelegramUnauthorizedError as exc:
        raise RuntimeError(
            "Telegram не принял токен. Проверьте BOT_TOKEN в файле .env."
        ) from exc

    db = Database(config.db_path)
    await db.connect()
    logger.info("База данных: %s", config.db_path)

    dp = Dispatcher(storage=MemoryStorage())
    dp["db"] = db

    users = UserRepository(db)
    user_middleware = UserMiddleware(users)
    throttle = ThrottleMiddleware(rate=0.3)
    dp.message.outer_middleware(user_middleware)
    dp.callback_query.outer_middleware(user_middleware)
    dp.message.outer_middleware(throttle)
    dp.callback_query.outer_middleware(throttle)
    dp.include_router(build_root_router())

    app = create_app(db, bot)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, config.web_host, config.web_port)
    await site.start()

    await _setup_commands(bot)

    logger.info("Mini App слушает http://%s:%s", config.web_host, config.web_port)
    if not config.webapp_url:
        logger.warning(
            "WEBAPP_URL не задан — кнопка приложения не появится. "
            "Укажите публичный https-адрес (например, из cloudflared)."
        )

    logger.info(
        "Бот @%s запущен. Салон: %s. Часовой пояс: %s",
        me.username,
        config.salon_name,
        config.timezone,
    )

    try:
        await dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types())
    finally:
        await runner.cleanup()
        await db.close()
        await bot.session.close()
        logger.info("Остановлено, соединения закрыты")
