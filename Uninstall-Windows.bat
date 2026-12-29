@echo off
chcp 65001 >nul
setlocal

echo ============================================================
echo   Antigravity Creative - Uninstaller (Windows)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 20+ is required in PATH to run the uninstaller.
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Install-Creative.ps1" -Uninstall %*
set "EXIT_CODE=%ERRORLEVEL%"

echo.
pause
exit /b %EXIT_CODE%
