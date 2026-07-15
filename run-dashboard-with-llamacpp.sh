#!/usr/bin/env bash
# Dashboard launcher only. Start your external llama.cpp server separately.
set -u

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

echo "llama.cpp and GGUF model weights are not bundled with this dashboard."
echo "Start llama-server separately before testing the connector."
echo "See MODEL_SETUP.md and run-llamacpp-server.example.sh."
echo
echo "Expected dashboard settings:"
echo "Provider: llama.cpp local server"
echo "Base URL: http://localhost:8080"
echo "Model: your served model name"
echo

if ! command -v npm >/dev/null 2>&1; then
  echo "npm was not found. Install Node.js and npm, then try again."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dashboard dependencies..."
  npm install || exit 1
fi

echo "Dashboard URL: http://localhost:5173"
exec npm run dev -- --host 0.0.0.0
