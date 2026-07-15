@echo off
setlocal
title Hypergraph Converter Studio - llama.cpp Dashboard
cd /d "%~dp0"

echo llama.cpp and GGUF model weights are not bundled with this dashboard.
echo Start llama-server separately before testing the connector.
echo See MODEL_SETUP.md and run-llamacpp-server.example.bat.
echo.
echo Expected dashboard settings:
echo Provider: llama.cpp local server
echo Base URL: http://localhost:8080
echo Model: your served model name
echo.

where npm >nul 2>nul
if errorlevel 1 (
  echo npm was not found. Install Node.js and npm, then try again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dashboard dependencies...
  npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

echo Dashboard URL: http://localhost:5173
npm run dev -- --host 0.0.0.0
pause
endlocal
