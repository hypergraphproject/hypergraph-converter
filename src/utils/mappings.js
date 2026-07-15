// Mapping builders (h2v/v2h/h2h/v2v/CSR), export-format serializers, and graph statistics.

import { tok, vcmp } from "./parsers.js";

export const buildH2V = hes => hes.map(h => ({ hid: h.id, vertices: [...h.vertices], time: h.time, weight: h.weight }));
export function buildV2H(hes) {
  const m = {}; hes.forEach(h => h.vertices.forEach(v => { const k = String(v); if (!m[k]) m[k] = []; m[k].push(h.id); }));
  return Object.entries(m).sort((a, b) => { const an = Number(a[0]), bn = Number(b[0]); return (!isNaN(an) && !isNaN(bn)) ? an - bn : a[0] < b[0] ? -1 : 1; }).map(([v, hs]) => ({ vid: tok(v), hyperedges: hs }));
}
export function buildH2H(hes) {
  const v2h = {}; hes.forEach(h => h.vertices.forEach(v => { if (!v2h[v]) v2h[v] = []; v2h[v].push(h.id); }));
  const adj = {}; hes.forEach(h => { adj[h.id] = new Set(); });
  hes.forEach(h => h.vertices.forEach(v => (v2h[v] || []).forEach(o => { if (o !== h.id) adj[h.id].add(o); })));
  return hes.map(h => { const ns = [...adj[h.id]].sort(); return { hid: h.id, neighbors: ns, sharedVertices: ns.map(nid => { const o = hes.find(x => x.id === nid); return o ? h.vertices.filter(v => o.vertices.map(String).includes(String(v))) : []; }) }; });
}
export function buildV2V(hes) {
  const edges = new Map();
  hes.forEach(h => { for (let i = 0; i < h.vertices.length; i++) for (let j = i + 1; j < h.vertices.length; j++) { const a = String(h.vertices[i]), b = String(h.vertices[j]); const key = [a, b].sort().join("|||"); if (!edges.has(key)) edges.set(key, { src: a, dst: b, weight: 0, hyperedges: [] }); const e = edges.get(key); e.weight += h.weight ?? 1; e.hyperedges.push(h.id); } });
  return [...edges.values()];
}
export function buildCSR(hes) {
  const allV = [...new Set(hes.flatMap(h => h.vertices.map(String)))].sort(vcmp);
  const vIdx = new Map(allV.map((v, i) => [v, i]));
  const offsets = [0]; const indices = [];
  hes.forEach(h => { h.vertices.forEach(v => indices.push(vIdx.get(String(v)) ?? 0)); offsets.push(indices.length); });
  return { vertexIds: allV, hyperedgeIds: hes.map(h => h.id), hyperedgeTimes: hes.map(h => h.time), hyperedgeWeights: hes.map(h => h.weight), h2vCSR: { rowType: "hyperedge", columnType: "vertex", offsets, indices } };
}

// ── Export helpers ─────────────────────────────────────────────────────────────
export const expH2V = r => r.map(x => x.hid + (x.time != null ? " [t=" + x.time + "]" : "") + (x.weight && x.weight !== 1 ? " @weight=" + x.weight : "") + ": " + x.vertices.join(", ")).join("\n");
export const expV2H = r => r.map(x => String(x.vid) + ": " + x.hyperedges.join(", ")).join("\n");
export const expH2H = r => r.map(x => x.hid + ": " + (x.neighbors.length ? x.neighbors.map((n, i) => n + "[shared: " + x.sharedVertices[i].join(",") + "]").join(", ") : "(none)")).join("\n");
export function expIncidence(hes) { const rows = ["hyperedge_id,vertex_id,time,weight"]; hes.forEach(h => h.vertices.forEach(v => rows.push(h.id + "," + v + "," + (h.time ?? "") + "," + (h.weight ?? 1)))); return rows.join("\n"); }
export function expBipartite(hes) { const rows = ["# Bipartite edge list", "source,target"]; hes.forEach(h => h.vertices.forEach(v => rows.push("V_" + v + ",H_" + h.id))); return rows.join("\n"); }
export function expClique(hes) { const rows = ["source,target,weight"], seen = new Set(); hes.forEach(h => { for (let i = 0; i < h.vertices.length; i++) for (let j = i + 1; j < h.vertices.length; j++) { const k = [String(h.vertices[i]), String(h.vertices[j])].sort().join(","); if (!seen.has(k)) { seen.add(k); rows.push(String(h.vertices[i]) + "," + String(h.vertices[j]) + "," + (h.weight ?? 1)); } } }); return rows.join("\n"); }
export function expMatrix(hes) { const allV = [...new Set(hes.flatMap(h => h.vertices.map(String)))].sort(vcmp); const header = ["vertex", ...hes.map(h => h.id)].join(","); const rows = allV.map(v => [v, ...hes.map(h => h.vertices.map(String).includes(v) ? "1" : "0")].join(",")); return [header, ...rows].join("\n"); }

export function expCSRCsv(csr) {
  if (!csr) return "";
  return [
    ["vertexIds", ...(csr.vertexIds ?? [])].join(","),
    ["hyperedgeIds", ...(csr.hyperedgeIds ?? [])].join(","),
    ["rowOffsets", ...(csr.h2vCSR?.offsets ?? [])].join(","),
    ["columnIndices", ...(csr.h2vCSR?.indices ?? [])].join(","),
    ["hyperedgeTimes", ...(csr.hyperedgeTimes ?? []).map(v => v ?? "")].join(","),
    ["hyperedgeWeights", ...(csr.hyperedgeWeights ?? []).map(v => v ?? 1)].join(","),
  ].join("\n");
}
export function expCanonicalJSON(hes, meta) {
  return JSON.stringify({
    metadata: { source: meta?.source ?? "Hypergraph Converter Studio", inputTypeDetected: meta?.fmt ?? "unknown", exportedAt: new Date().toISOString() },
    canonicalHyperedges: hes.map(h => ({ id: h.id, vertices: h.vertices, time: h.time ?? null, weight: h.weight ?? 1, attributes: h.attributes ?? {} }))
  }, null, 2);
}

export function computeStats(hes) {
  if (!hes.length) return null;
  const V = new Set(hes.flatMap(h => h.vertices.map(String)));
  const c = hes.map(h => h.vertices.length);
  const degMap = {}; hes.forEach(h => h.vertices.forEach(v => { const k = String(v); degMap[k] = (degMap[k] || 0) + 1; }));
  const degs = Object.values(degMap);
  return { E: hes.length, V: V.size, min: Math.min(...c), max: Math.max(...c), avg: (c.reduce((a, b) => a + b, 0) / c.length).toFixed(1), hasT: hes.some(h => h.time != null), hasW: hes.some(h => h.weight && h.weight !== 1), cards: c, degs };
}
export function countTriads(hes) {
  if (hes.length > 2000) return null;
  const v2h = {}; hes.forEach(h => h.vertices.forEach(v => { if (!v2h[v]) v2h[v] = []; v2h[v].push(h.id); }));
  const adj = {}; hes.forEach(h => { adj[h.id] = new Set(); });
  hes.forEach(h => h.vertices.forEach(v => (v2h[v] || []).forEach(o => { if (o !== h.id) adj[h.id].add(o); })));
  let count = 0;
  hes.forEach(h => { const ns = [...adj[h.id]]; for (let a = 0; a < ns.length; a++) for (let b = a + 1; b < ns.length; b++) { if (adj[ns[a]] && adj[ns[a]].has(ns[b])) count++; } });
  return Math.floor(count / 3);
}
export function validateHes(hes) {
  const issues = [];
  const sigMap = {}; hes.forEach(h => { const sig = [...h.vertices].map(String).sort().join("|"); if (!sigMap[sig]) sigMap[sig] = []; sigMap[sig].push(h.id); });
  Object.entries(sigMap).forEach(([sig, ids]) => { if (ids.length > 1) issues.push({ type: "duplicate", msg: "Duplicate hyperedges: " + ids.join(", ") + " share {" + sig.split("|").join(", ") + "}" }); });
  hes.forEach(h => { if (h.vertices.length === 1) issues.push({ type: "selfloop", msg: h.id + " has only 1 vertex (self-loop)" }); if (h.vertices.length === 0) issues.push({ type: "empty", msg: h.id + " is empty" }); });
  return issues;
}

