// AI-prompt helper (copy/paste workflow) and the sandboxed custom-parser Web Worker runner.
import { normalizeHyperedges } from "./parsers.js";


export function buildAiPrompt(text) {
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
export const DEFAULT_CUSTOM_PARSER = `// Define: async function parseHypergraph(files, helpers)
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

export function buildBatchCustomParserTemplate(batch) {
  const roleByName = Object.fromEntries((batch?.fileSummaries ?? []).map(summary => [summary.name, summary.role]));
  if (batch?.parseMode === "separate") {
    return `// Separate-file starter.
// The dashboard displays one active graph at a time. Select one file per run.
async function parseHypergraph(files, helpers) {
  const file = files[0];
  if (!file) return [];
  const hyperedges = [];
  for (const [index, line] of helpers.splitLines(file.text, { comments: true }).entries()) {
    const colon = line.indexOf(":");
    if (colon >= 0) {
      hyperedges.push({
        id: line.slice(0, colon).trim() || \`h\${index + 1}\`,
        vertices: helpers.unique(line.slice(colon + 1).split(/[\\s,]+/)),
      });
    }
  }
  return hyperedges;
}`;
  }

  return `// Combined-dataset starter generated from deterministic file-role checks.
// Reads every active file together and returns one canonical hypergraph.
async function parseHypergraph(files, helpers) {
  const roleByName = ${JSON.stringify(roleByName, null, 2)};
  const groups = new Map();
  const weights = new Map();
  const timestamps = new Map();

  const add = (edge, vertex) => {
    edge = String(edge ?? "").trim();
    vertex = String(vertex ?? "").trim();
    if (!edge || !vertex) return;
    if (!groups.has(edge)) groups.set(edge, new Set());
    groups.get(edge).add(vertex);
  };

  for (const file of files) {
    const role = roleByName[file.name] ?? "unknown";
    const rows = helpers.parseCSV(file.text);

    if (role === "weights" || role === "timestamps") {
      for (const row of rows) {
        const idKey = Object.keys(row).find(key => /^(hyper)?edge(_?id)?$|^id$/i.test(key));
        const valueKey = Object.keys(row).find(key => role === "weights" ? /weight/i.test(key) : /time|timestamp|date/i.test(key));
        if (idKey && valueKey) (role === "weights" ? weights : timestamps).set(String(row[idKey]), row[valueKey]);
      }
      continue;
    }
    if (["nodes", "metadata", "labels"].includes(role)) continue;

    if (rows.length) {
      for (const [index, row] of rows.entries()) {
        const keys = Object.keys(row);
        const edgeKey = keys.find(key => /hyperedge|edge(_?id)?/i.test(key));
        const vertexKey = keys.find(key => /vertex|node|member/i.test(key));
        const sourceKey = keys.find(key => /^source$/i.test(key));
        const targetKey = keys.find(key => /^target$/i.test(key));
        if (edgeKey && vertexKey) add(row[edgeKey], row[vertexKey]);
        else if (sourceKey && targetKey) {
          const edgeId = row.id || \`\${file.name}-\${index + 1}\`;
          add(edgeId, row[sourceKey]);
          add(edgeId, row[targetKey]);
        }
      }
      continue;
    }

    for (const [index, line] of helpers.splitLines(file.text, { comments: true }).entries()) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const edgeId = line.slice(0, colon).trim() || \`\${file.name}-\${index + 1}\`;
      for (const vertex of line.slice(colon + 1).split(/[\\s,]+/)) add(edgeId, vertex);
    }
  }

  return [...groups.entries()].map(([id, vertices]) => ({
    id,
    vertices: [...vertices],
    weight: Number(weights.get(id) ?? 1),
    time: timestamps.get(id) ?? null,
    attributes: {},
  }));
}`;
}

// Normalize any of the 4 return formats from custom parser into canonical hyperedges
export function normalizeCustomParserOutput(result) {
  if (!result || typeof result !== "object") throw new Error("Parser must return an object or array.");

  // Plain array
  if (Array.isArray(result)) {
    const { hyperedges, warnings } = normalizeHyperedges(result);
    return { hyperedges, warnings, source: "custom parser (array)" };
  }
  // canonicalHyperedges / hyperedges key
  if (Array.isArray(result.canonicalHyperedges) || Array.isArray(result.hyperedges)) {
    const arr = result.canonicalHyperedges ?? result.hyperedges;
    const { hyperedges, warnings } = normalizeHyperedges(arr);
    return { hyperedges, warnings, source: result.metadata?.source ?? "custom parser (canonical)" };
  }
  // h2v object
  if (result.h2v && typeof result.h2v === "object" && !Array.isArray(result.h2v)) {
    const raw = Object.entries(result.h2v).map(([id, vertices]) => ({ id, vertices, time: null, weight: 1, attributes: {} }));
    const { hyperedges, warnings } = normalizeHyperedges(raw);
    return { hyperedges, warnings, source: result.metadata?.source ?? "custom parser (h2v)" };
  }
  // incidences list
  if (Array.isArray(result.incidences)) {
    const groups = new Map();
    for (const row of result.incidences) {
      const edgeId = String(row.edge ?? row.hyperedge ?? row.hyperedge_id ?? "");
      const vertexId = String(row.node ?? row.vertex ?? row.vertex_id ?? "");
      if (!edgeId || !vertexId) continue;
      if (!groups.has(edgeId)) groups.set(edgeId, []);
      groups.get(edgeId).push(vertexId);
    }
    const raw = [...groups.entries()].map(([id, vertices]) => ({ id, vertices, time: null, weight: 1, attributes: {} }));
    const { hyperedges, warnings } = normalizeHyperedges(raw);
    return { hyperedges, warnings, source: result.metadata?.source ?? "custom parser (incidences)" };
  }
  throw new Error("Parser result must contain canonicalHyperedges, hyperedges, h2v, incidences, or be an array.");
}

export function runCustomParser(code, files) {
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

