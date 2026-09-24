@echo off
REM Convenience wrapper for scripts/dev.ps1 (double-clickable).
REM Usage: scripts\dev.cmd [-Port 8788] [-Background] [-SkipMigrate]
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev.ps1" %*
