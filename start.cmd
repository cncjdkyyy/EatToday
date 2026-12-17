@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title EatToday - http://127.0.0.1:8000
if not exist ".venv\Scripts\python.exe" (
  echo Missing Python environment. Open the original EatToday folder, or see README.md.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" -u launch.py
if errorlevel 1 pause
