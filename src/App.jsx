/* @jsxRuntime classic */
/* @jsx React.createElement */
import React, { useState, useCallback, useMemo, useRef, useEffect, Component } from "react";

// ── Error Boundary ─────────────────────────────────────────────────────────────
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e) { return { error: e }; }
  render() {
    if (this.state.error) return (
      <div style={{ padding: 48, fontFamily: "monospace", color: "#C0152F", background: "#FFF1F2", minHeight: "100vh" }}>
        <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 16 }}>Runtime Error</div>
        <pre style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{String(this.state.error)}</pre>
        <button onClick={() => this.setState({ error: null })} style={{ marginTop: 24, padding: "10px 20px", borderRadius: 8, cursor: "pointer" }}>Retry</button>
      </div>
    );
    return this.props.children;
  }
}

// ── Design tokens ──────────────────────────────────────────────────────────────
const T = {
  bg: "#F4F5FB", surface: "#FFFFFF", card: "#EDEEF7", border: "#D8DAF0",
  accent: "#4F3EE8", accentLt: "#EAE8FF",
  teal: "#0882A8", tealLt: "#E0F4FB",
  amber: "#C96B00", amberLt: "#FEF3E2",
  rose: "#C81234", roseLt: "#FFF1F2",
  green: "#067A52", greenLt: "#E6F9F2",
  purple: "#6D28D9", purpleLt: "#EDE9FE",
  text: "#16161A", textDim: "#4A4A5A", textFaint: "#9898B0",
};
const PALETTE = ["#4F3EE8", "#0882A8", "#C96B00", "#C81234", "#067A52", "#6D28D9", "#9D174D", "#B45309", "#075985", "#3F6212", "#7C3AED", "#0F766E", "#B91C1C", "#0369A1", "#15803D"];

// ── Core helpers ───────────────────────────────────────────────────────────────
function tok(s) { const n = Number(s); return (String(s).trim() !== "" && !isNaN(n)) ? n : String(s).trim(); }
function vcmp(a, b) { if (typeof a === typeof b) return a < b ? -1 : a > b ? 1 : 0; return typeof a === "number" ? -1 : 1; }
function cleanToken(s) { return String(s ?? "").trim().replace(/^["']|["']$/g, ""); }
function uniquePreserve(arr) { const seen = new Set(), out = []; for (const v of arr ?? []) { const c = cleanToken(v); if (c && !seen.has(c)) { seen.add(c); out.push(c); } } return out; }

// extractMeta handles BOTH "@time=X" AND "[t=X]" / "[time=X]" bracket syntax
function extractMeta(line) {
  const meta = {};
  // bracket syntax: [t=20] [time=20] [weight=2]
  const bracketMatches = [...line.matchAll(/\[(?:time|t|weight|label)\s*=\s*([^\]]+)\]/gi)];
  for (const m of bracketMatches) {
    const fullKey = m[0].match(/\[(time|t|weight|label)/i)?.[1].toLowerCase() ?? "";
    const key = fullKey === "t" ? "time" : fullKey;
    if (key) meta[key] = cleanToken(m[1]);
  }
  // @-prefix syntax: @time=X @weight=X
  const atMatches = [...line.matchAll(/@(time|t|weight|label)\s*=\s*([^\s\]]+)/gi)];
  for (const m of atMatches) {
    const key = m[1].toLowerCase() === "t" ? "time" : m[1].toLowerCase();
    meta[key] = cleanToken(m[2]);
  }
  // Strip both syntaxes from line
  const cleaned = line
    .replace(/\[(?:time|t|weight|label)\s*=\s*[^\]]+\]/gi, "")
    .replace(/@(?:time|t|weight|label)\s*=\s*\S+/gi, "")
    .trim();
  return { line: cleaned, meta };
}

function normalizeHyperedges(raw) {
  const warnings = []; const usedIds = new Set(); const out = [];
  for (const [i, h] of (raw ?? []).entries()) {
    let id = cleanToken(h.id ?? h.hid ?? `h${i + 1}`) || `h${i + 1}`;
    if (usedIds.has(id)) { let s = 2; while (usedIds.has(`${id}_${s}`)) s++; const old = id; id = `${old}_${s}`; warnings.push(`Duplicate id "${old}" → "${id}"`); }
    usedIds.add(id);
    const verts = uniquePreserve(h.vertices ?? h.nodes ?? h.members ?? []);
    if (verts.length === 0) warnings.push(`Hyperedge "${id}" has no vertices.`);
    const w = Number(h.weight ?? 1);
    out.push({ id, vertices: verts, time: h.time ?? h.timestamp ?? null, weight: Number.isFinite(w) ? w : 1 });
  }
  return { hyperedges: out, warnings };
}

// ── Parsers ────────────────────────────────────────────────────────────────────
function parseCornell(nv, sv, tv) {
  const nvA = nv.trim().split(/\s+/).map(Number), svA = sv.trim().split(/\s+/).map(tok);
  const tvA = tv ? tv.trim().split(/\s+/).map(Number) : null;
  let off = 0;
  return nvA.map((size, i) => { const he = { id: "h" + i, vertices: svA.slice(off, off + size), time: tvA ? tvA[i] : null, weight: 1 }; off += size; return he; });
}
function parseSimple(t) {
  return t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).map((l, i) => {
    const { line: cl, meta } = extractMeta(l);
    const ci = cl.indexOf(":");
    if (ci === -1) throw new Error("Line " + (i + 1) + ": missing colon");
    const id = cleanToken(cl.slice(0, ci)) || "h" + i;
    const vertices = cl.slice(ci + 1).trim().split(/[\s,]+/).map(tok).filter(v => v !== "");
    return { id, vertices, time: meta.time != null ? meta.time : null, weight: Number(meta.weight ?? 1) };
  });
}
function parseCSVFmt(t) {
  return t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#"))
    .map((l, i) => ({ id: "h" + i, vertices: l.trim().split(/[\s,]+/).map(tok).filter(v => v !== ""), time: null, weight: 1 }));
}
function parseEdgeList(t) {
  return t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#"))
    .map((l, i) => { const p = l.trim().split(/\s+/).map(tok); return { id: "h" + i, vertices: p.slice(0, 2), time: null, weight: 1 }; });
}
function parseJSON(t) {
  const d = JSON.parse(t);
  const arr = Array.isArray(d) ? d : (d.canonicalHyperedges ?? d.hyperedges ?? null);
  if (!arr) throw new Error("JSON must be an array or object with canonicalHyperedges/hyperedges.");
  return arr.map((x, i) => ({ id: cleanToken(x.id ?? x.hid ?? "h" + i) || "h" + i, vertices: x.vertices || x.nodes || x.members || [], time: x.time ?? x.timestamp ?? null, weight: Number(x.weight ?? 1) }));
}
function parseIncidence(t) {
  const lines = t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#"));
  const map = new Map();
  lines.forEach(l => {
    const cells = l.split(",").map(s => s.trim());
    const hid = cleanToken(cells[0]), vid = cleanToken(cells[1]);
    if (!hid || !vid) return;
    if (!map.has(hid)) map.set(hid, { id: hid, vertices: [], time: cells[2] || null, weight: Number(cells[3] ?? 1) });
    map.get(hid).vertices.push(tok(vid));
  });
  return [...map.values()];
}
function parseV2HText(t) {
  const m = {};
  t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).forEach(l => {
    const ci = l.indexOf(":"); if (ci === -1) return;
    const vid = tok(cleanToken(l.slice(0, ci).trim().replace(/^v/, "")));
    l.slice(ci + 1).trim().split(/[\s,]+/).map(s => cleanToken(s.replace(/^h/, ""))).filter(n => n !== "")
      .forEach(hid => { if (!m[hid]) m[hid] = new Set(); m[hid].add(vid); });
  });
  return Object.entries(m).sort((a, b) => { const an = Number(a[0]), bn = Number(b[0]); return isNaN(an) || isNaN(bn) ? a[0] < b[0] ? -1 : 1 : an - bn; })
    .map(([hid, vs]) => ({ id: "h" + hid, vertices: [...vs].sort(vcmp), time: null, weight: 1 }));
}
function parseH2HText(t) {
  const hv = {};
  t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).forEach(l => {
    const ci = l.indexOf(":"); if (ci === -1) return;
    const hid = cleanToken(l.slice(0, ci).trim().replace(/^h/, ""));
    if (!hv[hid]) hv[hid] = new Set();
    [...l.matchAll(/h?(\S+?)\[shared:\s*([^\]]+)\]/g)].forEach(m => {
      const nid = cleanToken(m[1].replace(/^h/, ""));
      m[2].split(/[\s,]+/).map(s => tok(cleanToken(s))).filter(v => v !== "").forEach(v => {
        hv[hid].add(v); if (!hv[nid]) hv[nid] = new Set(); hv[nid].add(v);
      });
    });
  });
  if (Object.keys(hv).length === 0) throw new Error("Cannot parse h2h format.");
  return Object.entries(hv).sort((a, b) => { const an = Number(a[0]), bn = Number(b[0]); return isNaN(an) || isNaN(bn) ? a[0] < b[0] ? -1 : 1 : an - bn; })
    .map(([hid, vs]) => ({ id: "h" + hid, vertices: [...vs].sort(vcmp), time: null, weight: 1 }));
}
function parseCSRJson(t) {
  let data; try { data = JSON.parse(t); } catch (e) { throw new Error("CSR JSON parse failed: " + e.message); }
  const csr = data.h2vCSR ?? data.csr ?? data;
  const vertexIds = data.vertexIds ?? csr.vertexIds;
  const hyperedgeIds = data.hyperedgeIds ?? csr.hyperedgeIds;
  const offsets = (csr.offsets ?? csr.rowOffsets ?? data.rowOffsets ?? []).map(Number);
  const indices = (csr.indices ?? csr.columnIndices ?? data.columnIndices ?? []).map(Number);
  if (!vertexIds || !hyperedgeIds) throw new Error("CSR JSON missing vertexIds or hyperedgeIds.");
  return hyperedgeIds.map((hid, row) => ({
    id: String(hid), vertices: indices.slice(offsets[row], offsets[row + 1]).map(idx => String(vertexIds[idx])),
    time: data.hyperedgeTimes?.[row] ?? null, weight: Number(data.hyperedgeWeights?.[row] ?? 1)
  }));
}
function parseCSRCsv(t) {
  const data = {};
  t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).forEach(l => {
    const cells = l.split(",").map(s => s.trim()); data[cells[0]] = cells.slice(1);
  });
  const vIds = data.vertexIds; const hIds = data.hyperedgeIds;
  const offs = (data.rowOffsets ?? data.offsets ?? data.columnPointers ?? []).map(Number);
  const idxs = (data.columnIndices ?? data.rowIndices ?? data.indices ?? []).map(Number);
  if (!vIds || !hIds) throw new Error("CSR/CSC CSV missing vertexIds or hyperedgeIds.");
  return hIds.map((hid, i) => ({ id: String(hid), vertices: idxs.slice(offs[i], offs[i + 1]).map(idx => String(vIds[idx])), time: data.hyperedgeTimes?.[i] ?? null, weight: 1 }));
}
function parseAdjList(t) {
  const hes = [];
  t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).forEach(l => {
    const p = l.replace(":", "").trim().split(/[\s,]+/).map(tok).filter(v => v !== "");
    const src = p[0]; p.slice(1).forEach(dst => { hes.push({ id: "h" + hes.length, vertices: [src, dst], time: null, weight: 1 }); });
  });
  return hes;
}
function parseFreeform(t) {
  const sentences = t.split(/[.!?]+/).map(s => s.trim()).filter(Boolean);
  return sentences.map((s, i) => {
    const verts = [...new Set(s.match(/\b[A-Z][a-zA-Z]*\b|\b\d+\b/g) ?? [])].filter(v => v.length > 1);
    return { id: "h" + i, vertices: verts.length ? verts : s.split(/\s+/).slice(0, 3), time: null, weight: 1 };
  }).filter(h => h.vertices.length > 0);
}

// ── Batch Updates (full command set) ──────────────────────────────────────────
function parseBatchUpdates(text) {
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

function applyBatchUpdates(baseHyperedges, updates) {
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
function autoDetect(text) {
  const t = text.trim();
  if (t.startsWith("{") || t.startsWith("[")) return "json";
  const lines = t.split("\n").filter(l => l.trim() && !l.startsWith("#"));
  if (!lines.length) return "simple";
  const l0 = lines[0];
  if (l0.includes(",") && (l0.toLowerCase().startsWith("vertexids") || l0.toLowerCase().startsWith("hyperedgeids"))) return "csr_csv";
  const cells = l0.split(",");
  if (cells.length >= 2 && !l0.includes(":")) return "incidence";
  if (l0.includes(":") && l0.match(/h\d+\[shared:/i)) return "h2h";
  if (l0.includes(":")) { const lhs = l0.slice(0, l0.indexOf(":")).trim(); if (lhs.match(/^v\S+$/i)) return "v2h"; }
  if (l0.includes(":") && !l0.match(/^v\S+:/i)) return "simple";
  if (l0.split(/\s+/).length === 2) return "edgelist";
  return "csv";
}

// ── Mapping builders ───────────────────────────────────────────────────────────
const buildH2V = hes => hes.map(h => ({ hid: h.id, vertices: [...h.vertices], time: h.time, weight: h.weight }));
function buildV2H(hes) {
  const m = {}; hes.forEach(h => h.vertices.forEach(v => { const k = String(v); if (!m[k]) m[k] = []; m[k].push(h.id); }));
  return Object.entries(m).sort((a, b) => { const an = Number(a[0]), bn = Number(b[0]); return (!isNaN(an) && !isNaN(bn)) ? an - bn : a[0] < b[0] ? -1 : 1; }).map(([v, hs]) => ({ vid: tok(v), hyperedges: hs }));
}
function buildH2H(hes) {
  const v2h = {}; hes.forEach(h => h.vertices.forEach(v => { if (!v2h[v]) v2h[v] = []; v2h[v].push(h.id); }));
  const adj = {}; hes.forEach(h => { adj[h.id] = new Set(); });
  hes.forEach(h => h.vertices.forEach(v => (v2h[v] || []).forEach(o => { if (o !== h.id) adj[h.id].add(o); })));
  return hes.map(h => { const ns = [...adj[h.id]].sort(); return { hid: h.id, neighbors: ns, sharedVertices: ns.map(nid => { const o = hes.find(x => x.id === nid); return o ? h.vertices.filter(v => o.vertices.map(String).includes(String(v))) : []; }) }; });
}
function buildV2V(hes) {
  const edges = new Map();
  hes.forEach(h => { for (let i = 0; i < h.vertices.length; i++) for (let j = i + 1; j < h.vertices.length; j++) { const a = String(h.vertices[i]), b = String(h.vertices[j]); const key = [a, b].sort().join("|||"); if (!edges.has(key)) edges.set(key, { src: a, dst: b, weight: 0, hyperedges: [] }); const e = edges.get(key); e.weight += h.weight ?? 1; e.hyperedges.push(h.id); } });
  return [...edges.values()];
}
function buildCSR(hes) {
  const allV = [...new Set(hes.flatMap(h => h.vertices.map(String)))].sort(vcmp);
  const vIdx = new Map(allV.map((v, i) => [v, i]));
  const offsets = [0]; const indices = [];
  hes.forEach(h => { h.vertices.forEach(v => indices.push(vIdx.get(String(v)) ?? 0)); offsets.push(indices.length); });
  return { vertexIds: allV, hyperedgeIds: hes.map(h => h.id), hyperedgeTimes: hes.map(h => h.time), hyperedgeWeights: hes.map(h => h.weight), h2vCSR: { rowType: "hyperedge", columnType: "vertex", offsets, indices } };
}

// ── Export helpers ─────────────────────────────────────────────────────────────
const expH2V = r => r.map(x => x.hid + (x.time != null ? " [t=" + x.time + "]" : "") + (x.weight && x.weight !== 1 ? " @weight=" + x.weight : "") + ": " + x.vertices.join(", ")).join("\n");
const expV2H = r => r.map(x => String(x.vid) + ": " + x.hyperedges.join(", ")).join("\n");
const expH2H = r => r.map(x => x.hid + ": " + (x.neighbors.length ? x.neighbors.map((n, i) => n + "[shared: " + x.sharedVertices[i].join(",") + "]").join(", ") : "(none)")).join("\n");
function expIncidence(hes) { const rows = ["hyperedge_id,vertex_id,time,weight"]; hes.forEach(h => h.vertices.forEach(v => rows.push(h.id + "," + v + "," + (h.time ?? "") + "," + (h.weight ?? 1)))); return rows.join("\n"); }
function expBipartite(hes) { const rows = ["# Bipartite edge list", "source,target"]; hes.forEach(h => h.vertices.forEach(v => rows.push("V_" + v + ",H_" + h.id))); return rows.join("\n"); }
function expClique(hes) { const rows = ["source,target,weight"], seen = new Set(); hes.forEach(h => { for (let i = 0; i < h.vertices.length; i++) for (let j = i + 1; j < h.vertices.length; j++) { const k = [String(h.vertices[i]), String(h.vertices[j])].sort().join(","); if (!seen.has(k)) { seen.add(k); rows.push(String(h.vertices[i]) + "," + String(h.vertices[j]) + "," + (h.weight ?? 1)); } } }); return rows.join("\n"); }
function expMatrix(hes) { const allV = [...new Set(hes.flatMap(h => h.vertices.map(String)))].sort(vcmp); const header = ["vertex", ...hes.map(h => h.id)].join(","); const rows = allV.map(v => [v, ...hes.map(h => h.vertices.map(String).includes(v) ? "1" : "0")].join(",")); return [header, ...rows].join("\n"); }

function computeStats(hes) {
  if (!hes.length) return null;
  const V = new Set(hes.flatMap(h => h.vertices.map(String)));
  const c = hes.map(h => h.vertices.length);
  const degMap = {}; hes.forEach(h => h.vertices.forEach(v => { const k = String(v); degMap[k] = (degMap[k] || 0) + 1; }));
  const degs = Object.values(degMap);
  return { E: hes.length, V: V.size, min: Math.min(...c), max: Math.max(...c), avg: (c.reduce((a, b) => a + b, 0) / c.length).toFixed(1), hasT: hes.some(h => h.time != null), hasW: hes.some(h => h.weight && h.weight !== 1), cards: c, degs };
}
function countTriads(hes) {
  if (hes.length > 2000) return null;
  const v2h = {}; hes.forEach(h => h.vertices.forEach(v => { if (!v2h[v]) v2h[v] = []; v2h[v].push(h.id); }));
  const adj = {}; hes.forEach(h => { adj[h.id] = new Set(); });
  hes.forEach(h => h.vertices.forEach(v => (v2h[v] || []).forEach(o => { if (o !== h.id) adj[h.id].add(o); })));
  let count = 0;
  hes.forEach(h => { const ns = [...adj[h.id]]; for (let a = 0; a < ns.length; a++) for (let b = a + 1; b < ns.length; b++) { if (adj[ns[a]] && adj[ns[a]].has(ns[b])) count++; } });
  return Math.floor(count / 3);
}
function validateHes(hes) {
  const issues = [];
  const sigMap = {}; hes.forEach(h => { const sig = [...h.vertices].map(String).sort().join("|"); if (!sigMap[sig]) sigMap[sig] = []; sigMap[sig].push(h.id); });
  Object.entries(sigMap).forEach(([sig, ids]) => { if (ids.length > 1) issues.push({ type: "duplicate", msg: "Duplicate hyperedges: " + ids.join(", ") + " share {" + sig.split("|").join(", ") + "}" }); });
  hes.forEach(h => { if (h.vertices.length === 1) issues.push({ type: "selfloop", msg: h.id + " has only 1 vertex (self-loop)" }); if (h.vertices.length === 0) issues.push({ type: "empty", msg: h.id + " is empty" }); });
  return issues;
}

// ── AI Prompt builder ─────────────────────────────────────────────────────────
function buildAiPrompt(text) {
  return `You are a graph and hypergraph data normalization assistant.
Convert the user's input into canonical hypergraph JSON. Return ONLY valid JSON. No markdown.

Required output schema:
{
  "metadata": { "source": "AI normalized input", "inputTypeDetected": "freeform text", "vertexType": "...", "hyperedgeType": "..." },
  "canonicalHyperedges": [
    { "id": "unique id", "vertices": ["v1","v2"], "time": null, "weight": 1, "attributes": {} }
  ]
}

Rules: preserve all entities, do not invent data, deduplicate vertices per edge, null for missing time, weight 1 by default.
Paste the returned JSON into the JSON input tab.

User input:
"""
${text}
"""`.trim();
}

// ── Custom parser (Web Worker) ────────────────────────────────────────────────
const DEFAULT_CUSTOM_PARSER = `// Define: async function parseHypergraph(files, helpers)
// files: [{name, text, size, type}]
// helpers: { splitLines, unique }
// Return: array of {id, vertices, time?, weight?}

async function parseHypergraph(files, helpers) {
  const hyperedges = [];
  for (const file of files) {
    const lines = helpers.splitLines(file.text, { comments: true });
    for (const line of lines) {
      const ci = line.indexOf(":");
      if (ci === -1) continue;
      const id = line.slice(0, ci).trim();
      const vertices = line.slice(ci + 1).trim().split(/[\\s,]+/).filter(Boolean);
      hyperedges.push({ id, vertices, time: null, weight: 1 });
    }
  }
  return hyperedges;
}`;

function runCustomParser(code, files) {
  const workerSrc = `
    const splitLines=(text,opts={})=>{const{trim=true,skipEmpty=true,comments=false}=opts;return String(text??"").split(/\\r?\\n/).map(l=>{const u=comments?l.replace(/#.*$/,""):l;return trim?u.trim():u;}).filter(l=>!skipEmpty||l.length>0);};
    const unique=arr=>[...new Set((arr??[]).map(s=>String(s).trim()).filter(Boolean))];
    const parseCSVHelper=text=>{const ls=String(text??"").split(/\\r?\\n/).map(l=>l.trim()).filter(Boolean);if(!ls.length)return[];const hdrs=ls[0].split(",").map(h=>h.trim());return ls.slice(1).map(l=>{const vs=l.split(",").map(v=>v.trim());return Object.fromEntries(hdrs.map((h,i)=>[h,vs[i]??""]));});};
    self.onmessage=async(e)=>{
      const{code,files}=e.data;const logs=[];
      const origLog=console.log,origWarn=console.warn;
      console.log=(...a)=>{logs.push(a.map(String).join(" "));};
      console.warn=(...a)=>{logs.push("WARN: "+a.map(String).join(" "));};
      try{
        const fn=new Function("files","helpers",code+"\\nreturn parseHypergraph(files,helpers);");
        const result=await fn(files,{splitLines,unique,parseCSV:parseCSVHelper});
        self.postMessage({ok:true,result:JSON.parse(JSON.stringify(result)),logs});
      }catch(err){self.postMessage({ok:false,error:err?.message||String(err),logs});}
      finally{console.log=origLog;console.warn=origWarn;}
    };`;
  return new Promise((resolve, reject) => {
    const blob = new Blob([workerSrc], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    const timer = setTimeout(() => { worker.terminate(); URL.revokeObjectURL(url); reject(new Error("Parser timed out (5s)")); }, 5000);
    worker.onmessage = e => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); e.data.ok ? resolve(e.data) : reject(Object.assign(new Error(e.data.error), { logs: e.data.logs })); };
    worker.onerror = e => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); reject(new Error(e.message)); };
    worker.postMessage({ code, files });
  });
}

// ── Chart ─────────────────────────────────────────────────────────────────────
function BarChart({ data, color, label }) {
  if (!data?.length) return null;
  const mn = Math.min(...data), mx = Math.max(...data), bins = Math.min(20, mx - mn + 1);
  const bw = Math.ceil((mx - mn + 1) / bins), buckets = Array(bins).fill(0);
  data.forEach(v => { const i = Math.min(Math.floor((v - mn) / bw), bins - 1); buckets[i]++; });
  const maxV = Math.max(...buckets);
  return (
    <div>
      <div style={{ fontSize: 11, color: T.textFaint, marginBottom: 6, textTransform: "uppercase", letterSpacing: .6, fontWeight: 600 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 72 }}>
        {buckets.map((v, i) => (<div key={i} title={(mn + i * bw) + (bw > 1 ? "–" + (mn + i * bw + bw - 1) : "") + " : " + v} style={{ flex: 1, background: color + "BB", borderRadius: "2px 2px 0 0", height: Math.max(2, (v / maxV) * 72) }} />))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: T.textFaint, marginTop: 2 }}><span>{mn}</span><span>{mx}</span></div>
    </div>
  );
}

// ── Canvas Visualization ───────────────────────────────────────────────────────
// viewMode: "hypergraph" (ellipses) | "linegraph" (plain edges only, no ellipses)
// layout: "force" | "circular" | "grid"
function Viz({ hyperedges, vizLimit, setVizLimit }) {
  const canvasRef = useRef(null); const stateRef = useRef(null); const animRef = useRef(null);
  const [info, setInfo] = useState(null);
  const [selHE, setSelHE] = useState(null); const [selV, setSelV] = useState(null);
  const [zoom, setZoom] = useState(100);
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState("force");
  const [viewMode, setViewMode] = useState("hypergraph"); // "hypergraph" | "linegraph"

  const he = useMemo(() => hyperedges.slice(0, vizLimit), [hyperedges, vizLimit]);
  const verts = useMemo(() => [...new Set(he.flatMap(h => h.vertices))], [he]);
  // v2v edges for line graph mode
  const v2vEdges = useMemo(() => {
    const edges = new Map();
    he.forEach(h => { for (let i = 0; i < h.vertices.length; i++) for (let j = i + 1; j < h.vertices.length; j++) { const a = String(h.vertices[i]), b = String(h.vertices[j]); const key = [a, b].sort().join("|||"); if (!edges.has(key)) edges.set(key, { u: h.vertices[i], v: h.vertices[j] }); } });
    return [...edges.values()];
  }, [he]);
  const searchHit = useMemo(() => { if (!search.trim()) return null; const q = search.trim().toLowerCase(); return verts.find(v => String(v).toLowerCase() === q) || verts.find(v => String(v).toLowerCase().includes(q)) || null; }, [search, verts]);

  function initPos(W, H) {
    const nodes = {};
    if (layout === "circular") {
      verts.forEach((v, i) => { const a = (i / verts.length) * 2 * Math.PI - Math.PI / 2, r = Math.min(W, H) * 0.44; nodes[v] = { id: v, x: W / 2 + r * Math.cos(a), y: H / 2 + r * Math.sin(a), vx: 0, vy: 0 }; });
    } else if (layout === "grid") {
      // Proper grid layout: sqrt(n) columns
      const cols = Math.max(2, Math.ceil(Math.sqrt(verts.length)));
      const rows = Math.ceil(verts.length / cols);
      const cw = (W - 80) / cols, rh = (H - 80) / rows;
      verts.forEach((v, i) => { const col = i % cols, row = Math.floor(i / cols); nodes[v] = { id: v, x: 40 + cw * col + cw / 2, y: 40 + rh * row + rh / 2, vx: 0, vy: 0 }; });
    } else {
      // force — start on a circle with jitter
      verts.forEach((v, i) => { const a = (i / verts.length) * 2 * Math.PI, r = Math.min(W, H) * 0.42; nodes[v] = { id: v, x: W / 2 + r * Math.cos(a) + (Math.random() - .5) * 60, y: H / 2 + r * Math.sin(a) + (Math.random() - .5) * 60, vx: 0, vy: 0 }; });
    }
    return nodes;
  }

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const DPR = window.devicePixelRatio || 1, W = canvas.offsetWidth, H = 520;
    canvas.width = W * DPR; canvas.height = H * DPR; canvas.style.height = H + "px";
    const ctx = canvas.getContext("2d"); ctx.scale(DPR, DPR);
    const nodes = initPos(W, H);
    stateRef.current = { nodes, transform: { x: 0, y: 0, s: 1 }, drag: null, pan: null, alpha: layout === "force" ? 1.0 : 0.0 };
    let live = true;

    function draw() {
      if (!live || !stateRef.current) return;
      const s = stateRef.current, t = s.transform, ns = s.nodes;
      // Force simulation (only in force layout)
      if (s.alpha > 0.001 && layout === "force") {
        const A = s.alpha, arr = Object.values(ns);
        for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) { const a = arr[i], b = arr[j]; const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy || 1, d = Math.sqrt(d2), f = 4000 / d2 * A; a.vx -= f * dx / d; a.vy -= f * dy / d; b.vx += f * dx / d; b.vy += f * dy / d; }
        v2vEdges.forEach(({ u, v }) => { const a = ns[u], b = ns[v]; if (!a || !b) return; const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - 90) * 0.03 * A; a.vx += f * dx / d; a.vy += f * dy / d; b.vx -= f * dx / d; b.vy -= f * dy / d; });
        arr.forEach(n => { if (s.drag?.id === n.id) return; n.vx += (W / 2 - n.x) * 0.005 * A; n.vy += (H / 2 - n.y) * 0.005 * A; n.vx *= 0.75; n.vy *= 0.75; n.x += n.vx; n.y += n.vy; n.x = Math.max(24, Math.min(W - 24, n.x)); n.y = Math.max(24, Math.min(H - 24, n.y)); });
        s.alpha *= 0.993;
      }

      ctx.clearRect(0, 0, W, H);
      ctx.save(); ctx.translate(t.x, t.y); ctx.scale(t.s, t.s);

      const selHeObj = selHE != null ? he.find(h => h.id === selHE) : null;
      const hiVerts = new Set((selHeObj ? selHeObj.vertices : (selV != null ? [selV] : searchHit != null ? [searchHit] : [])).map(String));
      const hiHEs = selV != null ? new Set(he.filter(h => h.vertices.map(String).includes(String(selV))).map(h => h.id))
        : searchHit != null ? new Set(he.filter(h => h.vertices.map(String).includes(String(searchHit))).map(h => h.id))
          : selHE != null ? new Set([selHE]) : new Set();
      const anySelect = selHE != null || selV != null || searchHit != null;

      if (viewMode === "hypergraph") {
        // Draw hyperedge ellipses
        he.forEach((h, i) => {
          const pts = h.vertices.map(v => ns[v]).filter(Boolean); if (!pts.length) return;
          const color = PALETTE[i % PALETTE.length];
          const selected = hiHEs.has(h.id), dimmed = anySelect && !selected;
          const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
          const rx = Math.max(28, Math.max(...pts.map(p => Math.abs(p.x - cx))) + 28);
          const ry = Math.max(28, Math.max(...pts.map(p => Math.abs(p.y - cy))) + 28);
          ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
          ctx.fillStyle = color + (dimmed ? "08" : selected ? "22" : "12"); ctx.fill();
          ctx.strokeStyle = color + (dimmed ? "22" : selected ? "EE" : "66");
          ctx.lineWidth = selected ? 2.5 : 1.5; ctx.setLineDash(selected ? [] : [6, 4]); ctx.stroke(); ctx.setLineDash([]);
          ctx.save(); ctx.font = selected ? "bold 12px system-ui" : "11px system-ui";
          ctx.fillStyle = color + (dimmed ? "44" : selected ? "FF" : "BB"); ctx.textAlign = "center";
          ctx.fillText(h.id + (h.time != null ? " [t=" + h.time + "]" : ""), cx, cy - ry + 16); ctx.restore();
        });
      }

      // Draw edges (always shown; in linegraph mode this IS the graph)
      v2vEdges.forEach(({ u, v }) => {
        const a = ns[u], b = ns[v]; if (!a || !b) return;
        const hi = hiVerts.has(String(u)) && hiVerts.has(String(v)), dim = anySelect && !hi;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = hi ? "rgba(79,62,232,0.85)" : "rgba(60,60,100," + (dim ? "0.05" : viewMode === "linegraph" ? "0.4" : "0.18") + ")";
        ctx.lineWidth = hi ? 2.5 : viewMode === "linegraph" ? 1.5 : 1; ctx.stroke();
      });

      // Draw nodes
      Object.values(ns).forEach(n => {
        const isDrag = s.drag?.id === n.id;
        const isHi = hiVerts.has(String(n.id)) || String(selV) === String(n.id) || String(searchHit) === String(n.id);
        const dim = anySelect && !isHi;
        const r = isHi ? 13 : isDrag ? 14 : 8;
        if (isHi) { ctx.beginPath(); ctx.arc(n.x, n.y, r + 7, 0, 2 * Math.PI); ctx.fillStyle = "rgba(79,62,232,0.12)"; ctx.fill(); }
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
        ctx.fillStyle = isDrag ? T.accent : isHi ? T.accent : dim ? "#C8C8DC" : "#5A56C0"; ctx.fill();
        ctx.strokeStyle = isHi ? "rgba(79,62,232,0.9)" : "rgba(80,80,160," + (dim ? "0.2" : "0.5") + ")";
        ctx.lineWidth = isHi ? 2.5 : 1.5; ctx.stroke();
        if (isHi || !dim) { ctx.font = isHi ? "bold 11px monospace" : "10px monospace"; ctx.fillStyle = isHi ? T.accent : "#444"; ctx.textAlign = "center"; ctx.fillText(String(n.id), n.x, n.y - (r + 10)); }
      });

      ctx.restore();
      animRef.current = requestAnimationFrame(draw);
    }
    animRef.current = requestAnimationFrame(draw);
    return () => { live = false; cancelAnimationFrame(animRef.current); };
  }, [he, v2vEdges, selHE, selV, searchHit, layout, viewMode]);

  function toWorld(cx, cy) { const t = stateRef.current?.transform || { x: 0, y: 0, s: 1 }; return { wx: (cx - t.x) / t.s, wy: (cy - t.y) / t.s }; }
  function hitNode(wx, wy) { const s = stateRef.current; if (!s) return null; let best = null, bd = Infinity; Object.values(s.nodes).forEach(n => { const d = Math.hypot(n.x - wx, n.y - wy); if (d < 18 / s.transform.s && d < bd) { bd = d; best = n; } }); return best; }
  function getXY(e) { const r = canvasRef.current.getBoundingClientRect(); const src = e.touches ? e.touches[0] : e; return { cx: src.clientX - r.left, cy: src.clientY - r.top }; }
  const onDown = useCallback(e => { e.preventDefault(); const s = stateRef.current; if (!s) return; const { cx, cy } = getXY(e); const { wx, wy } = toWorld(cx, cy); const hit = hitNode(wx, wy); if (hit) { s.drag = { id: hit.id }; s.alpha = Math.max(s.alpha, 0.3); setSelV(v => String(v) === String(hit.id) ? null : hit.id); setSelHE(null); } else { s.pan = { cx, cy, tx: s.transform.x, ty: s.transform.y }; setSelV(null); setSelHE(null); } }, []);
  const onMove = useCallback(e => {
    e.preventDefault(); const s = stateRef.current; if (!s) return;
    const { cx, cy } = getXY(e);
    if (s.drag) { const { wx, wy } = toWorld(cx, cy); const n = s.nodes[s.drag.id]; if (n) { n.x = wx; n.y = wy; n.vx = 0; n.vy = 0; } }
    else if (s.pan) { s.transform.x = s.pan.tx + (cx - s.pan.cx); s.transform.y = s.pan.ty + (cy - s.pan.cy); }
    else {
      const { wx, wy } = toWorld(cx, cy); const hit = hitNode(wx, wy);
      if (hit) { const inHEs = he.filter(h => h.vertices.map(String).includes(String(hit.id))); setInfo({ x: cx, y: cy, title: String(hit.id), lines: ["degree: " + inHEs.length, "in: " + (inHEs.map(h => h.id).join(", ") || "none")] }); }
      else if (viewMode === "hypergraph") {
        let found = null, minR = Infinity;
        he.forEach(h => { const pts = h.vertices.map(v => stateRef.current?.nodes[v]).filter(Boolean); if (!pts.length) return; const cx2 = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy2 = pts.reduce((s, p) => s + p.y, 0) / pts.length; const rx = Math.max(28, Math.max(...pts.map(p => Math.abs(p.x - cx2))) + 28), ry = Math.max(28, Math.max(...pts.map(p => Math.abs(p.y - cy2))) + 28); const ex = (wx - cx2) / rx, ey = (wy - cy2) / ry; if (ex * ex + ey * ey <= 1 && rx + ry < minR) { minR = rx + ry; found = h; } });
        if (found) { const ls = ["cardinality: " + found.vertices.length, "vertices: " + found.vertices.join(", ")]; if (found.time != null) ls.push("time: " + found.time); if (found.weight && found.weight !== 1) ls.push("weight: " + found.weight); setInfo({ x: cx, y: cy, title: found.id, lines: ls }); }
        else setInfo(null);
      } else setInfo(null);
    }
  }, [he, viewMode]);
  const onUp = useCallback(() => { const s = stateRef.current; if (s) { s.drag = null; s.pan = null; } }, []);
  const onWheel = useCallback(e => { e.preventDefault(); const s = stateRef.current; if (!s) return; const r = canvasRef.current.getBoundingClientRect(); const cx = e.clientX - r.left, cy = e.clientY - r.top; const ns2 = Math.min(8, Math.max(0.1, s.transform.s * Math.exp(-e.deltaY * 0.001))); s.transform.x = cx - (cx - s.transform.x) * (ns2 / s.transform.s); s.transform.y = cy - (cy - s.transform.y) * (ns2 / s.transform.s); s.transform.s = ns2; setZoom(Math.round(ns2 * 100)); }, []);
  useEffect(() => { const c = canvasRef.current; if (!c) return; c.addEventListener("wheel", onWheel, { passive: false }); return () => c.removeEventListener("wheel", onWheel); }, [onWheel]);
  function reset() { const s = stateRef.current; if (s) { s.transform = { x: 0, y: 0, s: 1 }; s.alpha = 0.8; } setZoom(100); setSelHE(null); setSelV(null); }
  function reheat() { const s = stateRef.current; if (s) s.alpha = 1.0; }
  function downloadPNG() { const c = canvasRef.current; if (!c) return; const a = document.createElement("a"); a.href = c.toDataURL("image/png"); a.download = "hypergraph.png"; a.click(); }
  const selInfo = useMemo(() => {
    if (selHE != null) { const h = he.find(x => x.id === selHE); if (!h) return null; const attrs = [["vertices", h.vertices.join(", ")], ["cardinality", String(h.vertices.length)]]; if (h.time != null) attrs.push(["time", String(h.time)]); if (h.weight && h.weight !== 1) attrs.push(["weight", String(h.weight)]); return { type: "hyperedge", id: h.id, attrs }; }
    if (selV != null) { const inHEs = he.filter(h => h.vertices.map(String).includes(String(selV))); return { type: "vertex", id: String(selV), attrs: [["degree", String(inHEs.length)], ["in", inHEs.map(h => h.id).join(", ") || "none"]] }; }
    return null;
  }, [selHE, selV, he]);

  const btnBase = (active, color = T.teal) => ({ padding: "4px 10px", borderRadius: 7, fontSize: 12, fontWeight: active ? 700 : 400, border: "1px solid " + (active ? color : T.border), background: active ? color + "18" : "transparent", color: active ? color : T.textDim, cursor: "pointer" });

  return (
    <div>
      {/* Toolbar row 1 */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 4, height: 22, background: T.accent, borderRadius: 2 }} />
          <span style={{ fontSize: 17, fontWeight: 700, color: T.text }}>Graph Preview</span>
        </div>
        {/* View mode */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 13, color: T.textDim }}>view</span>
          {[["hypergraph", "Hypergraph"], ["linegraph", "Line Graph"]].map(([id, label]) => (
            <button key={id} onClick={() => setViewMode(id)} style={btnBase(viewMode === id, T.accent)}>{label}</button>
          ))}
        </div>
        {/* Layout */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 13, color: T.textDim }}>layout</span>
          {[["force", "Force"], ["circular", "Circular"], ["grid", "Grid"]].map(([id, label]) => (
            <button key={id} onClick={() => setLayout(id)} style={btnBase(layout === id, T.teal)}>{label}</button>
          ))}
        </div>
        {/* Show N */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 13, color: T.textDim }}>show</span>
          {[10, 25, 50, 100, 200].map(n => (
            <button key={n} onClick={() => setVizLimit(n)} style={{ padding: "4px 11px", borderRadius: 7, fontSize: 13, fontWeight: vizLimit === n ? 700 : 400, border: "1px solid " + (vizLimit === n ? T.accent : T.border), background: vizLimit === n ? T.accentLt : "transparent", color: vizLimit === n ? T.accent : T.textDim, cursor: "pointer" }}>{n}</button>
          ))}
          <span style={{ fontSize: 13, color: T.textFaint }}>of {hyperedges.length}</span>
        </div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.textFaint, fontFamily: "monospace" }}>{zoom}%</span>
          {[["reset", reset], ["reheat", reheat]].map(([l, f]) => (<button key={l} onClick={f} style={{ padding: "5px 12px", borderRadius: 7, border: "1px solid " + T.border, background: "transparent", color: T.textDim, fontSize: 13, cursor: "pointer" }}>{l}</button>))}
          <button onClick={downloadPNG} style={{ padding: "5px 12px", borderRadius: 7, border: "1px solid " + T.border, background: "transparent", color: T.accent, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>↓ PNG</button>
        </div>
      </div>
      {/* Search */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search vertex…" style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid " + (searchHit ? T.accent : T.border), fontSize: 13, fontFamily: "monospace", outline: "none", width: 220, background: searchHit ? T.accentLt : T.surface, color: T.text }} />
        {search && <button onClick={() => setSearch("")} style={{ fontSize: 12, color: T.textDim, background: "none", border: "none", cursor: "pointer" }}>✕</button>}
        {searchHit && <span style={{ fontSize: 12, color: T.accent, fontWeight: 600 }}>Found: {String(searchHit)}</span>}
        <span style={{ fontSize: 12, color: T.textFaint, marginLeft: "auto" }}>scroll=zoom · drag canvas=pan · drag node=move · click=select</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 260px", gap: 12 }}>
        <div style={{ position: "relative", borderRadius: 14, overflow: "hidden", border: "1px solid " + T.border, background: "#FFFFFF", boxShadow: "0 4px 16px rgba(0,0,0,0.07)" }}>
          <canvas ref={canvasRef} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={() => { onUp(); setInfo(null); }} onTouchStart={onDown} onTouchMove={onMove} onTouchEnd={onUp} style={{ width: "100%", height: 520, display: "block", cursor: "crosshair" }} />
          {info && (<div style={{ position: "absolute", left: Math.min(info.x + 16, 400), top: Math.max(0, info.y - 12), background: "rgba(255,255,255,0.97)", border: "1px solid " + T.border, borderRadius: 10, padding: "10px 16px", pointerEvents: "none", fontSize: 13, fontFamily: "monospace", color: T.text, zIndex: 10, boxShadow: "0 4px 20px rgba(0,0,0,0.12)", whiteSpace: "nowrap" }}><div style={{ fontWeight: 700, color: T.accent, marginBottom: 5 }}>{info.title}</div>{info.lines.map((l, i) => <div key={i} style={{ color: T.textDim, lineHeight: 1.8 }}>{l}</div>)}</div>)}
          <div style={{ position: "absolute", bottom: 12, right: 16, fontSize: 11, color: T.textFaint, fontFamily: "monospace", userSelect: "none" }}>
            {viewMode === "hypergraph" ? "rings=hyperedges · dots=vertices" : "edges=co-membership · dots=vertices"}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 16, boxShadow: "0 2px 8px rgba(0,0,0,0.05)", minHeight: 100 }}>
            {selInfo ? (<><div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8, fontWeight: 600 }}>Selected</div><div style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 17, color: selInfo.type === "hyperedge" ? T.accent : T.teal, marginBottom: 10 }}>{selInfo.id}</div>{selInfo.attrs.map(([k, v]) => (<div key={k} style={{ marginBottom: 9 }}><div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: .7, marginBottom: 2, fontWeight: 600 }}>{k}</div><div style={{ fontSize: 13, color: T.text, fontFamily: "monospace", wordBreak: "break-all", lineHeight: 1.6 }}>{v}</div></div>))}<button onClick={() => { setSelHE(null); setSelV(null); }} style={{ marginTop: 4, fontSize: 12, color: T.textDim, background: "none", border: "1px solid " + T.border, borderRadius: 6, padding: "4px 12px", cursor: "pointer" }}>clear ×</button></>) : (<div style={{ color: T.textFaint, fontSize: 13, textAlign: "center", padding: "20px 0", lineHeight: 1.8 }}>Click a node or<br />ring to inspect</div>)}
          </div>
          <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 10, flex: 1, overflowY: "auto", maxHeight: 380, boxShadow: "0 2px 8px rgba(0,0,0,0.05)" }}>
            <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8, fontWeight: 600, padding: "0 4px" }}>Hyperedges ({he.length})</div>
            {he.map((h, i) => (<div key={h.id} onClick={() => { setSelHE(v => v === h.id ? null : h.id); setSelV(null); }} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, cursor: "pointer", marginBottom: 3, background: selHE === h.id ? T.accentLt : "transparent", border: "1px solid " + (selHE === h.id ? T.accent + "55" : "transparent"), transition: "all .12s" }}><div style={{ width: 10, height: 10, borderRadius: 3, flexShrink: 0, background: PALETTE[i % PALETTE.length] }} /><span style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: selHE === h.id ? T.accent : T.text }}>{h.id}</span>{h.time != null && <span style={{ fontSize: 10, color: T.teal }}>t{h.time}</span>}{h.weight && h.weight !== 1 && <span style={{ fontSize: 10, color: T.amber }}>w{h.weight}</span>}<span style={{ fontSize: 12, color: T.textDim, marginLeft: "auto", fontFamily: "monospace" }}>{h.vertices.length}v</span></div>))}
          </div>
        </div>
      </div>
      <div style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
        {[...verts].sort(vcmp).map(v => { const active = String(selV) === String(v) || (selHE != null && he.find(h => h.id === selHE)?.vertices.map(String).includes(String(v))) || String(searchHit) === String(v); return (<div key={String(v)} onClick={() => { setSelV(x => String(x) === String(v) ? null : v); setSelHE(null); }} style={{ padding: "4px 12px", borderRadius: 16, cursor: "pointer", border: "1px solid " + (active ? T.accent : T.border), background: active ? T.accentLt : "transparent", fontSize: 13, fontFamily: "monospace", color: active ? T.accent : T.textDim, transition: "all .12s", fontWeight: active ? 700 : 400 }}>{String(v)}</div>); })}
      </div>
    </div>
  );
}

// ── UI Atoms ──────────────────────────────────────────────────────────────────
const inputSt = { width: "100%", background: T.surface, border: "1px solid " + T.border, borderRadius: 10, color: T.text, fontSize: 14, fontFamily: "monospace", padding: "12px 14px", resize: "vertical", boxSizing: "border-box", outline: "none", lineHeight: 1.7 };
function Pill({ label, sub, active, onClick, color }) {
  const c = color ?? T.accent;
  return (
    <button onClick={onClick} style={{ padding: "8px 16px", borderRadius: 10, border: "1px solid", textAlign: "left", borderColor: active ? c : T.border, background: active ? c + "18" : "transparent", color: active ? c : T.textDim, fontSize: 14, fontWeight: active ? 700 : 400, cursor: "pointer", transition: "all .15s" }}>
      <div style={{ fontWeight: 600 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: active ? c + "99" : T.textFaint, marginTop: 2 }}>{sub}</div>}
    </button>
  );
}
function StatCard({ label, value, color }) {
  return (
    <div style={{ padding: "16px 20px", background: T.surface, border: "1px solid " + T.border, borderRadius: 12, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
      <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: .8, marginBottom: 6, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color, fontFamily: "monospace", lineHeight: 1 }}>{value}</div>
    </div>
  );
}
function MappingBox({ title, color, text, rows, cols }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ fontSize: 15, fontWeight: 700, color, marginBottom: 8, fontFamily: "monospace" }}>{title}</div>
      <div style={{ border: "1px solid " + T.border, borderRadius: 10, overflow: "hidden", flex: 1 }}>
        <div style={{ overflowX: "auto", overflowY: "auto", maxHeight: 220 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontFamily: "monospace" }}>
            <thead style={{ position: "sticky", top: 0, zIndex: 1 }}>
              <tr>{cols.map(c => (<th key={c} style={{ textAlign: "left", padding: "8px 12px", background: T.card, color: T.textDim, fontWeight: 600, fontSize: 11, letterSpacing: .5, textTransform: "uppercase", borderBottom: "1px solid " + T.border, whiteSpace: "nowrap" }}>{c}</th>))}</tr>
            </thead>
            <tbody>{rows.map((row, i) => (<tr key={i} style={{ background: i % 2 ? T.card : T.surface }}>{row.map((cell, j) => (<td key={j} style={{ padding: "7px 12px", color: j === 0 ? color : T.text, fontWeight: j === 0 ? 700 : 400, borderBottom: "1px solid " + T.border + "44", maxWidth: 300, wordBreak: "break-all", lineHeight: 1.5 }}>{cell}</td>))}</tr>))}</tbody>
          </table>
        </div>
        <div style={{ borderTop: "1px solid " + T.border, padding: "10px 12px", background: T.card }}>
          <pre style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color, whiteSpace: "pre-wrap", maxHeight: 60, overflowY: "auto", lineHeight: 1.6 }}>{text.slice(0, 300)}{text.length > 300 ? "\n..." : ""}</pre>
        </div>
      </div>
    </div>
  );
}
function useUpload(cb) {
  const r = useRef(null);
  const go = () => r.current?.click();
  const el = React.createElement("input", { type: "file", accept: ".txt,.csv,.json", ref: r, style: { display: "none" }, onChange: e => { const f = e.target.files?.[0]; if (!f) return; const rd = new FileReader(); rd.onload = ev => cb(ev.target.result, f); rd.readAsText(f); e.target.value = ""; } });
  return [el, go];
}
function useMultiUpload(cb) {
  const r = useRef(null);
  const go = () => r.current?.click();
  const el = React.createElement("input", { type: "file", accept: ".txt,.csv,.json,.tsv", multiple: true, ref: r, style: { display: "none" }, onChange: e => { const files = [...e.target.files]; if (!files.length) return; Promise.all(files.map(f => new Promise(res => { const rd = new FileReader(); rd.onload = ev => res({ name: f.name, text: ev.target.result, size: f.size, type: f.type }); rd.readAsText(f); }))).then(cb); e.target.value = ""; } });
  return [el, go];
}

// ── Format list (input formats only — no advanced tools) ──────────────────────
const FMTS = [
  { id: "simple", label: "H2V", sub: "h0 [t=10]: A, B" },
  { id: "cornell", label: "Cornell / SNAP", sub: "nverts + simplices + times" },
  { id: "incidence", label: "Incidence List", sub: "hid, vid, time, weight" },
  { id: "csv", label: "CSV", sub: "each row = one hyperedge" },
  { id: "edgelist", label: "Edge List", sub: "v1 v2 per row" },
  { id: "json", label: "JSON", sub: "[{id, vertices, time?, weight?}]" },
  { id: "v2h", label: "V2H", sub: "A: h0, h2" },
  { id: "h2h", label: "H2H", sub: "h0: h1[shared: A,B]" },
  { id: "csr_json", label: "CSR JSON", sub: "{vertexIds, h2vCSR:{offsets,indices}}" },
  { id: "csr_csv", label: "CSR / CSC CSV", sub: "vertexIds, rowOffsets, columnIndices…" },
  { id: "adjlist", label: "Adjacency List", sub: "node: neighbor …" },
  { id: "freeform", label: "Freeform / NLP", sub: "natural language → extract" },
];

const EX = {
  simple: "h0 [t=10]: 1, 2, 3\nh1 [t=15]: 2, 4 @weight=2\nh2 [t=21]: 1, 3, 4, 5",
  cornell: { nv: "3\n2\n4", sv: "1\n2\n3\n2\n4\n1\n3\n4\n5", tv: "10\n15\n21" },
  incidence: "h0,1,10,1\nh0,2,10,1\nh0,3,10,1\nh1,2,15,2\nh1,4,15,2\nh2,1,21,1\nh2,3,21,1\nh2,4,21,1\nh2,5,21,1",
  csv: "1 2 3\n2 4\n1 3 4 5",
  edgelist: "1 2\n2 3\n1 3\n3 4",
  json: JSON.stringify([{ id: "h0", vertices: [1, 2, 3], time: 10 }, { id: "h1", vertices: [2, 4], time: 15, weight: 2 }, { id: "h2", vertices: [1, 3, 4, 5], time: 21 }], null, 2),
  v2h: "1: h0, h2\n2: h0, h1\n3: h0, h2\n4: h1, h2\n5: h2",
  h2h: "h0: h1[shared: 2], h2[shared: 1,3]\nh1: h0[shared: 2], h2[shared: 4]\nh2: h0[shared: 1,3], h1[shared: 4]",
  csr_json: JSON.stringify({ vertexIds: ["1", "2", "3", "4", "5"], hyperedgeIds: ["h0", "h1", "h2"], hyperedgeTimes: [10, 15, 21], h2vCSR: { offsets: [0, 3, 5, 9], indices: [0, 1, 2, 1, 3, 0, 2, 3, 4] } }, null, 2),
  csr_csv: "vertexIds,1,2,3,4,5\nhyperedgeIds,h0,h1,h2\nrowOffsets,0,3,5,9\ncolumnIndices,0,1,2,1,3,0,2,3,4\nhyperedgeTimes,10,15,21",
  adjlist: "1: 2 3\n2: 1 4\n3: 1 4\n4: 2 3",
  freeform: "Paper 1 has Alice, Bob, and Charlie as co-authors. Paper 2 involves Bob, Charlie, and David.",
};

// ── App ────────────────────────────────────────────────────────────────────────
function AppCore() {
  // Input format state
  const [fmt, setFmt] = useState("simple");
  const [texts, setTexts] = useState({});
  const [nv, setNv] = useState(""); const [sv, setSv] = useState(""); const [tv, setTv] = useState("");

  // Custom parser state
  const [customCode, setCustomCode] = useState(DEFAULT_CUSTOM_PARSER);
  const [customFiles, setCustomFiles] = useState([]);
  const [customResult, setCustomResult] = useState(null);
  const [customErr, setCustomErr] = useState("");
  const [customRunning, setCustomRunning] = useState(false);
  const [customLogs, setCustomLogs] = useState([]);

  // Batch state — text keyed separately (not part of texts map)
  const [batchText, setBatchText] = useState("");
  const [applyBatch, setApplyBatch] = useState(false);
  const [batchWarnings, setBatchWarnings] = useState([]);

  // AI Prompt text
  const [aiText, setAiText] = useState("");

  // Active advanced tool panel (shown AFTER convert, below results)
  // null | "freeform" | "ai_prompt" | "custom" | "batch"
  const [advTool, setAdvTool] = useState(null);

  // Output state
  const [hes, setHes] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [vizLimit, setVizLimit] = useState(50);
  const [activeSection, setActiveSection] = useState("mappings");
  const [notice, setNotice] = useState("");
  const showNotice = msg => { setNotice(msg); setTimeout(() => setNotice(""), 3500); };

  const txt = texts[fmt] ?? "";
  const setTxt = useCallback(v => setTexts(p => ({ ...p, [fmt]: v })), [fmt]);

  // File uploads
  const [fEl, fGo] = useUpload((c, f) => { setTxt(c); showNotice("Loaded: " + f.name); });
  const [nvEl, nvGo] = useUpload(c => setNv(c));
  const [svEl, svGo] = useUpload(c => setSv(c));
  const [tvEl, tvGo] = useUpload(c => setTv(c));
  const [cfEl, cfGo] = useMultiUpload(files => { setCustomFiles(files); showNotice(files.length + " file(s) loaded."); });

  function loadEx() {
    if (fmt === "cornell") { setNv(EX.cornell.nv); setSv(EX.cornell.sv); setTv(EX.cornell.tv); }
    else setTxt(EX[fmt] || "");
  }
  // Switching input format does NOT clear hes — data persists
  function sw(f) { setFmt(f); setErr(""); }

  function copyAiPrompt() {
    const raw = aiText.trim() || "(paste your text above)";
    navigator.clipboard.writeText(buildAiPrompt(raw))
      .then(() => showNotice("AI prompt copied! Paste into Claude or ChatGPT, then paste the JSON back in the JSON tab."))
      .catch(() => showNotice("Copy failed — copy from the preview below."));
  }

  function autoDetectFmt() {
    const t = fmt === "cornell" ? sv : txt;
    if (!t.trim()) { setErr("No text to auto-detect."); return; }
    const detected = autoDetect(t.trim());
    sw(detected); setTexts(p => ({ ...p, [detected]: t }));
    showNotice("Auto-detected format: " + detected);
  }

  const parse = useCallback(() => {
    setErr(""); setLoading(true); setHes(null); setWarnings([]);
    setTimeout(() => {
      try {
        let raw;
        if (fmt === "cornell") { if (!nv || !sv) throw new Error("nverts and simplices required."); raw = parseCornell(nv, sv, tv || null); }
        else if (fmt === "simple") raw = parseSimple(txt);
        else if (fmt === "incidence") raw = parseIncidence(txt);
        else if (fmt === "csv") raw = parseCSVFmt(txt);
        else if (fmt === "edgelist") raw = parseEdgeList(txt);
        else if (fmt === "json") raw = parseJSON(txt);
        else if (fmt === "v2h") raw = parseV2HText(txt);
        else if (fmt === "h2h") raw = parseH2HText(txt);
        else if (fmt === "csr_json") raw = parseCSRJson(txt);
        else if (fmt === "csr_csv") raw = parseCSRCsv(txt);
        else if (fmt === "adjlist") raw = parseAdjList(txt);
        else if (fmt === "freeform") raw = parseFreeform(txt);
        if (!raw || !raw.length) throw new Error("No hyperedges found. Check your input.");
        const { hyperedges: norm, warnings: w } = normalizeHyperedges(raw);
        setHes(norm); setWarnings(w); setActiveSection("mappings");
      } catch (e) { setErr(e.message); }
      finally { setLoading(false); }
    }, 10);
  }, [fmt, nv, sv, tv, txt]);

  // Custom parser
  async function runCustom() {
    setCustomErr(""); setCustomResult(null); setCustomLogs([]); setCustomRunning(true);
    try {
      const result = await runCustomParser(customCode, customFiles);
      setCustomResult(result.result); setCustomLogs(result.logs ?? []);
    } catch (e) { setCustomErr(e.message); setCustomLogs(e.logs ?? []); }
    finally { setCustomRunning(false); }
  }
  function applyCustomResult() {
    if (!customResult) return;
    try {
      const arr = Array.isArray(customResult) ? customResult : (customResult.canonicalHyperedges ?? customResult.hyperedges ?? []);
      const { hyperedges: norm, warnings: w } = normalizeHyperedges(arr);
      setHes(norm); setWarnings(w); setActiveSection("mappings");
      showNotice("Custom parser applied — " + norm.length + " hyperedges.");
    } catch (e) { setCustomErr(e.message); }
  }

  // Freeform re-parse
  function applyFreeform() {
    if (!txt.trim()) { showNotice("Paste some text in the Freeform box first."); return; }
    try {
      const raw = parseFreeform(txt);
      if (!raw.length) throw new Error("No hyperedges extracted.");
      const { hyperedges: norm, warnings: w } = normalizeHyperedges(raw);
      setHes(norm); setWarnings(w); setActiveSection("mappings");
      showNotice("Freeform extraction applied — " + norm.length + " hyperedges.");
    } catch (e) { showNotice("Error: " + e.message); }
  }

  // Batch updates applied on top of hes
  const batchUpdates = useMemo(() => parseBatchUpdates(batchText), [batchText]);
  const finalHes = useMemo(() => {
    if (!hes) return null;
    if (!applyBatch || batchUpdates.length === 0) return hes;
    const result = applyBatchUpdates(hes, batchUpdates);
    // Can't call setState inside useMemo — use ref to sync
    return result.hyperedges;
  }, [hes, applyBatch, batchUpdates]);
  // Sync batch warnings separately
  useEffect(() => {
    if (!hes || !applyBatch || batchUpdates.length === 0) { setBatchWarnings([]); return; }
    const result = applyBatchUpdates(hes, batchUpdates);
    setBatchWarnings(result.warnings);
  }, [hes, applyBatch, batchUpdates]);

  // Mappings
  const h2v = useMemo(() => finalHes ? buildH2V(finalHes) : [], [finalHes]);
  const v2h = useMemo(() => finalHes ? buildV2H(finalHes) : [], [finalHes]);
  const h2h = useMemo(() => finalHes ? buildH2H(finalHes) : [], [finalHes]);
  const v2v = useMemo(() => finalHes ? buildV2V(finalHes) : [], [finalHes]);
  const csr = useMemo(() => finalHes ? buildCSR(finalHes) : null, [finalHes]);
  const st = useMemo(() => finalHes ? computeStats(finalHes) : null, [finalHes]);
  const ht = useMemo(() => expH2V(h2v), [h2v]);
  const vt = useMemo(() => expV2H(v2h), [v2h]);
  const ht2 = useMemo(() => expH2H(h2h), [h2h]);

  const h2vRows = h2v.map(r => [r.hid, r.time != null ? String(r.time) : "—", r.vertices.join(", "), r.weight && r.weight !== 1 ? String(r.weight) : "1", String(r.vertices.length)]);
  const v2hRows = v2h.map(r => [String(r.vid), r.hyperedges.join(", "), String(r.hyperedges.length)]);
  const h2hRows = h2h.map(r => [r.hid, r.neighbors.length ? r.neighbors.map((n, i) => n + "[" + r.sharedVertices[i].join(",") + "]").join("  ") : "—", String(r.neighbors.length)]);
  const v2vRows = v2v.map(r => [String(r.src), String(r.dst), r.hyperedges.join(", "), String(r.weight)]);

  function dl(name, content) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([content], { type: "text/plain" })); a.download = name; a.click(); }

  const EXPORTS = [
    { id: "h2v_txt", label: "h2v text", fn: "h2v.txt", text: () => ht },
    { id: "v2h_txt", label: "v2h text", fn: "v2h.txt", text: () => vt },
    { id: "h2h_txt", label: "h2h text", fn: "h2h.txt", text: () => ht2 },
    { id: "incidence", label: "Incidence CSV", fn: "incidence.csv", text: () => expIncidence(finalHes ?? []) },
    { id: "bipartite", label: "Bipartite CSV", fn: "bipartite.csv", text: () => expBipartite(finalHes ?? []) },
    { id: "clique", label: "Clique CSV", fn: "clique.csv", text: () => expClique(finalHes ?? []) },
    { id: "matrix", label: "Matrix CSV", fn: "incidence_matrix.csv", text: () => expMatrix(finalHes ?? []) },
    { id: "csr_json", label: "CSR JSON", fn: "csr.json", text: () => JSON.stringify(csr, null, 2) },
    { id: "full_json", label: "Full JSON", fn: "hypergraph.json", text: () => JSON.stringify({ metadata: { E: st?.E, V: st?.V }, hyperedges: finalHes, h2v, v2h, h2h }, null, 2) },
    { id: "all_txt", label: "All mappings", fn: "all_mappings.txt", text: () => [ht, vt, ht2].join("\n\n---\n\n") },
  ];
  const [expId, setExpId] = useState("h2v_txt");
  const curExp = EXPORTS.find(e => e.id === expId) ?? EXPORTS[0];

  const SECTIONS = [
    { id: "mappings", label: "Mappings", color: T.accent },
    { id: "stats", label: "Statistics", color: T.teal },
    { id: "export", label: "Export", color: T.amber },
  ];

  const isCornell = fmt === "cornell";
  const isFreeform = fmt === "freeform";

  // Advanced tool definitions
  const ADV_TOOLS = [
    { id: "freeform", label: "Freeform / NLP", sub: "re-extract from natural language", color: T.purple },
    { id: "ai_prompt", label: "AI Prompt", sub: "generate prompt for Claude / GPT", color: T.purple },
    { id: "custom", label: "Custom Parser", sub: "run your own JS parser on files", color: T.teal },
    { id: "batch", label: "Batch Updates", sub: "ADD_HYPEREDGE · REMOVE_VERTEX · …", color: T.amber },
  ];

  return (
    <div style={{ background: T.bg, minHeight: "100vh", width: "100%", color: T.text, fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif" }}>
      {fEl}{nvEl}{svEl}{tvEl}{cfEl}

      {/* Nav */}
      <div style={{ background: T.surface, borderBottom: "1px solid " + T.border, display: "flex", alignItems: "center", gap: 16, height: 62, padding: "0 40px", boxSizing: "border-box", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
        <div style={{ width: 34, height: 34, background: T.accent, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 18, flexShrink: 0 }}>⬡</div>
        <span style={{ fontWeight: 800, fontSize: 20, letterSpacing: -.5, color: T.text }}>Hypergraph Converter</span>
        <div style={{ flex: 1 }} />
        {notice && <span style={{ fontSize: 13, color: T.green, fontWeight: 500, padding: "4px 12px", background: T.greenLt, borderRadius: 6, border: "1px solid " + T.green + "44" }}>{notice}</span>}
        <span style={{ fontSize: 13, color: T.textFaint, fontFamily: "monospace" }}>h2v · v2h · h2h · v2v</span>
      </div>

      <div style={{ padding: "32px 40px 100px", width: "100%", boxSizing: "border-box" }}>

        {/* ── Input format pills ─────────────────────────────────────────────── */}
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 12, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 12, fontWeight: 700 }}>Input Format</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {FMTS.map(f => <Pill key={f.id} label={f.label} sub={f.sub} active={fmt === f.id} onClick={() => sw(f.id)} />)}
          </div>
        </div>

        {/* ── Input card ────────────────────────────────────────────────────── */}
        <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 28, marginBottom: 20, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18, flexWrap: "wrap", gap: 8 }}>
            <span style={{ fontSize: 16, fontWeight: 700, color: T.text }}>{FMTS.find(f => f.id === fmt)?.label} Input</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button onClick={loadEx} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + T.border, background: T.card, color: T.textDim, fontSize: 13, cursor: "pointer" }}>Load Example</button>
              {!isCornell && <button onClick={autoDetectFmt} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + T.teal, background: T.tealLt, color: T.teal, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Auto-detect</button>}
            </div>
          </div>

          {/* Cornell 3-panel */}
          {isCornell && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
              {[{ label: "nverts.txt", val: nv, set: setNv, ph: "3\n2\n4", go: nvGo }, { label: "simplices.txt", val: sv, set: setSv, ph: "1\n2\n3\n2\n4", go: svGo }, { label: "times.txt (opt)", val: tv, set: setTv, ph: "10\n15\n21", go: tvGo }].map(({ label, val, set, ph, go }) => (
                <div key={label}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 7 }}><span style={{ fontSize: 13, color: T.textDim, fontFamily: "monospace", fontWeight: 600 }}>{label}</span><button onClick={go} style={{ fontSize: 13, color: T.accent, background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>↑ upload</button></div>
                  <textarea rows={8} placeholder={ph} value={val} onChange={e => set(e.target.value)} style={inputSt} />
                </div>
              ))}
            </div>
          )}

          {/* Freeform info box */}
          {isFreeform && (
            <div style={{ fontSize: 13, color: T.purple, marginBottom: 10, padding: "10px 14px", background: T.purpleLt, borderRadius: 8, border: "1px solid " + T.purple + "33", lineHeight: 1.7 }}>
              <strong>How it works:</strong> Extracts capitalized proper nouns from each sentence as vertices; each sentence becomes a hyperedge.
              For better accuracy, use the <strong>AI Prompt</strong> tool (available below after convert).
            </div>
          )}

          {/* Normal single textarea */}
          {!isCornell && (
            <div>
              {!isFreeform && <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}><button onClick={fGo} style={{ fontSize: 13, color: T.accent, background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>↑ upload file</button></div>}
              <textarea rows={fmt === "json" || fmt === "csr_json" ? 12 : 9} value={txt} onChange={e => setTxt(e.target.value)} placeholder={typeof EX[fmt] === "string" ? EX[fmt] : ""} style={inputSt} />
            </div>
          )}

          {/* Convert button */}
          <div style={{ marginTop: 20, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button onClick={parse} disabled={loading} style={{ padding: "12px 36px", borderRadius: 10, background: loading ? T.textFaint : T.accent, border: "none", color: "#fff", fontWeight: 700, fontSize: 16, cursor: loading ? "not-allowed" : "pointer", boxShadow: loading ? "none" : "0 3px 12px rgba(79,62,232,0.4)", transition: "all .2s" }}>
              {loading ? "Converting…" : "Convert →"}
            </button>
            {err && <span style={{ fontSize: 14, color: T.rose, fontWeight: 500 }}>⚠ {err}</span>}
            {warnings.length > 0 && <span style={{ fontSize: 13, color: T.amber }}>⚠ {warnings.length} warning{warnings.length !== 1 ? "s" : ""}: {warnings[0]}{warnings.length > 1 ? " …" : ""}</span>}
          </div>
        </div>

        {/* ── Stats bar ─────────────────────────────────────────────────────── */}
        {st && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 10, marginBottom: 24 }}>
            <StatCard label="Hyperedges" value={st.E} color={T.accent} />
            <StatCard label="Vertices" value={st.V} color={T.teal} />
            <StatCard label="Min card" value={st.min} color={T.textDim} />
            <StatCard label="Max card" value={st.max} color={T.amber} />
            <StatCard label="Avg card" value={st.avg} color={T.textDim} />
            <StatCard label="Timestamps" value={st.hasT ? "yes" : "no"} color={st.hasT ? T.green : T.textFaint} />
            <StatCard label="Weights" value={st.hasW ? "yes" : "no"} color={st.hasW ? T.purple : T.textFaint} />
          </div>
        )}

        {/* ── Mappings / Stats / Export tabs ────────────────────────────────── */}
        {finalHes && (
          <>
            <div style={{ display: "flex", gap: 4, marginBottom: 20, borderBottom: "1px solid " + T.border }}>
              {SECTIONS.map(sec => (
                <button key={sec.id} onClick={() => setActiveSection(sec.id)} style={{ padding: "10px 24px", border: "none", cursor: "pointer", background: "transparent", borderBottom: "3px solid " + (activeSection === sec.id ? sec.color : "transparent"), color: activeSection === sec.id ? sec.color : T.textDim, fontSize: 15, fontWeight: activeSection === sec.id ? 700 : 500, transition: "all .15s", marginBottom: -1 }}>
                  {sec.label}
                </button>
              ))}
            </div>

            {/* Mappings: 2×2 grid — h2v & v2h top, h2h & v2v bottom */}
            {activeSection === "mappings" && (
              <div>
                {/* Top row: h2v + v2h */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
                  <MappingBox title="h2v" color={T.accent} text={ht} rows={h2vRows} cols={["ID", "Time", "Vertices", "Weight", "Card."]} />
                  <MappingBox title="v2h" color={T.teal} text={vt} rows={v2hRows} cols={["Vertex", "Hyperedges", "Degree"]} />
                </div>
                {/* Bottom row: h2h + v2v */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                  <MappingBox title="h2h" color={T.amber} text={ht2} rows={h2hRows} cols={["Hyperedge", "Neighbors [shared]", "Degree"]} />
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: T.purple, marginBottom: 8, fontFamily: "monospace" }}>v2v</div>
                    <div style={{ border: "1px solid " + T.border, borderRadius: 10, overflow: "hidden", flex: 1 }}>
                      {v2v.length > 0 ? (
                        <>
                          <div style={{ overflowX: "auto", overflowY: "auto", maxHeight: 220 }}>
                            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontFamily: "monospace" }}>
                              <thead><tr>{["Vertex A", "Vertex B", "Shared Edges", "Co-weight"].map(c => (<th key={c} style={{ textAlign: "left", padding: "8px 12px", background: T.card, color: T.textDim, fontWeight: 600, fontSize: 11, textTransform: "uppercase", borderBottom: "1px solid " + T.border, whiteSpace: "nowrap" }}>{c}</th>))}</tr></thead>
                              <tbody>{v2vRows.slice(0, 80).map((row, i) => (<tr key={i} style={{ background: i % 2 ? T.card : T.surface }}>{row.map((cell, j) => (<td key={j} style={{ padding: "6px 12px", color: j < 2 ? T.purple : T.text, fontWeight: j < 2 ? 700 : 400, borderBottom: "1px solid " + T.border + "44" }}>{cell}</td>))}</tr>))}</tbody>
                            </table>
                          </div>
                          <div style={{ borderTop: "1px solid " + T.border, padding: "10px 12px", background: T.card }}>
                            <pre style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color: T.purple, whiteSpace: "pre-wrap", maxHeight: 60, overflowY: "auto", lineHeight: 1.6 }}>{v2vRows.slice(0, 5).map(r => r[0] + " — " + r[1] + " [w=" + r[3] + "]").join("\n")}</pre>
                          </div>
                        </>
                      ) : <div style={{ padding: 24, color: T.textFaint, fontSize: 13, textAlign: "center" }}>No co-membership edges<br />(need hyperedges with 2+ vertices)</div>}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Stats tab */}
            {activeSection === "stats" && (() => {
              const triads = countTriads(finalHes);
              const issues = validateHes(finalHes);
              return (
                <div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
                    <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 18, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
                      <BarChart data={st.cards} color={T.accent} label="Cardinality Distribution" />
                      <div style={{ marginTop: 8, fontSize: 12, color: T.textDim }}>Vertices per hyperedge</div>
                    </div>
                    <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 18, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
                      <BarChart data={st.degs} color={T.teal} label="Degree Distribution" />
                      <div style={{ marginTop: 8, fontSize: 12, color: T.textDim }}>Hyperedges per vertex</div>
                    </div>
                    <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 18, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
                      <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: .6, fontWeight: 600, marginBottom: 8 }}>Hyperedge Triads</div>
                      {triads != null ? <div style={{ fontSize: 32, fontWeight: 800, color: T.amber, fontFamily: "monospace", marginBottom: 4 }}>{triads.toLocaleString()}</div> : <div style={{ fontSize: 13, color: T.textDim, marginBottom: 4 }}>Too large to count</div>}
                      <div style={{ fontSize: 12, color: T.textDim, marginBottom: 14 }}>Triangles in the line graph</div>
                      <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: .6, fontWeight: 600, marginBottom: 8 }}>Validation {issues.length === 0 ? <span style={{ color: T.green }}>✓ Clean</span> : <span style={{ color: T.rose }}>{issues.length} issue{issues.length !== 1 ? "s" : ""}</span>}</div>
                      {issues.map((iss, i) => (<div key={i} style={{ fontSize: 12, color: T.rose, marginBottom: 4, lineHeight: 1.5 }}>⚠ {iss.msg}</div>))}
                      {issues.length === 0 && <div style={{ fontSize: 12, color: T.green }}>No duplicates or self-loops found.</div>}
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12 }}>
                    {[
                      { label: "Density", value: ((finalHes.length / Math.max(1, st.V * (st.V - 1) / 2)) * 100).toFixed(3) + "%", color: T.accent, desc: "Hyperedges / possible pairs" },
                      { label: "Max Degree", value: Math.max(...st.degs), color: T.teal, desc: "Most-connected vertex" },
                      { label: "Avg Degree", value: (st.degs.reduce((a, b) => a + b, 0) / Math.max(1, st.degs.length)).toFixed(2), color: T.amber, desc: "Average vertex degree" },
                      { label: "V2V Edges", value: v2v.length, color: T.purple, desc: "Co-membership graph edges" },
                    ].map(({ label, value, desc, color }) => (
                      <div key={label} style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 10, padding: "14px 16px", boxShadow: "0 2px 4px rgba(0,0,0,0.04)" }}>
                        <div style={{ fontSize: 10, color: T.textFaint, textTransform: "uppercase", letterSpacing: .8, marginBottom: 4, fontWeight: 600 }}>{label}</div>
                        <div style={{ fontSize: 22, fontWeight: 800, color, fontFamily: "monospace", lineHeight: 1, marginBottom: 4 }}>{value}</div>
                        <div style={{ fontSize: 11, color: T.textFaint }}>{desc}</div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Export tab */}
            {activeSection === "export" && (
              <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
                <div style={{ display: "flex", borderBottom: "1px solid " + T.border, overflowX: "auto" }}>
                  {EXPORTS.map(ex => (<button key={ex.id} onClick={() => setExpId(ex.id)} style={{ padding: "10px 16px", border: "none", cursor: "pointer", background: expId === ex.id ? T.card : "transparent", borderBottom: "2px solid " + (expId === ex.id ? T.accent : "transparent"), color: expId === ex.id ? T.accent : T.textDim, fontSize: 13, fontWeight: expId === ex.id ? 700 : 400, whiteSpace: "nowrap", transition: "all .15s" }}>{ex.label}</button>))}
                </div>
                <div style={{ padding: 20 }}>
                  <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
                    <button onClick={() => dl(curExp.fn, curExp.text())} style={{ padding: "8px 20px", borderRadius: 8, background: T.accent, border: "none", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>↓ Download {curExp.fn}</button>
                    <button onClick={() => { navigator.clipboard.writeText(curExp.text()); showNotice("Copied " + curExp.fn); }} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid " + T.border, background: "transparent", color: T.textDim, fontSize: 13, cursor: "pointer" }}>Copy</button>
                  </div>
                  <div style={{ background: T.card, borderRadius: 8, padding: 14, border: "1px solid " + T.border }}>
                    <div style={{ fontSize: 10, color: T.textFaint, textTransform: "uppercase", letterSpacing: .7, marginBottom: 6, fontWeight: 600 }}>Preview</div>
                    <pre style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color: T.accent, whiteSpace: "pre-wrap", maxHeight: 200, overflowY: "auto", lineHeight: 1.6 }}>{curExp.text().slice(0, 800)}{curExp.text().length > 800 ? "\n..." : ""}</pre>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* ── Visualization ─────────────────────────────────────────────────── */}
        {finalHes && finalHes.length > 0 && (
          <div style={{ marginTop: 40 }}>
            <Viz hyperedges={finalHes} vizLimit={vizLimit} setVizLimit={setVizLimit} />
          </div>
        )}

        {/* ── Advanced Tools (shown AFTER convert, data is preserved) ────────── */}
        {finalHes && (
          <div style={{ marginTop: 48 }}>
            <div style={{ fontSize: 13, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 14, fontWeight: 700 }}>
              Advanced Tools
            </div>
            {/* Tool selector pills */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
              {ADV_TOOLS.map(t => (
                <Pill key={t.id} label={t.label} sub={t.sub} active={advTool === t.id} color={t.color}
                  onClick={() => setAdvTool(prev => prev === t.id ? null : t.id)} />
              ))}
            </div>

            {/* Freeform tool */}
            {advTool === "freeform" && (
              <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 24, boxShadow: "0 2px 8px rgba(0,0,0,0.06)", marginBottom: 16 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: T.purple, marginBottom: 12 }}>Freeform / NLP Extraction</div>
                <div style={{ fontSize: 13, color: T.purple, marginBottom: 12, padding: "10px 14px", background: T.purpleLt, borderRadius: 8, border: "1px solid " + T.purple + "33", lineHeight: 1.7 }}>
                  Paste natural language text. Each sentence → one hyperedge. Capitalized proper nouns → vertices.<br />
                  This <strong>replaces</strong> the current graph. For better results use the AI Prompt tool.
                </div>
                <textarea rows={6} value={txt} onChange={e => setTxt(e.target.value)} placeholder={EX.freeform} style={inputSt} />
                <div style={{ marginTop: 12, display: "flex", gap: 10 }}>
                  <button onClick={applyFreeform} style={{ padding: "9px 24px", borderRadius: 8, background: T.purple, border: "none", color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Extract & Apply</button>
                </div>
              </div>
            )}

            {/* AI Prompt tool */}
            {advTool === "ai_prompt" && (
              <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 24, boxShadow: "0 2px 8px rgba(0,0,0,0.06)", marginBottom: 16 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: T.purple, marginBottom: 12 }}>AI Prompt Generator</div>
                <div style={{ fontSize: 13, color: T.purple, marginBottom: 12, padding: "10px 14px", background: T.purpleLt, borderRadius: 8, border: "1px solid " + T.purple + "33", lineHeight: 1.7 }}>
                  Paste your messy data below → copy the generated prompt → run it in Claude / ChatGPT / Gemini → paste the returned JSON into the <strong>JSON</strong> tab above → click Convert.
                </div>
                <textarea rows={7} value={aiText} onChange={e => setAiText(e.target.value)} placeholder={"Paper 1 has Alice, Bob, and Charlie.\nTransaction T10 includes Milk, Bread, Eggs.\nEvent EV1 includes P01, P02, P03."} style={inputSt} />
                <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <button onClick={copyAiPrompt} style={{ padding: "9px 24px", borderRadius: 8, background: T.purple, border: "none", color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>⬡ Copy AI Prompt</button>
                  <span style={{ fontSize: 13, color: T.textDim }}>→ paste result into the JSON tab, then Convert</span>
                </div>
                {aiText.trim() && (
                  <div style={{ marginTop: 16, background: "#1E1E2E", borderRadius: 10, padding: 14, maxHeight: 200, overflowY: "auto", border: "1px solid " + T.border }}>
                    <div style={{ fontSize: 10, color: "#888", textTransform: "uppercase", letterSpacing: .6, marginBottom: 6 }}>Generated prompt preview</div>
                    <pre style={{ margin: 0, fontSize: 11, fontFamily: "monospace", color: "#A0C0FF", whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{buildAiPrompt(aiText)}</pre>
                  </div>
                )}
              </div>
            )}

            {/* Custom Parser tool */}
            {advTool === "custom" && (
              <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 24, boxShadow: "0 2px 8px rgba(0,0,0,0.06)", marginBottom: 16 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: T.teal, marginBottom: 12 }}>Custom Parser Studio</div>
                <div style={{ fontSize: 13, color: T.textDim, marginBottom: 12, padding: "8px 12px", background: T.card, borderRadius: 8, border: "1px solid " + T.border, lineHeight: 1.7 }}>
                  Define <code>async function parseHypergraph(files, helpers)</code>. Return an array or object with <code>hyperedges</code> / <code>canonicalHyperedges</code>.<br />
                  Applying the result <strong>replaces</strong> the current graph. Helpers: <code>splitLines</code> · <code>unique</code> · <code>parseCSV</code>
                </div>
                <div style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center", flexWrap: "wrap" }}>
                  <button onClick={cfGo} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + T.teal, background: T.tealLt, color: T.teal, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>↑ Upload files</button>
                  {customFiles.length > 0 && <span style={{ fontSize: 13, color: T.textDim }}>{customFiles.length} file(s): {customFiles.map(f => f.name).join(", ")}</span>}
                  {customFiles.length > 0 && <button onClick={() => { setCustomFiles([]); setCustomResult(null); }} style={{ fontSize: 12, color: T.textDim, background: "none", border: "none", cursor: "pointer" }}>clear</button>}
                </div>
                <textarea rows={13} value={customCode} onChange={e => setCustomCode(e.target.value)} style={{ ...inputSt, fontFamily: "monospace", fontSize: 12 }} />
                <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                  <button onClick={runCustom} disabled={customRunning} style={{ padding: "9px 24px", borderRadius: 8, background: customRunning ? T.textFaint : T.teal, border: "none", color: "#fff", fontWeight: 700, fontSize: 14, cursor: customRunning ? "not-allowed" : "pointer" }}>
                    {customRunning ? "Running…" : "▶ Run Parser"}
                  </button>
                  {customResult && <button onClick={applyCustomResult} style={{ padding: "9px 20px", borderRadius: 8, background: T.green, border: "none", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Apply to graph →</button>}
                  {customErr && <span style={{ fontSize: 13, color: T.rose }}>⚠ {customErr}</span>}
                </div>
                {customLogs.length > 0 && (
                  <div style={{ marginTop: 12, background: "#1E1E2E", borderRadius: 8, padding: 12, maxHeight: 120, overflowY: "auto" }}>
                    <div style={{ fontSize: 10, color: "#888", textTransform: "uppercase", letterSpacing: .6, marginBottom: 6 }}>Console</div>
                    {customLogs.map((l, i) => <div key={i} style={{ fontSize: 12, fontFamily: "monospace", color: "#A0C0FF", lineHeight: 1.6 }}>{l}</div>)}
                  </div>
                )}
                {customResult && (
                  <div style={{ marginTop: 12, background: T.greenLt, border: "1px solid " + T.green + "44", borderRadius: 8, padding: 12 }}>
                    <div style={{ fontSize: 12, color: T.green, fontWeight: 600, marginBottom: 4 }}>
                      Preview — {Array.isArray(customResult) ? customResult.length : (customResult.canonicalHyperedges ?? customResult.hyperedges ?? []).length} hyperedges
                    </div>
                    <pre style={{ fontSize: 11, fontFamily: "monospace", color: T.text, margin: 0, whiteSpace: "pre-wrap", maxHeight: 100, overflowY: "auto" }}>
                      {JSON.stringify((Array.isArray(customResult) ? customResult : (customResult.canonicalHyperedges ?? customResult.hyperedges ?? [])).slice(0, 3), null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {/* Batch Updates tool */}
            {advTool === "batch" && (
              <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 24, boxShadow: "0 2px 8px rgba(0,0,0,0.06)", marginBottom: 16 }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: T.amber, marginBottom: 12 }}>Batch Updates</div>
                <div style={{ fontSize: 13, color: T.textDim, marginBottom: 12, padding: "10px 14px", background: T.card, borderRadius: 8, border: "1px solid " + T.border, lineHeight: 1.9 }}>
                  <strong>Commands:</strong><br />
                  <code>ADD_HYPEREDGE h5: A, B, C</code> &nbsp;·&nbsp; <code>REMOVE_HYPEREDGE h2</code><br />
                  <code>ADD_VERTEX h1: D</code> &nbsp;·&nbsp; <code>REMOVE_VERTEX h3: A</code><br />
                  <code>UPDATE_WEIGHT h4: 2.5</code> &nbsp;·&nbsp; <code>UPDATE_TIME h4: 2027</code> &nbsp;·&nbsp; <code>SET_ATTR h1: priority=high</code><br />
                  <span style={{ color: T.amber }}>Enable "Apply" to see changes live — the original convert result is always preserved.</span>
                </div>
                <textarea rows={8} value={batchText} onChange={e => setBatchText(e.target.value)}
                  placeholder={"ADD_HYPEREDGE h5: A, B, C\nREMOVE_HYPEREDGE h1\nADD_VERTEX h0: D\nREMOVE_VERTEX h2: A\nUPDATE_WEIGHT h0: 2.5\nUPDATE_TIME h0: 2027\nSET_ATTR h0: priority=high"} style={inputSt} />
                <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: T.textDim, cursor: "pointer" }}>
                    <input type="checkbox" checked={applyBatch} onChange={e => setApplyBatch(e.target.checked)} style={{ width: 16, height: 16, accentColor: T.accent }} />
                    Apply batch commands to current hypergraph
                  </label>
                  {batchUpdates.length > 0 && (
                    <span style={{ fontSize: 13, color: T.textDim }}>
                      {batchUpdates.filter(u => u.op !== "UNKNOWN").length} valid command{batchUpdates.filter(u => u.op !== "UNKNOWN").length !== 1 ? "s" : ""}
                      {batchUpdates.filter(u => u.op === "UNKNOWN").length > 0 && <span style={{ color: T.amber }}> · {batchUpdates.filter(u => u.op === "UNKNOWN").length} unknown</span>}
                    </span>
                  )}
                </div>
                {batchWarnings.length > 0 && applyBatch && (
                  <div style={{ marginTop: 12, padding: "10px 14px", background: T.amberLt, border: "1px solid " + T.amber + "55", borderRadius: 8 }}>
                    <div style={{ fontSize: 12, color: T.amber, fontWeight: 600, marginBottom: 4 }}>Warnings</div>
                    {batchWarnings.map((w, i) => <div key={i} style={{ fontSize: 12, color: T.amber, lineHeight: 1.7 }}>⚠ {w}</div>)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── Legend ────────────────────────────────────────────────────────── */}
        <div style={{ marginTop: 48, display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 12 }}>
          {[
            { label: "h2v", color: T.accent, desc: "Hyperedge → vertex list." },
            { label: "v2h", color: T.teal, desc: "Vertex → hyperedge list. Inverted index." },
            { label: "h2h", color: T.amber, desc: "Hyperedge → neighbors sharing at least one vertex." },
            { label: "v2v", color: T.purple, desc: "Vertex → vertex co-membership projection." },
          ].map(({ label, color, desc }) => (
            <div key={label} style={{ padding: 16, background: T.surface, border: "1px solid " + T.border, borderRadius: 12, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
              <div style={{ fontFamily: "monospace", fontWeight: 800, color, fontSize: 15, marginBottom: 6 }}>{label}</div>
              <div style={{ fontSize: 13, color: T.textDim, lineHeight: 1.6 }}>{desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function App() { return <ErrorBoundary><AppCore /></ErrorBoundary>; }
