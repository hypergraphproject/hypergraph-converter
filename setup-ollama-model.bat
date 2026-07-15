@echo off
setlocal
title Hypergraph Converter Studio - Setup Ollama Model
cd /d "%~dp0"

rem Change this value to use a different locally available model.
set "MODEL_NAME=qwen2.5-coder:1.5b"

echo Checking Ollama...
where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama was not found.
  echo Install Ollama first, then run this script again.
  echo See MODEL_SETUP.md for details.
  pause
  exit /b 1
)

echo Checking local model: %MODEL_NAME%
ollama show "%MODEL_NAME%" >nul 2>nul
if not errorlevel 1 (
  echo The model is already available locally.
  goto :done
)

echo Pulling local model: %MODEL_NAME%
ollama pull "%MODEL_NAME%"
if errorlevel 1 (
  echo.
  echo The model pull failed. Confirm that the Ollama server is running and review MODEL_SETUP.md.
  pause
  exit /b 1
)

:done
echo.
echo Done. In the dashboard use:
echo Provider: Ollama
echo Base URL: http://localhost:11434
echo Model: %MODEL_NAME%
pause
endlocal
