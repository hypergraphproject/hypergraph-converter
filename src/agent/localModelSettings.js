export const DEFAULT_LOCAL_MODEL_CONFIG = {
  provider: "none",
  baseUrl: "http://localhost:8080",
  model: "",
  timeoutMs: 60000,
  temperature: 0.1,
  maxPreviewFiles: 10,
  maxPreviewLinesPerFile: 50,
};
export const RECOMMENDED_OLLAMA_MODEL = "qwen2.5-coder:1.5b";
export const LOCAL_MODEL_DISABLED_MESSAGE = "Local model assist is disabled. Select Ollama or llama.cpp, start the local runtime, then test connection.";

const STORAGE_KEY = "hypergraph-local-model-settings";

export function isEmptyOrPlaceholderModel(model) {
  const normalized = String(model ?? "").trim().toLowerCase();
  return !normalized || ["user-selected local model", "model name", "your model"].includes(normalized);
}

export function loadLocalModelConfig() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!stored || typeof stored !== "object") return DEFAULT_LOCAL_MODEL_CONFIG;
    return {
      provider: ["none", "ollama", "llama-cpp", "openai-compatible-local"].includes(stored.provider) ? stored.provider : "none",
      baseUrl: String(stored.baseUrl ?? "http://localhost:8080"),
      model: String(stored.model ?? ""),
      timeoutMs: Number(stored.timeoutMs ?? 60000),
      temperature: Number(stored.temperature ?? 0.1),
      maxPreviewFiles: Number(stored.maxPreviewFiles ?? 10),
      maxPreviewLinesPerFile: Number(stored.maxPreviewLinesPerFile ?? 50),
    };
  } catch {
    return DEFAULT_LOCAL_MODEL_CONFIG;
  }
}

export function saveLocalModelConfig(config) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Storage can fail (private browsing, quota); settings simply won't persist.
  }
}
