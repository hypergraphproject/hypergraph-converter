// A single generic traversal used by both BFS and DFS. The only difference
// between breadth-first and depth-first search is whether the next vertex
// comes off the front (queue) or the back (stack) of the frontier — so that
// is the one parameter this function exposes. Nothing else should implement
// its own walk of the adjacency map; extend this instead.

/**
 * @param {Map<string, Set<string>>} adjacency
 * @param {string} startVertex
 * @param {"bfs"|"dfs"} mode
 * @returns {{
 *   visitOrder: string[],
 *   edgesUsed: Array<{from: string, to: string}>,
 *   distances: Map<string, number>,
 *   steps: Array<{visited: string[], frontier: string[], current: string}>,
 * }}
 */
export function traverse(adjacency, startVertex, mode = "bfs") {
  const start = String(startVertex);
  const visitOrder = [];
  const edgesUsed = [];
  const distances = new Map();
  const steps = [];

  if (!adjacency.has(start)) {
    return { visitOrder, edgesUsed, distances, steps };
  }

  const visited = new Set([start]);
  distances.set(start, 0);
  // "frontier" is used as a queue for BFS (shift from front) and a stack for
  // DFS (pop from back) — same array, same push, different removal end.
  const frontier = [start];

  while (frontier.length > 0) {
    const current = mode === "dfs" ? frontier.pop() : frontier.shift();
    visitOrder.push(current);

    const neighbors = [...(adjacency.get(current) ?? [])].sort();
    const newlyDiscovered = [];
    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      distances.set(neighbor, (distances.get(current) ?? 0) + 1);
      edgesUsed.push({ from: current, to: neighbor });
      frontier.push(neighbor);
      newlyDiscovered.push(neighbor);
    }

    steps.push({
      visited: [...visitOrder],
      frontier: [...frontier],
      current,
      newlyDiscovered,
    });
  }

  return { visitOrder, edgesUsed, distances, steps };
}
