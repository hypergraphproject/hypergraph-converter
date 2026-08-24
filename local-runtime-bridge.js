#!/usr/bin/env node
import http from "node:http";
import { URL } from "node:url";

const BRIDGE_HOST = process.env.HYPERGRAPH_BRIDGE_HOST || "127.0.0.1";
const BRIDGE_PORT = Number(process.env.HYPERGRAPH_BRIDGE_PORT || 8787);
const MAX_BODY_BYTES = Number(process.env.HYPERGRAPH_BRIDGE_MAX_BODY_BYTES || 5 * 1024 * 1024);
const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";

// Edit this list or set HYPERGRAPH_BRIDGE_ORIGINS to a comma-separated list.
export const ALLOWED_ORIGINS = (process.env.HYPERGRAPH_BRIDGE_ORIGINS
  ? process.env.HYPERGRAPH_BRIDGE_ORIGINS.split(",")
  : [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://hypergraphproject.github.io",
  ])
  .map(origin => origin.trim())
  .filter(Boolean);

const ROUTES = new Map([
  ["GET /ollama/api/tags", { path: "/api/tags" }],
  ["POST /ollama/api/chat", { path: "/api/chat" }],
]);

function normalizeHost(hostname) {
  return String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
}

function isPrivateIpv4(hostname) {
  const parts = normalizeHost(hostname).split(".").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return parts[0] === 10
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

function isAllowedOllamaTarget(baseUrl) {
  try {
    const url = new URL(baseUrl);
    const host = normalizeHost(url.hostname);
    return ["http:", "https:"].includes(url.protocol)
      && !url.username
      && !url.password
      && (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "::1" || isPrivateIpv4(host));
  } catch {
    return false;
  }
}

if (!isAllowedOllamaTarget(OLLAMA_BASE_URL)) {
  console.error(`[bridge] Refusing public or invalid Ollama target: ${OLLAMA_BASE_URL}`);
  process.exit(1);
}

function corsHeaders(origin, requestHeaders = "") {
  const headers = {
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": requestHeaders || "content-type",
    "Access-Control-Max-Age": "600",
    "Access-Control-Allow-Private-Network": "true",
    Vary: "Origin",
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function targetUrl(route) {
  const base = new URL(OLLAMA_BASE_URL);
  base.pathname = route.path;
  base.search = "";
  return base.toString();
}

async function proxyRequest(req, res, route, cors) {
  const body = req.method === "POST" ? await readBody(req) : undefined;
  const url = targetUrl(route);
  console.log(`[bridge] ${new Date().toISOString()} ${req.method} ${new URL(req.url, "http://bridge.local").pathname} -> ollama${route.path}`);
  try {
    const response = await fetch(url, {
      method: req.method,
      headers: {
        "Content-Type": req.headers["content-type"] || "application/json",
        Accept: "application/json",
      },
      body,
    });
    const responseBody = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, {
      ...cors,
      "Content-Type": response.headers.get("content-type") || "application/json; charset=utf-8",
    });
    res.end(responseBody);
  } catch (error) {
    sendJson(res, 502, {
      ok: false,
      error: "bridge_runtime_unreachable",
      message: `The bridge is running, but it could not reach Ollama at ${OLLAMA_BASE_URL}.`,
      detail: error instanceof Error ? error.message : String(error),
    }, cors);
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || "";
  const cors = corsHeaders(origin, req.headers["access-control-request-headers"]);
  const originAllowed = !origin || ALLOWED_ORIGINS.includes(origin);
  const parsed = new URL(req.url, "http://bridge.local");

  if (req.method === "OPTIONS") {
    if (!originAllowed) {
      sendJson(res, 403, { ok: false, error: "origin_not_allowed", allowedOrigins: ALLOWED_ORIGINS }, cors);
      return;
    }
    res.writeHead(204, cors);
    res.end();
    return;
  }

  if (!originAllowed) {
    sendJson(res, 403, { ok: false, error: "origin_not_allowed", allowedOrigins: ALLOWED_ORIGINS }, cors);
    return;
  }

  if (req.method === "GET" && parsed.pathname === "/health") {
    sendJson(res, 200, {
      ok: true,
      service: "hypergraph-ollama-bridge",
      bind: `${BRIDGE_HOST}:${BRIDGE_PORT}`,
      ollamaBaseUrl: OLLAMA_BASE_URL,
      allowedOrigins: ALLOWED_ORIGINS,
      allowedRoutes: ["/health", "/ollama/api/tags", "/ollama/api/chat"],
    }, cors);
    return;
  }

  const route = ROUTES.get(`${req.method} ${parsed.pathname}`);
  if (!route) {
    sendJson(res, 404, {
      ok: false,
      error: "path_not_allowed",
      message: "This bridge only forwards known Ollama endpoints.",
    }, cors);
    return;
  }

  try {
    await proxyRequest(req, res, route, cors);
  } catch (error) {
    sendJson(res, 400, {
      ok: false,
      error: "bridge_request_failed",
      message: error instanceof Error ? error.message : String(error),
    }, cors);
  }
});

server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
  console.log(`[bridge] Hypergraph Ollama bridge listening on http://${BRIDGE_HOST}:${BRIDGE_PORT}`);
  console.log(`[bridge] Ollama target: ${OLLAMA_BASE_URL}`);
  console.log(`[bridge] Allowed origins: ${ALLOWED_ORIGINS.join(", ")}`);
  console.log("[bridge] Endpoints: /health, /ollama/api/tags, /ollama/api/chat");
  console.log("[bridge] Prompt/request bodies are forwarded in memory only and are not logged or stored.");
});
