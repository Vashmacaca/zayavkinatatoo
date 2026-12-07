# Full project check before push.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\check.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$failed = 0

Write-Host "== pyflakes ==" -ForegroundColor Cyan
python -m pyflakes bot server tests
if ($LASTEXITCODE -ne 0) { $failed++ }

Write-Host "== API tests ==" -ForegroundColor Cyan
python tests\api_test.py
if ($LASTEXITCODE -ne 0) { $failed++ }

Write-Host "== smoke tests ==" -ForegroundColor Cyan
python tests\smoke_test.py
if ($LASTEXITCODE -ne 0) { $failed++ }

Write-Host "== race tests ==" -ForegroundColor Cyan
python tests\race_test.py
if ($LASTEXITCODE -ne 0) { $failed++ }

Write-Host "== JS syntax ==" -ForegroundColor Cyan
foreach ($file in @("webapp\app.js", "webapp\admin.js", "webapp\artist.js")) {
    node --check $file
    if ($LASTEXITCODE -ne 0) { $failed++; Write-Host "  $file - FAILED" -ForegroundColor Red }
    else { Write-Host "  $file - ok" -ForegroundColor Green }
}

Write-Host "== imports ==" -ForegroundColor Cyan
python -c "import bot.main, server.app; print('imports ok')"
if ($LASTEXITCODE -ne 0) { $failed++ }

if ($failed -eq 0) {
    Write-Host "ALL GREEN" -ForegroundColor Green
} else {
    Write-Host "FAILED CHECKS: $failed" -ForegroundColor Red
    exit 1
}