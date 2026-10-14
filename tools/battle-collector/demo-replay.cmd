@echo off
chcp 65001 >nul
cd /d "%~dp0"
"Replay\Zoo.Collector.Replay.exe" "fixtures\armor-combat.powerlog" --identity "fixtures\armor-combat.identity.json" --out "demo-output-%RANDOM%"
pause
