@echo off
setlocal
cd /d "%~dp0\..\.."
if not exist "tools\zoo-platform\artifacts\dist\Zoo.exe" (
  echo Build the workspace client first: powershell -File tools/live-test/build-client.ps1
  pause
  exit /b 1
)
powershell -NoProfile -WindowStyle Hidden -File "tools\live-test\start.ps1"
if errorlevel 1 exit /b 1
start "" "tools\zoo-platform\artifacts\dist\Zoo.exe"
