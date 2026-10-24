@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0..\..\..\.."
if not exist "tools\formal-beta\restart.ps1" (
  echo Workspace server files were not found. Keep this script in the workspace dist folder.
  pause
  exit /b 1
)
where pwsh.exe >nul 2>&1
if errorlevel 1 (
  echo PowerShell 7 is required. Please install it and try again.
  pause
  exit /b 1
)
pwsh.exe -NoProfile -File "tools\formal-beta\restart.ps1" -WebsitePort 4175 -PlatformPort 4182
if errorlevel 1 (
  echo Formal server startup failed. Check the error above and data/formal-beta/service-error.log.
  pause
  exit /b 1
)
echo.
echo Formal tournament: http://127.0.0.1:4175/tournament.html
echo Public tournament: https://test.pinkyudeer.asia/tournament.html
echo The server runs in the background. Port 4173 is protected by the restart checks.
pause
exit /b 0
