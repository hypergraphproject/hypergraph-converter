// Batch-update mini-language: ADD_HYPEREDGE, ADD_VERTEX, REMOVE_VERTEX, UPDATE_WEIGHT, UPDATE_TIME, SET_ATTR.

import { cleanToken, extractMeta, tok } from "./parsers.js";

export function parseBatchUpdates(text) {
  const updates = [];
  const lines = String(text || "").split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"));
  for (const line of lines) {
    const tryCmd = (prefix, op, handler) => {
      if (!line.startsWith(prefix)) return false;
      const body = line.slice(prefix.length).trim();
      handler(body, op);
      return true;
    };
    if (tryCmd("ADD_HYPEREDGE ", "ADD_HYPEREDGE", (body) => {
      const ci = body.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); return; }
      updates.push({ op: "ADD_HYPEREDGE", id: body.slice(0, ci).trim(), vertices: body.slice(ci + 1).split(",").map(v => v.trim()).filter(Boolean) });
    })) continue;
    if (tryCmd("REMOVE_HYPEREDGE ", "REMOVE_HYPEREDGE", (body) => { updates.push({ op: "REMOVE_HYPEREDGE", id: body.trim() }); })) continue;
    if (tryCmd("ADD_VERTEX ", "ADD_VERTEX", (body) => {
      const ci = body.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); return; }
      updates.push({ op: "ADD_VERTEX", id: body.slice(0, ci).trim(), vertex: body.slice(ci + 1).trim() });
    })) continue;
    if (tryCmd("REMOVE_VERTEX ", "REMOVE_VERTEX", (body) => {
      const ci = body.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); return; }
      updates.push({ op: "REMOVE_VERTEX", id: body.slice(0, ci).trim(), vertex: body.slice(ci + 1).trim() });
    })) continue;
    if (tryCmd("UPDATE_WEIGHT ", "UPDATE_WEIGHT", (body) => {
      const ci = body.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); return; }
      updates.push({ op: "UPDATE_WEIGHT", id: body.slice(0, ci).trim(), weight: Number(body.slice(ci + 1).trim()) });
    })) continue;
    if (tryCmd("UPDATE_TIME ", "UPDATE_TIME", (body) => {
      const ci = body.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); return; }
      updates.push({ op: "UPDATE_TIME", id: body.slice(0, ci).trim(), time: body.slice(ci + 1).trim() });
    })) continue;
    if (tryCmd("SET_ATTR ", "SET_ATTR", (body) => {
      const ci = body.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); return; }
      const attr = body.slice(ci + 1).trim(); const ei = attr.indexOf("=");
      if (ei === -1) { updates.push({ op: "UNKNOWN", warning: "Missing = in SET_ATTR: " + line }); return; }
      updates.push({ op: "SET_ATTR", id: body.slice(0, ci).trim(), key: attr.slice(0, ei).trim(), value: attr.slice(ei + 1).trim() });
    })) continue;
    // Legacy: ADD / UPDATE / DELETE
    const upper = line.toUpperCase();
    if (upper.startsWith("DELETE ")) { updates.push({ op: "REMOVE_HYPEREDGE", id: line.slice(7).trim() }); continue; }
    if (upper.startsWith("ADD ") || upper.startsWith("UPDATE ")) {
      const rest = line.slice(upper.startsWith("ADD") ? 4 : 7);
      const { line: cl, meta } = extractMeta(rest);
      const ci = cl.indexOf(":"); if (ci === -1) { updates.push({ op: "UNKNOWN", warning: "Missing colon: " + line }); continue; }
      const id = cleanToken(cl.slice(0, ci));
      const vertices = cl.slice(ci + 1).trim().split(/[\s,]+/).map(tok).filter(v => v !== "");
      updates.push({ op: upper.startsWith("UPDATE") ? "_UPDATE_REPLACE" : "ADD_HYPEREDGE", id, vertices, time: meta.time ?? null, weight: Number(meta.weight ?? 1) });
      continue;
    }
    updates.push({ op: "UNKNOWN", warning: "Unknown command: " + line });
  }
  return updates;
}

export function applyBatchUpdates(baseHyperedges, updates) {
  const warnings = [];
  const map = new Map(baseHyperedges.map(h => [h.id, { ...h, vertices: [...h.vertices] }]));
  for (const u of updates) {
    if (u.op === "UNKNOWN") { warnings.push(u.warning); continue; }
    if (u.op === "ADD_HYPEREDGE") { map.set(u.id, { id: u.id, vertices: [...new Set(u.vertices)], time: u.time ?? null, weight: u.weight ?? 1 }); continue; }
    if (u.op === "_UPDATE_REPLACE") { map.set(u.id, { id: u.id, vertices: u.vertices, time: u.time ?? null, weight: u.weight ?? 1 }); continue; }
    if (u.op === "REMOVE_HYPEREDGE") { if (!map.has(u.id)) { warnings.push(`Cannot remove missing hyperedge "${u.id}".`); continue; } map.delete(u.id); continue; }
    if (u.op === "ADD_VERTEX") { const h = map.get(u.id); if (!h) { warnings.push(`Cannot add vertex to missing "${u.id}".`); continue; } h.vertices = [...new Set([...h.vertices, u.vertex])]; continue; }
    if (u.op === "REMOVE_VERTEX") { const h = map.get(u.id); if (!h) { warnings.push(`Cannot remove vertex from missing "${u.id}".`); continue; } h.vertices = h.vertices.filter(v => String(v) !== String(u.vertex)); if (!h.vertices.length) { warnings.push(`"${u.id}" became empty and was removed.`); map.delete(u.id); } continue; }
    if (u.op === "UPDATE_WEIGHT") { const h = map.get(u.id); if (!h) { warnings.push(`Cannot update weight on missing "${u.id}".`); continue; } h.weight = u.weight; continue; }
    if (u.op === "UPDATE_TIME") { const h = map.get(u.id); if (!h) { warnings.push(`Cannot update time on missing "${u.id}".`); continue; } h.time = u.time; continue; }
    if (u.op === "SET_ATTR") { const h = map.get(u.id); if (!h) { warnings.push(`Cannot set attr on missing "${u.id}".`); continue; } h.attributes = { ...(h.attributes || {}), [u.key]: u.value }; continue; }
  }
  return { hyperedges: [...map.values()], warnings };
}

// Auto-detect
