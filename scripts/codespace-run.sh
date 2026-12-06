#!/usr/bin/env bash
# Автозапуск бота и Mini App внутри Codespaces.
# Вызывается из devcontainer.json (postStartCommand) или вручную:
#   bash scripts/codespace-run.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if pgrep -f "python run.py" >/dev/null 2>&1; then
    echo "TatuBot уже запущен"
    exit 0
fi

nohup python run.py > /tmp/tatubot.log 2>&1 &
sleep 3

if pgrep -f "python run.py" >/dev/null 2>&1; then
    echo "TatuBot запущен. Лог: /tmp/tatubot.log"
else
    echo "Не удалось запустить. Последние строки лога:"
    tail -n 30 /tmp/tatubot.log || true
    exit 1
fi
