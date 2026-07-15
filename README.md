# Hypergraph Converter Studio

A browser-based workspace for parsing, validating, visualizing, mapping, and
exporting hypergraphs in multiple formats — with an optional offline AI
assistant and a growing library of graph algorithms.

Live site: https://hypergraphproject.github.io/hypergraph-converter/

## What's here

- **11 input formats** — H2V/Simple, Cornell/SNAP, Incidence List, CSV, Edge
  List, JSON, V2H, H2H, CSR (JSON/CSV), Adjacency List, and Freeform/NLP —
  plus auto-detection, a batch-update mini-language, and a sandboxed
  custom-JS parser (runs in a Web Worker).
- **Mappings & exports** — h2v, v2h, h2h, v2v, CSR, incidence/bipartite/
  clique/matrix CSV, canonical JSON, and plain-text mappings.
- **Interactive visualization** — force/circular/grid layouts, hypergraph or
  line-graph view, zoom/pan/drag, search, and PNG export.
- **Algorithms** — Connected Components, Breadth-First Search, and
  Depth-First Search, with animated traversal on the visualization and a
  results panel. Built to grow: see [Adding algorithms](#adding-algorithms).
- **Deterministic route-agent chatbot** — an offline, keyword-driven
  assistant that can switch formats, report graph stats, guide file uploads,
  and drive confirmation-protected actions (clearing the graph, running a
  custom parser) — no model required.
- **Optional local-model assist** — Ollama or llama.cpp can propose a
  structured file-mapping for multi-file uploads, which is then auto-repaired
  and validated before it's ever used to generate parser code. The
  dashboard itself does not include model weights, launch executables from
  browser code, or download anything during startup — the model runs
  entirely through a local runtime you start yourself. See
  [MODEL_SETUP.md](MODEL_SETUP.md) for the full setup, privacy, and safety
  details.

## Run locally

```bash
npm install
npm run dev
```

Build a production bundle:

```bash
npm run build
```

Run the agent/local-model test suite:

```bash
npm test
```

Local Model Assist defaults to **Provider = None** — every format, the
route-agent chatbot, all algorithms, mappings, exports, and visualizations
work with no model runtime installed. To try the optional local-model
mapping assist, see [MODEL_SETUP.md](MODEL_SETUP.md) for the Ollama or
llama.cpp quick start (including the `run-with-ollama` /
`run-dashboard-with-llamacpp` launcher scripts in this folder).

## Project structure

```
src/
  App.jsx                 Top-level layout and state orchestration
  theme.js                 Design tokens (colors, shared input style)
  utils/                   Format parsers, mapping builders, exporters, custom-parser runner
  components/              Viz, AlgorithmsPanel, AgentChatPanel, shared UI atoms
  hooks/                    useFileUpload, useAlgorithms
  algorithms/               Pure graph-algorithm logic (see below) — no React
  agent/                    Deterministic route agent + local-model integration
tests/
  agent-local-model.test.mjs   Node-based test suite for the agent layer
server.py                  Optional local FastAPI backend (dev-only; not used by the deployed site)
```

## Adding algorithms

Algorithm logic lives entirely in `src/algorithms/`, independent of any
React component:

- `graphModel.js` — builds a plain vertex-adjacency map from a hypergraph
  (2-section / clique expansion). Every algorithm starts here.
- `traversal.js` — one shared BFS/DFS traversal core (the two only differ in
  whether the frontier is a queue or a stack), so new traversal-based
  algorithms never duplicate that logic.
- `bfs.js`, `dfs.js`, `connectedComponents.js` — the current algorithms,
  each a thin wrapper around the shared core.
- `registry.js` — a declarative list the UI reads to build its algorithm
  picker. **To add a new algorithm** (Shortest Path, Degree Distribution,
  Centrality, Hypergraph Statistics, Line Graph Construction, Hypergraph
  Dual, ...), write its logic as a new file in `src/algorithms/` and append
  one entry to this registry — the `AlgorithmsPanel` UI adapts automatically,
  no component changes required.

The `useAlgorithms` hook (`src/hooks/useAlgorithms.js`) is the only React
glue: it runs the selected algorithm, and hands the result to both the
`AlgorithmsPanel` (controls + results) and `Viz` (on-canvas highlighting and
animation) as shared state.

## Deployment

This is a static Vite build with no required server component; it deploys to
GitHub Pages from the `gh-pages` branch. The optional local-model assist
talks directly from the visitor's browser to a model runtime on their own
machine (`localhost`/private-network addresses only) — it never depends on
anything running on GitHub's servers, so the deployed site works identically
with or without a local model available.
