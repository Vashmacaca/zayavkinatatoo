@echo off
title TatuBot Mini App - server
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] .venv not found. Install dependencies first:
  echo    python -m venv .venv
  echo    .venv\Scripts\python.exe -m pip install -r requirements.txt
  pause
  exit /b 1
)

echo Starting bot + Mini App server on http://localhost:8080
echo Keep this window open. Stop: Ctrl+C
echo.
".venv\Scripts\python.exe" run.py
echo.
pause
