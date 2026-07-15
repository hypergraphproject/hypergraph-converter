@echo off
title llama.cpp Local Server Example
cd /d "%~dp0"
echo This is an example launcher. Edit LLAMA_SERVER_PATH and MODEL_PATH first.
echo It is not used by Hypergraph Converter Studio automatically.
echo.
set LLAMA_SERVER_PATH=C:\path\to\llama-server.exe
set MODEL_PATH=C:\path\to\model.gguf
"%LLAMA_SERVER_PATH%" -m "%MODEL_PATH%" --host 127.0.0.1 --port 8080 --ctx-size 8192
pause
