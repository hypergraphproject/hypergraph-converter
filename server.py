"""
Hypergraph Studio — Python Backend
Run with: uvicorn server:app --reload --port 8000
Requires: pip install fastapi uvicorn python-multipart
"""
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import time, json

app = FastAPI(title="Hypergraph Studio API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Parsers ────────────────────────────────────────────────────────────────────

def parse_cornell(nverts_text: str, simplices_text: str, times_text: str = None):
    sizes  = list(map(int, nverts_text.split()))
    verts  = list(map(int, simplices_text.split()))
    times  = list(map(int, times_text.split())) if times_text else None
    hes, offset = [], 0
    for i, size in enumerate(sizes):
        hes.append({
            "id":       i,
            "vertices": verts[offset : offset + size],
            "time":     times[i] if times else None,
        })
        offset += size
    return hes

def parse_csv(text: str):
    hes = []
    for i, line in enumerate(text.strip().splitlines()):
        line = line.strip()
        if not line or line.startswith("#"): continue
        hes.append({"id": i, "vertices": list(map(int, line.split())), "time": None})
    return hes

def parse_edgelist(text: str):
    hes = []
    for i, line in enumerate(text.strip().splitlines()):
        line = line.strip()
        if not line or line.startswith("#"): continue
        parts = list(map(int, line.split()))
        hes.append({"id": i, "vertices": parts[:2], "time": None})
    return hes

def parse_json_data(text: str):
    data = json.loads(text)
    if not isinstance(data, list):
        raise ValueError("JSON must be an array")
    return [
        {
            "id":       d.get("id", i),
            "vertices": d.get("vertices") or d.get("nodes") or d.get("members") or [],
            "time":     d.get("time") or d.get("timestamp"),
        }
        for i, d in enumerate(data)
    ]

# ── Mapping builders ───────────────────────────────────────────────────────────

def build_h2v(hes):
    return [{"hid": h["id"], "vertices": h["vertices"], "time": h["time"]} for h in hes]

def build_v2h(hes):
    m = {}
    for h in hes:
        for v in h["vertices"]:
            m.setdefault(v, []).append(h["id"])
    return [{"vid": v, "hyperedges": hids} for v, hids in sorted(m.items())]

def build_h2h(hes):
    v2h = {}
    for h in hes:
        for v in h["vertices"]:
            v2h.setdefault(v, []).append(h["id"])
    adj = {h["id"]: set() for h in hes}
    for h in hes:
        for v in h["vertices"]:
            for other in v2h.get(v, []):
                if other != h["id"]:
                    adj[h["id"]].add(other)
    he_map = {h["id"]: h for h in hes}
    result = []
    for h in hes:
        neighbors = sorted(adj[h["id"]])
        shared = []
        for nid in neighbors:
            other = he_map.get(nid)
            sv = [v for v in h["vertices"] if v in set(other["vertices"])] if other else []
            shared.append(sv)
        result.append({"hid": h["id"], "neighbors": neighbors, "sharedVertices": shared})
    return result

def compute_stats(hes):
    if not hes: return {}
    all_v = set(v for h in hes for v in h["vertices"])
    cards = [len(h["vertices"]) for h in hes]
    return {
        "E":    len(hes),
        "V":    len(all_v),
        "min":  min(cards),
        "max":  max(cards),
        "avg":  round(sum(cards) / len(cards), 1),
        "hasT": any(h["time"] is not None for h in hes),
    }

def build_response(hes: list, t0: float) -> dict:
    """Build the standard response object from a list of hyperedges."""
    h2v  = build_h2v(hes)
    v2h  = build_v2h(hes)
    h2h  = build_h2h(hes)
    st   = compute_stats(hes)
    return {
        "stats":     st,
        "h2v":       h2v[:500],        # first 500 for the table display
        "v2h":       v2h[:500],
        "h2h":       h2h[:500],
        "h2v_full":  len(h2v),         # total count shown in the tab label
        "v2h_full":  len(v2h),
        "h2h_full":  len(h2h),
        "preview":   hes[:100],        # first 100 for the visualization
        "elapsed":   round(time.time() - t0, 2),
    }

# ── Routes ─────────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/convert/cornell")
async def convert_cornell(
    nverts:    UploadFile = File(...),
    simplices: UploadFile = File(...),
    times:     UploadFile = File(None),
):
    t0 = time.time()
    try:
        nv_text = (await nverts.read()).decode("utf-8")
        sv_text = (await simplices.read()).decode("utf-8")
        tv_text = (await times.read()).decode("utf-8") if times else None
        hes = parse_cornell(nv_text, sv_text, tv_text)
        return build_response(hes, t0)
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=400)

@app.post("/convert/text")
async def convert_text(
    format: str       = Form(...),
    text:   UploadFile = File(...),
):
    t0 = time.time()
    try:
        content = (await text.read()).decode("utf-8")
        if   format == "csv":      hes = parse_csv(content)
        elif format == "edgelist": hes = parse_edgelist(content)
        elif format == "json":     hes = parse_json_data(content)
        else:
            return JSONResponse({"error": f"Unknown format: {format}"}, status_code=400)
        return build_response(hes, t0)
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=400)

