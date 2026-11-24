#Requires -Version 5.1
param(
    [int]$Port = 30165
)

$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path "frontend\dist\index.html")) {
        Write-Host "==> 首次启动，正在构建前端..."
        Push-Location "frontend"
        npm install
        npm run build
        Pop-Location
    }
    Write-Host "==> 启动 AGY Web: http://127.0.0.1:$Port"
    python -m uvicorn server.main:app --host 127.0.0.1 --port $Port
} finally {
    Pop-Location
}
