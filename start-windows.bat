@echo off
REM Starts the API (:4000) and the web app (:3000) in two windows.
start "Nirman One - API" cmd /k "npm run dev"
start "Nirman One - Web" cmd /k "npm run dev -w @erp/web"
echo Both windows are starting. When the web window says "Ready", open http://localhost:3000
