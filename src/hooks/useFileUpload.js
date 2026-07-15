import React, { useRef } from "react";

export function useUpload(cb) {
  const r = useRef(null);
  const go = () => r.current?.click();
  const el = React.createElement("input", { type: "file", accept: ".txt,.csv,.json", ref: r, style: { display: "none" }, onChange: e => { const f = e.target.files?.[0]; if (!f) return; const rd = new FileReader(); rd.onload = ev => cb(ev.target.result, f); rd.readAsText(f); e.target.value = ""; } });
  return [el, go];
}
export function useMultiUpload(cb) {
  const r = useRef(null);
  const go = () => r.current?.click();
  const el = React.createElement("input", { type: "file", accept: ".txt,.csv,.json,.tsv", multiple: true, ref: r, style: { display: "none" }, onChange: e => { const files = [...e.target.files]; if (!files.length) return; Promise.all(files.map(f => new Promise(res => { const rd = new FileReader(); rd.onload = ev => res({ name: f.name, text: ev.target.result, size: f.size, type: f.type }); rd.readAsText(f); }))).then(cb); e.target.value = ""; } });
  return [el, go];
}
