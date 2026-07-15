import { extractFirstJsonObject } from "./modelResponseValidator.js";

export const LOCAL_MODEL_PROVIDERS = new Set([
  "none",
  "ollama",
  "llama-cpp",
  "openai-compatible-local",
]);

const REMOTE_BLOCK_MESSAGE = "This project is configured for local model use only. Remote model endpoints are disabled to avoid leaking uploaded data.";
const LLAMA_LIST_UNAVAILABLE = "The llama.cpp server responded, but model listing is not available. You can still enter the model name manually if your server supports chat completions.";
const MODEL_NOT_FOUND = "The server is reachable, but the selected model was not found. Pull/select a local model first.";
const LOCAL_MODEL_DISABLED = "Local model assist is disabled. Select Ollama or llama.cpp, start the local runtime, then test connection.";

function connectionFailureMessage(provider, baseUrl) {
  if (provider === "ollama") {
    return `Could not connect to Ollama at ${baseUrl}. Start Ollama or run setup-ollama-model, then try again.`;
  }
  if (provider === "llama-cpp") {
    return `Could not connect to llama.cpp at ${baseUrl}. Start llama-server with a GGUF model, then try again.`;
  }
  return `Could not connect to the local model server at ${baseUrl}. Start the local runtime, then try again.`;
}

function friendlyConnectionError(config, error) {
  const message = String(error?.message ?? "");
  if (error?.serverResponded
    || message.includes(REMOTE_BLOCK_MESSAGE)
    || message.includes("valid local model URL")
    || message.includes(MODEL_NOT_FOUND)) {
    return error;
  }
  return new Error(connectionFailureMessage(config.provider, config.baseUrl), { cause: error });
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return parts[0] === 10
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

export function validateLocalModelBaseUrl(baseUrl) {
  try {
    const url = new URL(String(baseUrl ?? "").trim());
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const localHost = hostname === "localhost"
      || hostname === "127.0.0.1"
      || hostname === "0.0.0.0"
      || hostname === "::1"
      || isPrivateIpv4(hostname);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !localHost) {
      return { ok: false, error: REMOTE_BLOCK_MESSAGE };
    }
    return { ok: true, url: url.toString().replace(/\/+$/, "") };
  } catch {
    return { ok: false, error: "Enter a valid local model URL such as http://localhost:8080." };
  }
}

function normalizedConfig(config) {
  if (!LOCAL_MODEL_PROVIDERS.has(config?.provider)) throw new Error("Choose a supported local model provider.");
  if (config.provider === "none") throw new Error(LOCAL_MODEL_DISABLED);
  const checked = validateLocalModelBaseUrl(config.baseUrl);
  if (!checked.ok) throw new Error(checked.error);
  return {
    provider: config.provider,
    baseUrl: checked.url,
    model: String(config.model ?? "").trim(),
    temperature: Math.max(0, Math.min(1, Number(config.temperature ?? 0.1))),
    timeoutMs: Math.max(1000, Math.min(120000, Number(config.timeoutMs ?? 60000))),
  };
}

async function fetchJson(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (error) {
      throw Object.assign(
        new Error(`Local model server returned non-JSON HTTP ${response.status}.`, { cause: error }),
        { status: response.status, serverResponded: true },
      );
    }
    if (!response.ok) {
      const detail = data?.error?.message ?? data?.error ?? data?.message ?? `HTTP ${response.status}`;
      throw Object.assign(
        new Error(`Local model request failed: ${detail}`),
        { status: response.status, serverResponded: true },
      );
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`Local model request timed out after ${timeoutMs} ms.`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function listModelDetails(config) {
  const safe = normalizedConfig(config);
  if (safe.provider === "ollama") {
    try {
      const data = await fetchJson(`${safe.baseUrl}/api/tags`, { method: "GET" }, safe.timeoutMs);
      return {
        models: (data.models ?? []).map(model => model.name ?? model.model).filter(Boolean),
        listingAvailable: true,
        message: "",
      };
    } catch (error) {
      throw friendlyConnectionError(safe, error);
    }
  }
  try {
    const data = await fetchJson(`${safe.baseUrl}/v1/models`, { method: "GET" }, safe.timeoutMs);
    return {
      models: (data.data ?? []).map(model => model.id).filter(Boolean),
      listingAvailable: true,
      message: "",
    };
  } catch (error) {
    if (safe.provider === "llama-cpp" && error?.serverResponded) {
      return { models: [], listingAvailable: false, message: LLAMA_LIST_UNAVAILABLE };
    }
    throw friendlyConnectionError(safe, error);
  }
}

export async function listLocalModels(config, { details = false } = {}) {
  const result = await listModelDetails(config);
  return details ? result : result.models;
}

function openAiCompatibleRequest(safe, model, messages) {
  return fetchJson(`${safe.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      temperature: safe.temperature,
      stream: false,
    }),
  }, safe.timeoutMs);
}

export async function testLocalModelConnection(config) {
  const safe = normalizedConfig(config);
  try {
    const listing = await listModelDetails(safe);
    if (safe.model && listing.listingAvailable && !listing.models.includes(safe.model)) {
      throw new Error(MODEL_NOT_FOUND);
    }
    if (safe.provider !== "llama-cpp") {
      return {
        ok: true,
        provider: safe.provider,
        modelCount: listing.models.length,
        models: listing.models,
        listingAvailable: listing.listingAvailable,
        generationTested: false,
        message: `Connected to the local ${safe.provider === "ollama" ? "Ollama" : "OpenAI-compatible"} server. Found ${listing.models.length} model${listing.models.length === 1 ? "" : "s"}.`,
      };
    }

    const testModel = safe.model || listing.models[0] || "";
    let generationTested = false;
    let generationStructured = false;
    if (testModel) {
      const data = await openAiCompatibleRequest(safe, testModel, [
        {
          role: "system",
          content: "Return only this JSON object with no markdown: {\"status\":\"ok\",\"provider\":\"llama.cpp\"}",
        },
        { role: "user", content: "Return the requested JSON health response." },
      ]);
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) throw new Error("The llama.cpp chat endpoint returned no content.");
      generationTested = true;
      generationStructured = Boolean(extractFirstJsonObject(content));
    }
    const listingNote = listing.listingAvailable
      ? `Found ${listing.models.length} model${listing.models.length === 1 ? "" : "s"}.`
      : listing.message;
    const chatNote = generationTested
      ? (generationStructured
        ? " The chat-completions JSON health check passed."
        : " The chat endpoint responded, but its health response was not structured JSON.")
      : " Enter the served model name to test chat completions.";
    return {
      ok: true,
      provider: safe.provider,
      modelCount: listing.models.length,
      models: listing.models,
      listingAvailable: listing.listingAvailable,
      generationTested,
      generationStructured,
      message: `Connected to the local llama.cpp server. ${listingNote}${chatNote}`,
    };
  } catch (error) {
    throw friendlyConnectionError(safe, error);
  }
}

export async function generateWithLocalModel(config, payload) {
  const safe = normalizedConfig(config);
  if (!safe.model) {
    if (safe.provider === "llama-cpp") {
      throw new Error("Please enter the local model name served by llama.cpp before generating parser code.");
    }
    throw new Error("Enter or select a local model name before generating.");
  }
  const messages = payload?.messages;
  if (!Array.isArray(messages) || !messages.length) throw new Error("The local model request is missing its bounded prompt.");

  try {
    if (safe.provider === "ollama") {
      const data = await fetchJson(`${safe.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: safe.model,
        messages,
        stream: false,
        format: payload?.responseSchema ?? "json",
        options: { temperature: payload?.responseSchema ? 0 : safe.temperature },
      }),
      }, safe.timeoutMs);
      const content = data?.message?.content;
      if (typeof content !== "string") throw new Error("Ollama returned no message content.");
      return content;
    }

    const data = await openAiCompatibleRequest(safe, safe.model, messages);
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new Error(safe.provider === "llama-cpp"
        ? "The llama.cpp server returned no chat-completion content."
        : "The local OpenAI-compatible server returned no message content.");
    }
    return content;
  } catch (error) {
    throw friendlyConnectionError(safe, error);
  }
}

export function defaultBaseUrlForProvider(provider) {
  if (provider === "ollama") return "http://localhost:11434";
  if (provider === "llama-cpp" || provider === "openai-compatible-local") return "http://localhost:8080";
  return "http://localhost:8080";
}

export {
  LLAMA_LIST_UNAVAILABLE,
  LOCAL_MODEL_DISABLED,
  MODEL_NOT_FOUND,
  REMOTE_BLOCK_MESSAGE,
};
