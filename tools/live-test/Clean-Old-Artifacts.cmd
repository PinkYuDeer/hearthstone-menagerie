@echo off
powershell -NoProfile -File "%~dp0Clean-Old-Artifacts.ps1"
if errorlevel 1 (
  echo Cleanup stopped. Close the old app and check the error above.
  pause
  exit /b 1
)
echo Done. dist is the current app; release is reserved for later.
pause
