// Erkennung im Hintergrund (nur bei "Aufnahme an"): gleiche Modelle und Rechnung wie in app.js, aber ohne das Video zu bremsen
// v2.1: Modelle je Aufgabe (pferd, reiterin, kopf) aus MODELLE in core.js, keine YOLO-Dateien
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const T = +new URL(import.meta.url).searchParams.get('t'); // Kerne wie in app.js (Messschalter ?threads=0)
ort.env.wasm.numThreads = self.crossOriginIsolated ? (T >= 1 ? T : Math.min(4, navigator.hardwareConcurrency || 2)) : 1;
const netz = {};
onmessage = async ({ data: m }) => {
  try {
    if (m.lade) { for (const [a, url] of Object.entries(m.lade)) netz[a] = await ort.InferenceSession.create(new Uint8Array(await (await fetch(url)).arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }); postMessage({ id: m.id }); return; }
    const s = netz[m.name], o = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', m.data, m.dims) }), out = {}, tr = [];
    for (const k in o) { const d = o[k].data.slice(); out[k] = { data: d, dims: o[k].dims }; tr.push(d.buffer); }
    postMessage({ id: m.id, out }, tr);
  } catch (e) { postMessage({ id: m.id, fehler: String(e.message || e) }); }
};
