@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [错误] 没有找到 Node.js。请先安装 Node.js 20 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\pg\package.json" (
  echo.
  echo 首次运行，正在安装运行依赖...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo.
echo 正在启动 赣象卫士 · 气象灾害科普智能问答助手
echo 请用浏览器打开：http://127.0.0.1:8787
echo 保持这个窗口开着；要停止服务，请按 Ctrl+C。
echo.

node server.js
if errorlevel 1 (
  echo.
  echo 启动失败。如果上面提示端口被占用，说明服务已经在运行，直接刷新浏览器即可。
  echo 否则请把上方报错截图，不要截图 .env 文件。
  echo.
  pause
)
