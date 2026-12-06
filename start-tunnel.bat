@echo off
title TatuBot Mini App - tunnel
cd /d "%~dp0"

if not exist "cloudflared.exe" (
  echo [ERROR] cloudflared.exe not found in this folder.
  pause
  exit /b 1
)

echo.
echo  Starting Cloudflare quick tunnel for http://localhost:8080
echo  VPN note: --protocol http2 is required behind Clash/VPN.
echo.
echo  1. Wait for the line:  https://....trycloudflare.com
echo  2. Copy that address
echo  3. Paste it into .env as WEBAPP_URL=...  (no trailing slash)
echo  4. Restart start-bot.bat
echo.
echo  Keep this window open while the app is in use. Stop: Ctrl+C
echo.

cloudflared.exe tunnel --url http://localhost:8080 --protocol http2 --no-autoupdate
echo.
pause
