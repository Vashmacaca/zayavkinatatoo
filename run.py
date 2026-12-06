"""Точка входа: python run.py (Mini App + бот)."""

from __future__ import annotations

import asyncio


def _run() -> None:
    from bot.main import run

    asyncio.run(run())


if __name__ == "__main__":
    try:
        _run()
    except RuntimeError as exc:
        raise SystemExit(f"[TatuBot Mini App] {exc}")
    except (KeyboardInterrupt, SystemExit):
        print("\n[TatuBot Mini App] Остановлено.")
