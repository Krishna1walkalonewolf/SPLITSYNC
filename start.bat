@echo off
start "SPLITSYNC Backend" cmd /k "cd /d %~dp0backend && npm run dev"
start "SPLITSYNC Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"
