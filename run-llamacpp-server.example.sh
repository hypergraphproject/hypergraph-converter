#!/usr/bin/env bash
# Example only. llama.cpp and model weights are not bundled with this project.
echo "This is an example launcher. Edit LLAMA_SERVER_PATH and MODEL_PATH first."
echo "It is not used by Hypergraph Converter Studio automatically."
LLAMA_SERVER_PATH="/path/to/llama-server"
MODEL_PATH="/path/to/model.gguf"
"$LLAMA_SERVER_PATH" -m "$MODEL_PATH" --host 127.0.0.1 --port 8080 --ctx-size 8192
