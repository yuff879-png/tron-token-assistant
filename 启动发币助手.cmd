@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先从 https://nodejs.org 安装 Node.js 20 或更新版本，再双击启动。
  pause
  exit /b 1
)
if not exist "node_modules\solc\wrapper.js" (
  echo 正在安装固定版本依赖，请稍候……
  call npm.cmd ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    echo 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)
node server.mjs --open
pause
