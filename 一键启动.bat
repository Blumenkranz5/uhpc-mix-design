@echo off
title UHPC Mix Design Launcher
cd /d "%~dp0"

echo ======================================================
echo   UHPC Mix Design 3D System - Offline Launcher
echo ======================================================
echo.

if exist "%~dp0runtime\node.exe" goto USE_BUNDLED_NODE
where node >nul 2>&1
if %errorlevel%==0 goto USE_SYSTEM_NODE
goto USE_POWERSHELL

:USE_BUNDLED_NODE
echo [Mode] Using bundled Node runtime...
"%~dp0runtime\node.exe" "%~dp0serve.js" --open
goto CHECK_ERR

:USE_SYSTEM_NODE
echo [Mode] Using system Node.js...
node "%~dp0serve.js" --open
goto CHECK_ERR

:USE_POWERSHELL
echo [Mode] Zero-dependency Windows PowerShell HTTP server...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\offline_server.ps1"
goto CHECK_ERR

:CHECK_ERR
if errorlevel 1 (
  echo.
  echo [Error] Server exited unexpectedly.
  pause
)
