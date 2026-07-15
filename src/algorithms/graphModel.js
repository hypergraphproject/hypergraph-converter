// Converts a hypergraph (list of hyperedges) into a plain vertex-adjacency
// map so that ordinary vertex-level graph algorithms (BFS, DFS, connected
// components, and anything added later) can run on it without knowing
// anything about hyperedges.
//
// The technique used is the "2-section" (a.k.a. clique expansion): every
// pair of vertices that co-occurs in the same hyperedge becomes an edge.
// This is the standard way to run graph algorithms on a hypergraph.

/**
 * @param {Array<{id: string, vertices: Array<string|number>}>} hyperedges
 * @returns {Map<string, Set<string>>} vertex id (stringified) -> set of neighbor vertex ids
 */
export function buildAdjacencyList(hyperedges) {
  const adjacency = new Map();
  const ensure = v => {
    const key = String(v);
    if (!adjacency.has(key)) adjacency.set(key, new Set());
    return adjacency.get(key);
  };
  for (const h of hyperedges ?? []) {
    const verts = (h.vertices ?? []).map(String);
    // Every vertex gets an entry even if it has no co-members (isolated in this edge).
    verts.forEach(ensure);
    for (let i = 0; i < verts.length; i++) {
      for (let j = i + 1; j < verts.length; j++) {
        ensure(verts[i]).add(verts[j]);
        ensure(verts[j]).add(verts[i]);
      }
    }
  }
  return adjacency;
}

/**
 * @param {Array<{vertices: Array<string|number>}>} hyperedges
 * @returns {string[]} every distinct vertex id (stringified), in first-seen order
 */
export function getAllVertices(hyperedges) {
  const seen = new Set();
  const out = [];
  for (const h of hyperedges ?? []) {
    for (const v of h.vertices ?? []) {
      const key = String(v);
      if (!seen.has(key)) { seen.add(key); out.push(key); }
    }
  }
  return out;
}
