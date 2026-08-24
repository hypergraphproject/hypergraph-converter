// Mapping builders (h2v/v2h/h2h/v2v/CSR), export-format serializers, and graph statistics.

import { buildTwoSectionProjectionSafely, incidenceDensity, projectionDensity } from "../algorithms/projection.js";
import { vcmp } from "./parsers.js";
import { arrayMin, arrayMax } from "./numeric.js";

/**
 * RFC 4180-compatible CSV cell/row serialization (V7310-D08). A cell is
 * quoted whenever it contains the delimiter, a double quote, a line break,
 * or leading/trailing whitespace (unquoted leading/trailing spaces are
 * ambiguous on re-import — RFC 4180 leaves them untrimmed, but many
 * real-world parsers trim them, so quoting preserves the value exactly
 * either way). Embedded quotes are doubled per the RFC. Rows are joined
 * with CRLF, which is what the RFC specifies and what spreadsheet tools
 * expect; this is used consistently for every CSV export in this file.
 */
export function csvCell(value, delimiter = ",") {
  const s = value == null ? "" : String(value);
  const needsQuoting = s.includes(delimiter) || s.includes("\"") || s.includes("\n") || s.includes("\r") || /^\s|\s$/.test(s);
  if (!needsQuoting) return s;
  return "\"" + s.replace(/"/g, "\"\"") + "\"";
}

export function csvRow(cells, delimiter = ",") {
  return cells.map(cell => csvCell(cell, delimiter)).join(delimiter);
}

export function csvDocument(rows, delimiter = ",") {
  return rows.map(row => csvRow(row, delimiter)).join("\n");
}

export const buildH2V = hes => hes.map(h => ({ hid: h.id, vertices: [...h.vertices], time: h.time, weight: h.weight }));

export function buildV2H(hes) {
  const m = new Map();
  hes.forEach(h => h.vertices.forEach(v => {
    const k = String(v);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(h.id);
  }));
  return [...m.entries()]
    .sort((a, b) => {
      const an = Number(a[0]), bn = Number(b[0]);
      return (!isNaN(an) && !isNaN(bn)) ? an - bn : a[0] < b[0] ? -1 : 1;
    })
    .map(([v, hs]) => ({ vid: v, hyperedges: hs }));
}

export function buildH2H(hes) {
  const v2h = new Map();
  hes.forEach(h => h.vertices.forEach(v => {
    const k = String(v);
    if (!v2h.has(k)) v2h.set(k, []);
    v2h.get(k).push(h.id);
  }));
  const adj = new Map();
  hes.forEach(h => { adj.set(h.id, new Set()); });
  hes.forEach(h => h.vertices.forEach(v => (v2h.get(String(v)) || []).forEach(o => {
    if (o !== h.id) adj.get(h.id).add(o);
  })));
  const byId = new Map(hes.map(h => [h.id, h]));
  return hes.map(h => {
    const ns = [...adj.get(h.id)].sort();
    return {
      hid: h.id,
      neighbors: ns,
      sharedVertices: ns.map(nid => {
        const o = byId.get(nid);
        return o ? h.vertices.filter(v => o.vertices.map(String).includes(String(v))) : [];
      }),
    };
  });
}

export function buildV2V(hes) {
  const result = buildTwoSectionProjectionSafely(hes, { weightPolicy: "count_shared_hyperedges" });
  if (!result.ok) return [];
  return result.projection.edges;
}

// Structured version of buildV2V that lets callers tell "no edges" apart
// from "refused — the estimate was over budget" (V7310-D03), instead of
// both cases silently looking like an empty array.
export function buildV2VBounded(hes) {
  return buildTwoSectionProjectionSafely(hes, { weightPolicy: "count_shared_hyperedges" });
}

export function buildCSR(hes) {
  const allV = [...new Set(hes.flatMap(h => h.vertices.map(String)))].sort(vcmp);
  const vIdx = new Map(allV.map((v, i) => [v, i]));
  const offsets = [0];
  const indices = [];
  hes.forEach(h => {
    h.vertices.forEach(v => indices.push(vIdx.get(String(v)) ?? 0));
    offsets.push(indices.length);
  });
  return {
    vertexIds: allV,
    hyperedgeIds: hes.map(h => h.id),
    hyperedgeTimes: hes.map(h => h.time),
    hyperedgeWeights: hes.map(h => h.weight),
    h2vCSR: { rowType: "hyperedge", columnType: "vertex", offsets, indices },
  };
}

// Export helpers
export const expH2V = r => r.map(x => x.hid + (x.time != null ? " [t=" + x.time + "]" : "") + (x.weight && x.weight !== 1 ? " @weight=" + x.weight : "") + ": " + x.vertices.join(", ")).join("\n");
export const expV2H = r => r.map(x => String(x.vid) + ": " + x.hyperedges.join(", ")).join("\n");
export const expH2H = r => r.map(x => x.hid + ": " + (x.neighbors.length ? x.neighbors.map((n, i) => n + "[shared: " + x.sharedVertices[i].join(",") + "]").join(", ") : "(none)")).join("\n");
export const expV2V = r => r.map(x => x.src + " -- " + x.dst + " [shared: " + x.hyperedges.join(",") + ", weight=" + x.weight + "]").join("\n");

export function expIncidence(hes) {
  const rows = [["hyperedge_id", "vertex_id", "time", "weight"]];
  hes.forEach(h => h.vertices.forEach(v => rows.push([h.id, v, h.time ?? "", h.weight ?? 1])));
  return csvDocument(rows);
}

export function expBipartite(hes) {
  const rows = [["source", "target"]];
  hes.forEach(h => h.vertices.forEach(v => rows.push(["V_" + v, "H_" + h.id])));
  return "# Bipartite edge list\n" + csvDocument(rows);
}

export function expClique(hes) {
  const rows = [["source", "target", "weight"]];
  buildV2V(hes).forEach(edge => rows.push([edge.src, edge.dst, edge.weight]));
  return csvDocument(rows);
}

export function expMatrix(hes) {
  const allV = [...new Set(hes.flatMap(h => h.vertices.map(String)))].sort(vcmp);
  const rows = [["vertex", ...hes.map(h => h.id)]];
  allV.forEach(v => rows.push([v, ...hes.map(h => h.vertices.map(String).includes(v) ? "1" : "0")]));
  return csvDocument(rows);
}

export function expCSRCsv(csr) {
  if (!csr) return "";
  return csvDocument([
    ["vertexIds", ...(csr.vertexIds ?? [])],
    ["hyperedgeIds", ...(csr.hyperedgeIds ?? [])],
    ["rowOffsets", ...(csr.h2vCSR?.offsets ?? [])],
    ["columnIndices", ...(csr.h2vCSR?.indices ?? [])],
    ["hyperedgeTimes", ...(csr.hyperedgeTimes ?? []).map(v => v ?? "")],
    ["hyperedgeWeights", ...(csr.hyperedgeWeights ?? []).map(v => v ?? 1)],
  ]);
}

export function expCanonicalJSON(hes, meta) {
  const result = buildTwoSectionProjectionSafely(hes, { weightPolicy: "count_shared_hyperedges" });
  const projection = result.ok ? result.projection : { weightPolicy: "count_shared_hyperedges", edges: [] };
  return JSON.stringify({
    metadata: {
      source: meta?.source ?? "Hypergraph Converter Studio",
      inputTypeDetected: meta?.fmt ?? "unknown",
      exportedAt: new Date().toISOString(),
      projection: {
        type: "v2v_2_section",
        weightPolicy: projection.weightPolicy,
        edgeCount: projection.edges.length,
        ...(result.ok ? {} : { omitted: true, reason: `estimated ${result.estimatedPairs} candidate pairs exceeds the ${result.budget}-pair export budget`, estimatedPairs: result.estimatedPairs }),
      },
    },
    canonicalHyperedges: hes.map(h => ({
      id: h.id,
      vertices: h.vertices,
      time: h.time ?? null,
      weight: h.weight ?? 1,
      attributes: h.attributes ?? {},
    })),
    v2vProjection: projection.edges,
  }, null, 2);
}

// computeStats() runs on every graph load/change regardless of which tab is
// active (its density figures feed the agent's always-available graph
// summary), so its projection-density check uses a much smaller budget than
// the one used when the user explicitly opens the Mappings tab to view the
// full V2V table. This keeps ordinary loads fast (sub-second) even for a
// single large hyperedge, while an explicit request for the full V2V view
// still gets the larger budget. Either way, the result is a refusal
// (`null`), never a hang or a crash (V7310-D03).
const EAGER_STATS_PROJECTION_BUDGET = 50_000;

export function computeStats(hes) {
  if (!hes.length) return null;
  const V = new Set(hes.flatMap(h => h.vertices.map(String)));
  const c = hes.map(h => h.vertices.length);
  const degMap = new Map();
  hes.forEach(h => h.vertices.forEach(v => {
    const k = String(v);
    degMap.set(k, (degMap.get(k) || 0) + 1);
  }));
  const degs = [...degMap.values()];
  return {
    E: hes.length,
    V: V.size,
    min: arrayMin(c),
    max: arrayMax(c),
    avg: (c.reduce((a, b) => a + b, 0) / c.length).toFixed(1),
    hasT: hes.some(h => h.time != null),
    hasW: hes.some(h => h.weight && h.weight !== 1),
    cards: c,
    degs,
    incidenceDensity: incidenceDensity(hes),
    v2vProjectionDensity: projectionDensity(hes, EAGER_STATS_PROJECTION_BUDGET),
  };
}

export function countTriads(hes) {
  if (hes.length > 2000) return null;
  const v2h = new Map();
  hes.forEach(h => h.vertices.forEach(v => {
    const k = String(v);
    if (!v2h.has(k)) v2h.set(k, []);
    v2h.get(k).push(h.id);
  }));
  const adj = new Map();
  hes.forEach(h => { adj.set(h.id, new Set()); });
  hes.forEach(h => h.vertices.forEach(v => (v2h.get(String(v)) || []).forEach(o => {
    if (o !== h.id) adj.get(h.id).add(o);
  })));
  let count = 0;
  hes.forEach(h => {
    const ns = [...adj.get(h.id)];
    for (let a = 0; a < ns.length; a += 1) {
      for (let b = a + 1; b < ns.length; b += 1) {
        if (adj.get(ns[a])?.has(ns[b])) count += 1;
      }
    }
  });
  return Math.floor(count / 3);
}

export function validateHes(hes) {
  const issues = [];
  const sigMap = new Map();
  hes.forEach(h => {
    const sig = [...h.vertices].map(String).sort().join("|");
    if (!sigMap.has(sig)) sigMap.set(sig, []);
    sigMap.get(sig).push(h.id);
  });
  sigMap.forEach((ids, sig) => {
    if (ids.length > 1) issues.push({ type: "duplicate", msg: "Duplicate hyperedges: " + ids.join(", ") + " share {" + sig.split("|").join(", ") + "}" });
  });
  hes.forEach(h => {
    if (h.vertices.length === 1) issues.push({ type: "singleton", msg: h.id + " has one vertex; this is a singleton hyperedge, not a graph self-loop." });
    if (h.vertices.length === 0) issues.push({ type: "empty", msg: h.id + " is empty" });
  });
  return issues;
}
