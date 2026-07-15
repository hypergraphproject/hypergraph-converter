@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Hypergraph Converter Studio - Ollama Quick Start
cd /d "%~dp0"

rem Change this value to use another local/open-weight model.
set "MODEL_NAME=qwen2.5-coder:1.5b"

echo Checking Ollama...
where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama was not found.
  echo Install Ollama separately, then run setup-ollama-model.bat.
  echo See MODEL_SETUP.md for details.
  pause
  exit /b 1
)

echo Verifying the Ollama server...
ollama list >nul 2>nul
if errorlevel 1 (
  echo Ollama is not responding. Starting ollama serve in a minimized window...
  start "Ollama Server" /min ollama serve
  ping 127.0.0.1 -n 4 >nul
  ollama list >nul 2>nul
  if errorlevel 1 (
    echo Could not start or reach Ollama at http://localhost:11434.
    echo Start Ollama manually and try again.
    pause
    exit /b 1
  )
) else (
  echo Ollama is already responding.
)

ollama show "%MODEL_NAME%" >nul 2>nul
if errorlevel 1 (
  echo The model %MODEL_NAME% is not installed.
  set "PULL_MODEL="
  set /p "PULL_MODEL=Pull it now? [Y/n]: "
  if /I "!PULL_MODEL!"=="N" (
    echo No model was pulled. Run setup-ollama-model.bat when ready.
    pause
    exit /b 1
  )
  ollama pull "%MODEL_NAME%"
  if errorlevel 1 (
    echo The model pull failed. Review MODEL_SETUP.md and try again.
    pause
    exit /b 1
  )
)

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

echo.
echo Dashboard URL: http://localhost:5173
echo Ollama URL: http://localhost:11434
echo Provider: Ollama
echo Model: %MODEL_NAME%
echo.
npm run dev -- --host 0.0.0.0
pause
endlocal
