@echo off
setlocal
if not "%~2"=="" goto usage
if "%~1"=="" goto apply
if /I "%~1"=="--dry-run" goto preview
goto usage

:preview
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\maintenance\clean-obsolete-files.ps1" -DryRun
exit /b %errorlevel%

:apply
echo Cleaning the explicit obsolete-file list in this workspace only.
echo No processes will be stopped. No commit or push will be performed.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\maintenance\clean-obsolete-files.ps1"
set "cleanupResult=%errorlevel%"
if not "%cleanupResult%"=="0" echo Cleanup incomplete. See the error and report; close any app using an old build, then retry.
if "%cleanupResult%"=="0" echo Done. Tell Codex to verify the report before committing and pushing.
pause
exit /b %cleanupResult%

:usage
echo Usage: Cleanup-Old-Files.bat [--dry-run]
exit /b 2
