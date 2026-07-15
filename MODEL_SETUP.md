# Local model setup

## Local model setup overview

Hypergraph Converter Studio works in two modes:

1. **Deterministic agent only:** no model runtime is required. All route selection, graph parsing, confirmations, visualizations, and exports remain available.
2. **Optional local-model assist:** an external Ollama or llama.cpp runtime proposes a structured DatasetMappingSpec from bounded active-batch previews. The app validates that mapping and generates parser code deterministically.

The local model is an assistant, not the application controller. The deterministic agent and existing safety checks remain authoritative.

## What is bundled and what is not bundled

The dashboard ZIP includes the React/Vite source, deterministic agent, local connector, validation logic, setup helpers, and example launchers.

It does **not** include:

- Model weights or GGUF files.
- Ollama or llama.cpp executables.
- A cloud API, API key, or paid model service.
- An automatic background download.

The model must run outside the React app through a local runtime. Browsers cannot safely or reliably launch arbitrary local executables, so runtime installation and startup happen through user-invoked scripts or a separate terminal.

## Recommended path: Ollama quick start

Ollama is the easiest first option.

1. Install Ollama separately for your operating system.
2. From this project folder, run one of:

   - Windows: double-click `setup-ollama-model.bat`
   - Linux, WSL, or macOS: `bash setup-ollama-model.sh`

3. The setup helper checks for Ollama and pulls `qwen2.5-coder:1.5b` if it is missing.
4. Start both the local runtime and dashboard with:

   - Windows: `run-with-ollama.bat`
   - Linux, WSL, or macOS: `bash run-with-ollama.sh`

5. In Local Model Assist, use:

   ```text
   Provider: Ollama
   Base URL: http://localhost:11434
   Model: qwen2.5-coder:1.5b
   ```

6. Click **Test connection**, upload a file batch, and select **Generate mapping spec**. Review it, then generate the parser from the validated mapping.

The model name is an editable variable near the top of each setup script. The scripts only pull a model when you explicitly run them; the dashboard never pulls a model during startup.

## Advanced path: llama.cpp server

Use this path if you already have a `llama-server` executable and a compatible GGUF model.

1. Install or build llama.cpp separately.
2. Obtain a compatible GGUF model and verify its license.
3. Edit the placeholder paths in:

   - `run-llamacpp-server.example.bat`
   - `run-llamacpp-server.example.sh`

4. Start that example script or run `llama-server` yourself.
5. Start the dashboard with:

   - `run-dashboard-with-llamacpp.bat`
   - `bash run-dashboard-with-llamacpp.sh`

6. In Local Model Assist, use:

   ```text
   Provider: llama.cpp local server
   Base URL: http://localhost:8080
   Model: the name accepted by your server
   ```

The dashboard launchers do not start llama.cpp, download GGUF files, or guess an executable path. The server and weights remain external.

## Choosing a model

The recommended quick-start value is `qwen2.5-coder:1.5b`, but it is not the only supported model. Smaller alternatives may include `qwen2.5-coder:0.5b`; users with more memory may try `qwen2.5-coder:3b`.

Examples of free downloadable local/open-weight code-capable models include Qwen coder family, DeepSeek coder family, CodeLlama family, and Mistral-family code-capable models. Always verify the model license before redistribution, publication, or commercial use. The project does not claim that every example is fully open-source.

## Hardware expectations

Small models such as 0.5B–1.5B are easier to run on ordinary laptops. Larger models such as 7B+ may be slower or may require more RAM or VRAM. Start with a smaller model to verify the workflow. Speed, memory use, and parser quality vary by hardware, quantization, context size, and model.

## How the dashboard connects

The browser connects to the configured local/private address:

- Ollama: `http://localhost:11434`
- llama.cpp: `http://localhost:8080`

Only localhost, loopback, and private `10.x.x.x`, `172.16.x.x`–`172.31.x.x`, and `192.168.x.x` addresses are accepted. Public endpoints are blocked.

For a model request, the prompt builder includes bounded previews from the active upload batch only. It does not include previous batches, unrelated chat history, graph exports, or full uploaded files by default.

## Privacy and safety

- The app does not send files to cloud APIs.
- Full uploaded files are excluded from model prompts.
- Model responses must pass DatasetMappingSpec, active-file, role, column, join, and expected-output validation.
- Small local models are used primarily for mapping/spec inference; the app generates parser JavaScript from a validated mapping.
- Generated `parserCode` is scanned for unsafe browser, network, storage, worker, dynamic-evaluation, and infinite-loop patterns.
- Accepted code is inserted into Custom Parser Studio but is not run automatically.
- Running parser code requires confirmation and uses the timed Web Worker sandbox.
- Parser output is normalized and checked for suspicious results.
- Applying parsed results to the graph requires a separate confirmation.
- Stale confirmations expire if the batch, parser, result, or graph changes.
- Training exports omit full files unless the user explicitly enables and confirms their inclusion.

## Troubleshooting

### Local connection failed or Failed to fetch

Confirm that the selected runtime is running, the port matches the provider, and the browser can reach the configured local address. Use **Test connection** again after starting the runtime.

### Ollama not found

Install Ollama separately and ensure the `ollama` command is on `PATH`. Open a new terminal after installation, then rerun `setup-ollama-model`.

### Ollama server not running

Launch the Ollama application, run `ollama serve`, or use `run-with-ollama`. The quick-start script treats an already-running server as success.

### Model not pulled

Run `setup-ollama-model`, or use `ollama pull MODEL_NAME` manually. Ensure the dashboard model field exactly matches a name shown by `ollama list`.

### llama.cpp server not running

Edit and run the example launcher, or start `llama-server` manually with a GGUF model. The dashboard cannot launch it from browser code.

### Wrong port

Use port `11434` for the default Ollama setup and `8080` for the provided llama.cpp examples. If your runtime uses another local port, update the Base URL.

### Remote URL blocked

This build intentionally rejects public hostnames and public IP addresses. Use a localhost, loopback, or private-network URL.

### Model returned invalid JSON

v6 first creates a deterministic draft and asks the model only to refine it. Invalid mapping JSON or schema is retried up to two times, then safe auto-repair runs. If refinement still fails, a valid deterministic draft remains available; no parser is inserted or run automatically.

### Generated parser code blocked as unsafe

Review the reported pattern. Model-generated code cannot use DOM, browser storage, network APIs, nested workers, dynamic evaluation, or obvious infinite loops.

### Parser inserted but not run automatically

This is intentional. Review the parser in Custom Parser Studio, request **Run my custom parser**, and confirm the action. Applying the validated result requires another confirmation.

## Future fine-tuning path

The primary **Export fine-tuning example** action records bounded previews, intent, deterministic draft, raw model refinement, repaired mapping, severity report, selected parser mapping, derived parser, run statistics, expected-output comparison, and feedback. v6 exports include `setupVersion: "v6-premapping-repair"`. Multiple collected examples can be exported as JSONL.

Full file contents remain excluded by default. If collecting examples for future fine-tuning, review data ownership, privacy, model licenses, and redistribution rights before using or publishing a dataset.
