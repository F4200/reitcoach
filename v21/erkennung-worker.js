// Erkennung im Hintergrund (nur bei "Aufnahme an"): gleiche Modelle und Rechnung wie in app.js, aber ohne das Video zu bremsen
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const T = +new URL(import.meta.url).searchParams.get('t'); // v2.0.14: Kerne wie in app.js (Messschalter ?threads=0)
ort.env.wasm.numThreads = self.crossOriginIsolated ? (T >= 1 ? T : Math.min(4, navigator.hardwareConcurrency || 2)) : 1;
const netz = {};
async function lade(name) {
  const teile = []; for (let i = 0; ; i++) { const r = await fetch(`../models/${name}.part${i}`); if (!r.ok) break; teile.push(new Uint8Array(await r.arrayBuffer())); }
  const n = teile.reduce((s, p) => s + p.length, 0), all = new Uint8Array(n); let o = 0; for (const p of teile) { all.set(p, o); o += p.length; }
  return ort.InferenceSession.create(all, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}
onmessage = async ({ data: m }) => {
  try {
    if (m.lade) { netz.seg = await lade('yolo11n-seg.onnx'); netz.pose = await lade('yolo11n-pose.onnx'); postMessage({ id: m.id }); return; }
    const o = await netz[m.name].run({ images: new ort.Tensor('float32', m.data, [1, 3, m.S, m.S]) });
    const out0 = o.output0.data.slice(), out1 = o.output1?.data.slice();
    postMessage({ id: m.id, out: { out0, out1 } }, [out0.buffer, ...(out1 ? [out1.buffer] : [])]);
  } catch (e) { postMessage({ id: m.id, fehler: String(e.message || e) }); }
};
