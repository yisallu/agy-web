#Requires -Version 5.1
<#
.SYNOPSIS
    启动或停止 AGY Web 本地电脑直连节点（零上传，网页端直接秒开 C:\ D:\ E:\ 目录树并远程编程）。
.PARAMETER Url
    远端 WebSocket 地址，默认 wss://pov.sysmeng.com/ws/node
.PARAMETER Token
    远端 AGY Web 访问密码（首次传入会自动保存到 .agy-node-token，后续直接运行即可）
.PARAMETER Background
    在后台静默运行（无弹窗，日志写入 ~/.agy-web/local-agent.log）
.PARAMETER Stop
    停止后台运行中的本地直连节点
#>
param(
    [string]$Url = "wss://pov.sysmeng.com/ws/node",
    [string]$Token = "",
    [switch]$Background,
    [switch]$Stop
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$tokenFile = Join-Path $root ".agy-node-token"

# Stop any existing local_agent.py processes first
Get-CimInstance Win32_Process -Filter "Name like 'python%' and CommandLine like '%local_agent.py%'" -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($Stop) {
    Write-Host "已停止本地直连节点。" -ForegroundColor Yellow
    exit 0
}

if ($Token) {
    [System.IO.File]::WriteAllText($tokenFile, $Token.Trim(), (New-Object System.Text.UTF8Encoding($false)))
}

if (-not (Test-Path $tokenFile) -and -not $env:AGY_NODE_TOKEN) {
    Write-Host "首次启动需要输入 https://pov.sysmeng.com/ 的登录密码（将保存至 .agy-node-token，不会提交 Git）：" -ForegroundColor Cyan
    $pw = Read-Host -Prompt "密码"
    if ($pw) {
        [System.IO.File]::WriteAllText($tokenFile, $pw.Trim(), (New-Object System.Text.UTF8Encoding($false)))
    }
}

$py = (Get-Command python -ErrorAction Stop).Source
$agent = Join-Path $root "local_agent.py"

if ($Background) {
    $pyw = Join-Path (Split-Path $py -Parent) "pythonw.exe"
    $exe = if (Test-Path $pyw) { $pyw } else { $py }
    Start-Process -FilePath $exe -ArgumentList @($agent, "--url", $Url) -WorkingDirectory $root -WindowStyle Hidden
    Write-Host "已后台启动本地直连节点 -> $Url" -ForegroundColor Green
} else {
    Write-Host "正在启动 AGY Web 本地直连节点 -> $Url (Ctrl+C 停止)" -ForegroundColor Cyan
    & $py $agent --url $Url
}
