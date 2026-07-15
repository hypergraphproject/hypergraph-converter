import { runBFS } from "./bfs.js";
import { runDFS } from "./dfs.js";
import { runConnectedComponents } from "./connectedComponents.js";

// Each entry is everything the AlgorithmsPanel needs to render a selector
// pill, ask for the right inputs, run the algorithm, and show a result.
// To add a new algorithm later (Shortest Path, Degree Distribution,
// Centrality, Hypergraph Statistics, Line Graph Construction, Hypergraph
// Dual, ...), append an entry here — the panel adapts automatically.
export const ALGORITHM_REGISTRY = [
  {
    id: "connected_components",
    label: "Connected Components",
    sub: "group vertices reachable from each other",
    needsStartVertex: false,
    supportsAnimation: false,
    run: (hyperedges) => runConnectedComponents(hyperedges),
  },
  {
    id: "bfs",
    label: "Breadth-First Search",
    sub: "explore level by level from a start vertex",
    needsStartVertex: true,
    supportsAnimation: true,
    run: (hyperedges, { startVertex }) => runBFS(hyperedges, startVertex),
  },
  {
    id: "dfs",
    label: "Depth-First Search",
    sub: "explore as deep as possible before backtracking",
    needsStartVertex: true,
    supportsAnimation: true,
    run: (hyperedges, { startVertex }) => runDFS(hyperedges, startVertex),
  },
];

export function getAlgorithm(id) {
  return ALGORITHM_REGISTRY.find(a => a.id === id) ?? null;
}
