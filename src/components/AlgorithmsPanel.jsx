import { T } from "../theme.js";
import { Pill, StatCard } from "./ui.jsx";

function ResultsPanel({ algo }) {
  const { algorithmId, result, error } = algo;

  if (error) {
    return <div style={{ fontSize: 13, color: T.rose, padding: "12px 0" }}>⚠ {error}</div>;
  }
  if (!result) {
    return <div style={{ color: T.textFaint, fontSize: 13, textAlign: "center", padding: "28px 0" }}>Choose an algorithm and click Run.</div>;
  }

  if (algorithmId === "connected_components") {
    return (
      <div>
        <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
          <StatCard label="Components" value={result.count} color={T.accent} />
          <StatCard label="Largest" value={result.components[0]?.size ?? 0} color={T.teal} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 320, overflowY: "auto" }}>
          {result.components.map(c => (
            <div key={c.id} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "10px 12px", borderRadius: 10, border: "1px solid " + T.border, background: T.card }}>
              <div style={{ width: 12, height: 12, borderRadius: 3, background: c.color, marginTop: 3, flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: T.text, fontFamily: "monospace" }}>Component {c.id + 1} · {c.size} vertex{c.size !== 1 ? "es" : ""}</div>
                <div style={{ fontSize: 12, color: T.textDim, fontFamily: "monospace", wordBreak: "break-all", lineHeight: 1.6, marginTop: 2 }}>{c.vertices.join(", ")}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // BFS / DFS
  const step = result.steps?.[algo.animation.stepIndex];
  const visitedSoFar = step ? step.visited : result.visitOrder;
  return (
    <div>
      <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        <StatCard label="Start" value={result.startVertex} color={T.accent} />
        <StatCard label="Reached" value={result.reached} color={T.teal} />
        <StatCard label="Total vertices" value={result.total} color={T.textDim} />
      </div>
      <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8, fontWeight: 600 }}>
        Visit order {algo.animation.supported ? `(step ${Math.min(algo.animation.stepIndex + 1, visitedSoFar.length)} of ${result.visitOrder.length})` : ""}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 260, overflowY: "auto" }}>
        {result.visitOrder.map((v, i) => {
          const reached = visitedSoFar.includes(v);
          const isCurrent = step ? step.current === v : false;
          return (
            <div key={v} style={{
              padding: "4px 10px", borderRadius: 14, fontSize: 12, fontFamily: "monospace",
              border: "1px solid " + (isCurrent ? T.amber : reached ? T.accent : T.border),
              background: isCurrent ? T.amberLt : reached ? T.accentLt : "transparent",
              color: isCurrent ? T.amber : reached ? T.accent : T.textFaint,
              fontWeight: reached ? 700 : 400,
            }}>
              {i + 1}. {v}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function AlgorithmsPanel({ algo }) {
  const { algorithms, algorithm, algorithmId, selectAlgorithm, vertices, startVertex, setStartVertex, run, animation } = algo;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div style={{ width: 4, height: 22, background: T.accent, borderRadius: 2 }} />
        <span style={{ fontSize: 17, fontWeight: 700, color: T.text }}>Algorithms</span>
      </div>

      <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 24, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
        <div style={{ fontSize: 12, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 10, fontWeight: 700 }}>Choose an algorithm</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
          {algorithms.map(a => (
            <Pill key={a.id} label={a.label} sub={a.sub} active={algorithmId === a.id} onClick={() => selectAlgorithm(a.id)} color={T.accent} />
          ))}
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 18 }}>
          {algorithm?.needsStartVertex && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: T.textDim }}>
              Start vertex
              <select
                value={startVertex ?? ""}
                onChange={e => setStartVertex(e.target.value)}
                style={{ padding: "7px 12px", borderRadius: 8, border: "1px solid " + T.border, fontSize: 13, fontFamily: "monospace", background: T.surface, color: T.text, outline: "none" }}
              >
                {vertices.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
          )}
          <button onClick={run} style={{ padding: "9px 24px", borderRadius: 8, background: T.accent, border: "none", color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>
            ▶ Run
          </button>

          {animation.supported && algo.result && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
              <button onClick={animation.stepBack} disabled={animation.stepIndex === 0} style={{ padding: "6px 12px", borderRadius: 7, border: "1px solid " + T.border, background: "transparent", color: T.textDim, fontSize: 13, cursor: animation.stepIndex === 0 ? "not-allowed" : "pointer" }}>⏮ step</button>
              {animation.isPlaying ? (
                <button onClick={animation.pause} style={{ padding: "6px 14px", borderRadius: 7, border: "1px solid " + T.amber, background: T.amberLt, color: T.amber, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>⏸ Pause</button>
              ) : (
                <button onClick={animation.play} style={{ padding: "6px 14px", borderRadius: 7, border: "1px solid " + T.green, background: T.greenLt, color: T.green, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>▶ Animate</button>
              )}
              <button onClick={animation.stepForward} disabled={animation.stepIndex >= animation.totalSteps - 1} style={{ padding: "6px 12px", borderRadius: 7, border: "1px solid " + T.border, background: "transparent", color: T.textDim, fontSize: 13, cursor: animation.stepIndex >= animation.totalSteps - 1 ? "not-allowed" : "pointer" }}>step ⏭</button>
            </div>
          )}
        </div>

        <ResultsPanel algo={algo} />
      </div>
    </div>
  );
}
