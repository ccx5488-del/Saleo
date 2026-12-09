@echo off
setlocal
cd /d "%~dp0"
where bun >nul 2>nul
if errorlevel 1 (
  echo Bun is not installed or is not in PATH.
  echo Install Bun, then run this file again.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-saleo-windows.ps1"
if errorlevel 1 pause
endlocal
