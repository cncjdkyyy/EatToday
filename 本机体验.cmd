@echo off
cd /d "%~dp0"
set TEMP=%CD%\.local\experience\temp
set TMP=%TEMP%
set PYTHONUTF8=1
set PYTHONDONTWRITEBYTECODE=1
".venv\Scripts\python.exe" ".local\experience\start_preview.py"
if errorlevel 1 (
 pause
 exit /b 1
)
start "" "http://127.0.0.1:18920"
