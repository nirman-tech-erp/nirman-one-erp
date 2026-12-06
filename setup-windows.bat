@echo off
REM One-time setup for Windows. Run from Command Prompt (not PowerShell) in this folder.
echo.
echo === Nirman One: first-time setup ===
echo.
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS from https://nodejs.org then open a NEW window. & exit /b 1)
if not exist .env (
  copy .env.example .env >nul
  echo Created .env - opening it. Replace YOURPASSWORD with your PostgreSQL password, save, close Notepad.
  notepad .env
)
echo Installing libraries (2-5 minutes)...
call npm install || exit /b 1
echo.
echo Checking everything...
call npm run doctor || exit /b 1
echo.
echo Building the database...
call npm run db:migrate || exit /b 1
echo.
echo All done. Start the app with:  start-windows.bat
