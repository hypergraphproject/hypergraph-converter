// Format parsers: turn raw pasted/uploaded text into a normalized hyperedge list.

export function tok(s) { const n = Number(s); return (String(s).trim() !== "" && !isNaN(n)) ? n : String(s).trim(); }
export function vcmp(a, b) { if (typeof a === typeof b) return a < b ? -1 : a > b ? 1 : 0; return typeof a === "number" ? -1 : 1; }
export function cleanToken(s) { return String(s ?? "").trim().replace(/^["']|["']$/g, ""); }
export function uniquePreserve(arr) { const seen = new Set(), out = []; for (const v of arr ?? []) { const c = cleanToken(v); if (c && !seen.has(c)) { seen.add(c); out.push(c); } } return out; }

export function extractMeta(line) {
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

export function normalizeHyperedges(raw) {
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
export function parseCornell(nv, sv, tv) {
  const nvA = nv.trim().split(/\s+/).map(Number), svA = sv.trim().split(/\s+/).map(tok);
  const tvA = tv ? tv.trim().split(/\s+/).map(Number) : null;
  let off = 0;
  return nvA.map((size, i) => { const he = { id: "h" + i, vertices: svA.slice(off, off + size), time: tvA ? tvA[i] : null, weight: 1 }; off += size; return he; });
}
export function parseSimple(t) {
  return t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).map((l, i) => {
    const { line: cl, meta } = extractMeta(l);
    const ci = cl.indexOf(":");
    if (ci === -1) throw new Error("Line " + (i + 1) + ": missing colon");
    const id = cleanToken(cl.slice(0, ci)) || "h" + i;
    const vertices = cl.slice(ci + 1).trim().split(/[\s,]+/).map(tok).filter(v => v !== "");
    return { id, vertices, time: meta.time != null ? meta.time : null, weight: Number(meta.weight ?? 1) };
  });
}
export function parseCSVFmt(t) {
  return t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#"))
    .map((l, i) => ({ id: "h" + i, vertices: l.trim().split(/[\s,]+/).map(tok).filter(v => v !== ""), time: null, weight: 1 }));
}
export function parseEdgeList(t) {
  return t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#"))
    .map((l, i) => { const p = l.trim().split(/\s+/).map(tok); return { id: "h" + i, vertices: p.slice(0, 2), time: null, weight: 1 }; });
}
export function parseJSON(t) {
  const d = JSON.parse(t);
  const arr = Array.isArray(d) ? d : (d.canonicalHyperedges ?? d.hyperedges ?? null);
  if (!arr) throw new Error("JSON must be an array or object with canonicalHyperedges/hyperedges.");
  return arr.map((x, i) => ({ id: cleanToken(x.id ?? x.hid ?? "h" + i) || "h" + i, vertices: x.vertices || x.nodes || x.members || [], time: x.time ?? x.timestamp ?? null, weight: Number(x.weight ?? 1) }));
}
export function parseIncidence(t) {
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
export function parseV2HText(t) {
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
export function parseH2HText(t) {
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
export function parseCSRJson(t) {
  let data; try { data = JSON.parse(t); } catch (e) { throw new Error("CSR JSON parse failed: " + e.message, { cause: e }); }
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
export function parseCSRCsv(t) {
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
export function parseAdjList(t) {
  const hes = [];
  t.trim().split("\n").filter(l => l.trim() && !l.startsWith("#")).forEach(l => {
    const p = l.replace(":", "").trim().split(/[\s,]+/).map(tok).filter(v => v !== "");
    const src = p[0]; p.slice(1).forEach(dst => { hes.push({ id: "h" + hes.length, vertices: [src, dst], time: null, weight: 1 }); });
  });
  return hes;
}
export function parseFreeform(t) {
  const sentences = t.split(/[.!?]+/).map(s => s.trim()).filter(Boolean);
  return sentences.map((s, i) => {
    const verts = [...new Set(s.match(/\b[A-Z][a-zA-Z]*\b|\b\d+\b/g) ?? [])].filter(v => v.length > 1);
    return { id: "h" + i, vertices: verts.length ? verts : s.split(/\s+/).slice(0, 3), time: null, weight: 1 };
  }).filter(h => h.vertices.length > 0);
}

// Dispatcher used by the agent layer to run the right parser for a given
// format id without duplicating the format→parser mapping.
export function parseInputFormat(format, { text = "", nverts = "", simplices = "", times = "" } = {}) {
  if (format === "cornell") {
    if (!nverts || !simplices) throw new Error("nverts and simplices required.");
    return parseCornell(nverts, simplices, times || null);
  }
  if (format === "simple") return parseSimple(text);
  if (format === "incidence") return parseIncidence(text);
  if (format === "csv") return parseCSVFmt(text);
  if (format === "edgelist") return parseEdgeList(text);
  if (format === "json") return parseJSON(text);
  if (format === "v2h") return parseV2HText(text);
  if (format === "h2h") return parseH2HText(text);
  if (format === "csr_json") return parseCSRJson(text);
  if (format === "csr_csv") return parseCSRCsv(text);
  if (format === "adjlist") return parseAdjList(text);
  if (format === "freeform") return parseFreeform(text);
  if (format === "batch") return [];
  throw new Error(`The ${format} route cannot be parsed directly.`);
}

// Auto-detect
export function autoDetect(text) {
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

