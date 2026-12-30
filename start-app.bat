@echo off
setlocal
cd /d "%~dp0"
title Appraisal System - Local Server
echo ==========================================
echo    APPRAISAL SYSTEM - LOCAL DEPLOYMENT
echo ==========================================
echo.
echo [1/4] Checking environment...

where node >nul 2>nul
if errorlevel 1 (
    echo [!] Node.js is not installed or not found in PATH.
    echo [!] Please install Node.js from https://nodejs.org
    echo [!] Then restart this script.
    pause
    exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
    echo [!] npm is not installed or not found in PATH.
    echo [!] Please reinstall Node.js and ensure npm is included.
    pause
    exit /b 1
)

if not exist package.json (
    echo [!] package.json was not found in the current folder.
    echo [!] Please run this script from the app root folder.
    pause
    exit /b 1
)

echo [2/4] Verifying dependencies...
if not exist node_modules ( 
    echo [!] First time setup: Installing dependencies...
    call npm install
    if errorlevel 1 (
        echo [!] Dependency installation failed.
        pause
        exit /b 1
    )
) else if not exist node_modules\.bin\tsx (
    echo [!] Required CLI dependency 'tsx' is missing.
    echo [!] Reinstalling dependencies...
    call npm install
    if errorlevel 1 (
        echo [!] Dependency installation failed.
        pause
        exit /b 1
    )
) else (
    echo [!] Dependencies are present.
)

echo [3/4] Checking port availability (prefer localhost:3000)...
set PORT=3000
set HMR_PORT=24678

rem If something is LISTENING on 3000, offer to kill it. Otherwise proceed.
netstat -aon | findstr LISTENING | findstr ":3000" >nul 2>&1
if %errorlevel%==0 (
    for /f "tokens=5" %%A in ('netstat -aon ^| findstr LISTENING ^| findstr ":3000"') do set "PID=%%A"
    for /f "usebackq tokens=* delims=" %%N in (`tasklist /FI "PID eq %PID%" /NH`) do set "PID_LINE=%%N"
    echo [!] PORT 3000 is in use by PID %PID%: %PID_LINE%
    echo.
    choice /M "Kill process %PID% and free port 3000?"
    if errorlevel 2 (
        echo User chose not to kill; falling back to probe range 3001-3015.
        call :FindFreePort PORT 3001 3015
        if errorlevel 1 (
            echo [!] No free application port found in 3001-3015.
            pause
            exit /b 1
        )
    ) else (
        taskkill /PID %PID% /F >nul 2>&1
        if errorlevel 0 (
            echo [*] Killed process %PID%; using PORT=3000
        ) else (
            echo [!] Failed to kill process %PID%; falling back to probe range.
            call :FindFreePort PORT 3001 3015
            if errorlevel 1 (
                echo [!] No free application port found in 3001-3015.
                pause
                exit /b 1
            )
        )
    )
) else (
    rem Port 3000 appears free; use it
)

rem Check HMR port but don't fail startup if occupied
netstat -aon | findstr LISTENING | findstr ":%HMR_PORT%" >nul 2>&1
if %errorlevel%==0 (
    echo [!] HMR port %HMR_PORT% is in use; HMR will be disabled.
    set "HMR_PORT=0"
)
call :FindFreePort HMR_PORT 24678 24878
if errorlevel 1 (
    echo [!] No free HMR port found in 24678-24878.
    echo [!] Proceeding with HMR disabled; you can enable HMR later by setting HMR_PORT.
    set "HMR_PORT=0"
)

echo [4/4] Starting Server on http://localhost:%PORT% (HMR port: %HMR_PORT%)
echo.
echo NOTE: Others can access using your IP address.
echo To find your IP, open another terminal and type 'ipconfig'
echo.
set "PORT=%PORT%"
set "HMR_PORT=%HMR_PORT%"
call npm run dev
set "SERVER_EXIT_CODE=%ERRORLEVEL%"
if %SERVER_EXIT_CODE% neq 0 (
    echo.
    echo [!] Server crashed or failed to start.
    echo [!] Check the errors above.
    pause
    exit /b %SERVER_EXIT_CODE%
)

goto :eof

:FindFreePort
setlocal EnableDelayedExpansion
set "varName=%~1"
set /a start=%~2
set /a end=%~3
set "freePort="
for /l %%P in (%start%,1,%end%) do (
    powershell -NoProfile -Command "try { $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, %%P); $listener.Start(); $listener.Stop(); exit 0 } catch { exit 1 }" >nul 2>&1
    if errorlevel 0 (
        set "freePort=%%P"
        goto :breakPort
    )
)
:breakPort
endlocal & set "%varName%=%freePort%"
if defined freePort (
    exit /b 0
)
exit /b 1

echo.
echo [4/4] Server process ended.
pause
endlocal
