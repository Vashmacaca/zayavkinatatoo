@echo off
chcp 65001 >nul
title TatuBot
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python not found.
  echo Install Python 3.10+ from https://www.python.org/downloads/
  echo During setup check "Add Python to PATH".
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo [1/3] Creating virtual environment...
  python -m venv .venv
  if errorlevel 1 goto fail
  echo [2/3] Installing dependencies, it takes a minute...
  ".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto fail
) else (
  echo [1/3] Environment is ready.
)

if not exist ".env" (
  echo [3/3] First run: creating .env from template...
  copy ".env.example" ".env" >nul
  echo.
  echo ============================================================
  echo  Notepad will open the .env file now.
  echo  1. Paste BOT_TOKEN from @BotFather
  echo  2. Paste your ID from @userinfobot into ADMIN_IDS
  echo  3. Save the file, close Notepad
  echo  4. Run start.bat again
  echo ============================================================
  echo.
  notepad .env
  pause
  exit /b 0
)

echo.
echo Starting bot. To stop press Ctrl+C.
echo.
".venv\Scripts\python.exe" run.py
echo.
echo Bot stopped.
pause
exit /b 0

:fail
echo.
echo [ERROR] Could not install dependencies.
echo Check your internet connection and run start.bat again.
pause
exit /b 1
