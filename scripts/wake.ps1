# Будит Codespace с ботом, делает порт публичным и проверяет приложение.
# Запуск: powershell -ExecutionPolicy Bypass -File scripts\wake.ps1
#
# После каждого пробуждения Codespaces сбрасывает видимость порта на private,
# поэтому скрипт заново выставляет public — иначе Telegram увидит страницу входа GitHub.

param(
    [string]$Name = "tatubot-69gxq6gq6rq4hx4x9"
)

$ErrorActionPreference = "Stop"
$gh = Join-Path (Split-Path $PSScriptRoot -Parent) "tools\gh\bin\gh.exe"
$url = "https://$Name-8080.app.github.dev"

if (-not (Test-Path $gh)) {
    Write-Host "Не найден GitHub CLI: $gh" -ForegroundColor Red
    exit 1
}

Write-Host "Проверяю состояние Codespace..." -ForegroundColor Cyan
$state = & $gh api "user/codespaces/$Name" --jq ".state" 2>$null

if ($state -ne "Available") {
    Write-Host "Состояние: $state — запускаю..." -ForegroundColor Yellow
    & $gh api -X POST "user/codespaces/$Name/start" --jq ".state" | Out-Null
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Seconds 10
        $state = & $gh api "user/codespaces/$Name" --jq ".state" 2>$null
        Write-Host ("  {0} ({1}/{2})" -f $state, ($i + 1), 40)
        if ($state -eq "Available") { break }
    }
} else {
    Write-Host "Уже работает." -ForegroundColor Green
}

if ($state -ne "Available") {
    Write-Host "Не дождался запуска. Попробуйте позже." -ForegroundColor Red
    exit 1
}

Write-Host "Делаю порт 8080 публичным..." -ForegroundColor Cyan
& $gh codespace ports visibility 8080:public -c $Name 2>&1 | Out-Null
Start-Sleep -Seconds 4

Write-Host "Проверяю бота внутри..." -ForegroundColor Cyan
& $gh codespace ssh -c $Name -- "pgrep -f 'python run.py' >/dev/null && echo BOT_OK || (cd /workspaces/zayavkinatatoo && bash scripts/codespace-run.sh)" 2>&1

Write-Host "Проверяю публичный адрес..." -ForegroundColor Cyan
$rootCode = curl.exe -s -o NUL -w "%{http_code}" --max-time 60 "$url/"
if ($rootCode -eq "200") {
    Write-Host "Готово: $url" -ForegroundColor Green
    Write-Host "Откройте бота в Telegram и нажмите /start." -ForegroundColor Green
} else {
    Write-Host "Приложение ответило HTTP $rootCode — проверьте логи Codespace." -ForegroundColor Yellow
    exit 1
}
