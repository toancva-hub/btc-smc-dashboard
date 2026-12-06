@echo off
chcp 65001 >nul
setlocal
title BTC SMC Live Dashboard

cd /d "%~dp0backend"

:: Tim Python (uu tien py launcher hoac python trong PATH)
set "PY_CMD="
where py >nul 2>&1 && set "PY_CMD=py -3"
if not defined PY_CMD (
    where python >nul 2>&1 && set "PY_CMD=python"
)

if not defined PY_CMD (
    echo [LOI] Khong tim thay Python tren may!
    echo Hay tai Python 3.10+ tai https://www.python.org/downloads/
    echo (Nho tich chon "Add Python to PATH" khi cai dat)
    pause
    exit /b 1
)

:: Tao virtual env va cai thu vien (chi chay lan dau)
if not exist ".venv\Scripts\uvicorn.exe" (
    echo [1/2] Dang tao moi truong Python va cai thu vien smartmoneyconcepts...
    %PY_CMD% -m venv .venv
    .venv\Scripts\python.exe -m pip install --upgrade pip --quiet
    .venv\Scripts\pip.exe install -r requirements.txt
    if errorlevel 1 (
        echo [LOI] Cai thu vien that bai! Kiem tra ket noi mang va thu lai.
        pause
        exit /b 1
    )
)

echo [2/2] Dang khoi chay server tai http://localhost:8000 ...
echo (Dong cua so nay de tat server)
start "" http://localhost:8000
.venv\Scripts\uvicorn.exe main:app --host 127.0.0.1 --port 8000
pause
