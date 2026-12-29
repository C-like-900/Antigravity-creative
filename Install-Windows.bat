@echo off
chcp 65001 >nul
setlocal

echo ============================================================
echo   Antigravity Creative - Installer (Windows)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 20+ is required and was not found in PATH.
  echo Download Node.js LTS from: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Install-Creative.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if "%EXIT_CODE%"=="0" (
  echo Installation finished successfully.
) else (
  echo Installation failed with exit code %EXIT_CODE%.
)
pause
exit /b %EXIT_CODE%
