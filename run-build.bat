@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules" (
  echo [Hostlive] Installing dependencies...
  call npm ci
  if errorlevel 1 goto :fail
)

echo [Hostlive] Building production bundle...
call npm run build
if errorlevel 1 goto :fail

echo [Hostlive] Starting PRODUCTION server at http://localhost:3000 ...
call npm run start
set EXITCODE=%ERRORLEVEL%
if not "%EXITCODE%"=="0" pause
exit /b %EXITCODE%

:fail
echo.
echo [Hostlive] Failed. Make sure MySQL is running and .env.local is configured.
pause
exit /b 1
