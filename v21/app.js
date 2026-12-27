import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
import { Coach, RULES, Lektion, Bildpruefung, BILD, GANG_REL, VERFOLGUNG, MODELLE, SCHWENK, BEINE, GANG2, STUFEN, Stufenwahl, Reaktion, REAKTION } from './core.js?v=2.1.2';
import { Lage, LAGE_TEXT } from './lage.js?v=2.1.2';
import { Aufnahme, MIKRO, gefunden, loeschen, teilen, alsDatei, speichern, kopfSpeichern, benennen, einheitName } from './aufnahme.js?v=2.0.14';

const $ = id => document.getElementById(id);
const vid = $('vid'), ov = $('ov'), ctx = ov.getContext('2d');
const status = t => $('status').textContent = t;

// ---------- Schalter der Startseite (werden gemerkt) ----------
const OPT = { mw: false, rec: false, beine: true, reagiert: false, reiter: '', lektion: '', ...(() => { try { return JSON.parse(localStorage.getItem('rc21_u_opt') || '{}'); } catch { return {}; } })() };
const optSpeichern = () => { OPT.mw = $('mw').checked; OPT.rec = $('rec').checked; OPT.beine = $('beine').checked; OPT.reagiert = $('reagiert').checked; OPT.reiter = $('kz').value.trim().slice(0, 6); OPT.lektion = $('lek-wahl').value || OPT.lektion; try { localStorage.setItem('rc21_u_opt', JSON.stringify(OPT)); } catch { } };
$('mw').checked = !!OPT.mw; $('rec').checked = !!OPT.rec; $('beine').checked = OPT.beine !== false; $('reagiert').checked = OPT.reagiert === true; $('kz').value = OPT.reiter;

// ---------- Modelle laden ----------
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
// v2.0.14: Messschalter über die Adresse (nur für Tests): ?threads=0 (ein Kern), ?box=1|2|3 (Pferdebox jedes n-te Bild), ?regel=alt
const Q = new URLSearchParams(location.search);
const THREADS = Q.get('threads') === '0' || !self.crossOriginIsolated ? 1 : Math.min(4, navigator.hardwareConcurrency || 2);
ort.env.wasm.numThreads = THREADS;
if (+Q.get('box') >= 1) VERFOLGUNG.SEG_JEDES = Math.round(+Q.get('box'));
if (Q.get('regel') === 'alt') GANG_REL.AN = GANG2.AN = false; if (Q.get('regel') === 'v2.0.14') GANG2.AN = false; // ohne Angabe: Regel vom 27.12.2026 (GANG2)
let seg = null; // v2.1: Sitzungen je Aufgabe { pferd, reiterin, kopf } (Name seg bleibt als "geladen"-Zeichen)
const VERSION = 'v2.1.2-test';
let backend = 'CPU';
// v2.1: Modelle aus MODELLE (core.js), eine Datei je Aufgabe, keine YOLO-Dateien
const ladeDatei = async datei => new Uint8Array(await (await fetch(datei)).arrayBuffer());
const ladeHaupt = async () => {
  const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }, s = {}, A = Object.entries(MODELLE);
  for (const [i, [a, m]] of A.entries()) { status('Lade Modell ' + (i + 1) + '/' + A.length + ' …'); s[a] = await ort.InferenceSession.create(await ladeDatei(m.datei), opt); }
  seg = s; status('Bereit. (' + VERSION + ' · ' + backend + ')');
};
// Bei "Aufnahme an" rechnet die Erkennung in einem Worker, sonst ruckelt das aufgenommene Bild.
let hg = null; // Hintergrund-Erkennung: { w, frage(m) }
async function ladeHintergrund() {
  const w = new Worker(new URL('./erkennung-worker.js?v=2.1.2&t=' + THREADS, import.meta.url), { type: 'module' }), offen = new Map(); let nr = 0;
  const ab = t => { for (const o of offen.values()) o.rej(new Error(t)); offen.clear(); };
  w.onerror = e => ab(e.message || 'Worker-Fehler');
  w.onmessage = ({ data: m }) => { const o = offen.get(m.id); offen.delete(m.id); if (m.fehler) o?.rej(new Error(m.fehler)); else o?.res(m.out); };
  const frage = (m, tr) => new Promise((res, rej) => { offen.set(++nr, { res, rej }); w.postMessage({ ...m, id: nr }, tr || []); });
  status('Lade Modelle (Hintergrund) …');
  try { await frage({ lade: Object.fromEntries(Object.entries(MODELLE).map(([a, m]) => [a, new URL(m.datei, location.href).href])) }); } catch (e) { w.terminate(); throw e; }
  hg = { w, frage }; backend = 'CPU (Hintergrund)'; status('Bereit. (' + VERSION + ' · ' + backend + ')');
}
async function ladeErkennung() {
  const soll = $('rec').checked;
  if (soll && !hg) {
    try { await ladeHintergrund(); } catch (e) { console.warn('Hintergrund-Erkennung:', e.message); if (!seg) await ladeHaupt(); return; }
    const alt = seg; seg = null; if (alt) for (const x of Object.values(alt)) try { await x.release(); } catch { }
  } else if (!soll && (hg || !seg)) { hg?.w.terminate(); hg = null; backend = 'CPU'; if (!seg) await ladeHaupt(); }
}
let ready = Promise.resolve();
const erkennungNeu = () => ready = ready.then(ladeErkennung).catch(e => status('Fehler beim Laden: ' + e.message));
erkennungNeu();
// Zeitmessung je Bild: warten aufs Bild, Ausschnitt, je Modell, Rest
let zm = null; const zmStart = () => zm = { warten: [], ausschnitt: [], pferd: [], reiterin: [], kopf: [], beine: [], schwenk: [], gesamt: [] }, zmAdd = (k, v) => { if (zm) zm[k].push(v); };
const zmBericht = () => { if (!zm || !zm.gesamt.length) return null; const o = {}; for (const k in zm) { const a = zm[k]; o[k + '_ms'] = a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null; } for (const k of ['pferd', 'reiterin', 'kopf', 'beine']) o[k + '_laeufe_je_bild'] = +(zm[k].length / zm.gesamt.length).toFixed(2); return o; };
let msBeine = null;
let msSek = { pferd: [], reiterin: [], kopf: [], beine: [] }; // ms je Modell für die Messwerte je Sekunde
async function run(name, data, dims) { const w = performance.now(); try { return await run0(name, data, dims); } finally { const d = performance.now() - w; zmAdd(name, d); msSek[name]?.push(d); } }
async function run0(name, data, dims) {
  const netz = name === 'beine' ? BEINE.MODELL : name;
  if (hg) return hg.frage({ name: netz, data, dims });
  const s = seg[netz], o = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, dims) }), r = {};
  for (const k in o) r[k] = { data: o[k].data, dims: o[k].dims };
  return r;
}

// ---------- Ausschnitt fürs Modell ----------
const PC = {}; // Leinwand je Ausschnittgröße
// v2.0.14: Jede Auswertung arbeitet auf EINEM festgehaltenen Bild (fc) mit dessen Zeit, nicht auf dem laufenden Video.
// Ein dauernder requestVideoFrameCallback hält jedes neue Videobild sofort in einer zweiten Leinwand fest (Zeit aus den Bilddaten:
// Kamera captureTime, sonst presentationTime; Datei mediaTime). Die Auswertung nimmt das neueste davon ohne Warten.
let fc = document.createElement('canvas'), fcB = document.createElement('canvas'), neuB = null, vfcLauf = 0;
const RVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function malen(c) { const W = vid.videoWidth, H = vid.videoHeight; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } c.getContext('2d', { willReadFrequently: true }).drawImage(vid, 0, 0, W, H); } // Leinwand im Speicher: Ausschnitt lesen ohne Grafik-Rückweg
function bildFesthalten() { malen(fc); }
function bildZeitAus(now, md, uhr) {
  if (vid.srcObject) { let ms = md?.captureTime ?? md?.presentationTime ?? null, q = md?.captureTime != null ? 'captureTime' : md?.presentationTime != null ? 'presentationTime' : 'uhr'; if (ms == null || Math.abs(ms - uhr) > 1000) { ms = now ?? uhr; if (q !== 'uhr') q += ' (verworfen)'; } return { t: (ms - t0) / 1000, q, ms }; }
  return { t: md ? md.mediaTime : vid.currentTime, q: md ? 'mediaTime' : 'currentTime', ms: null };
}
function vfcStart() {
  if (!RVFC) return; const lauf = ++vfcLauf;
  const cb = (now, md) => { if (lauf !== vfcLauf || !running) return; const uhr = performance.now(); malen(fcB); neuB = { ...bildZeitAus(now, md, uhr), uhr }; vid.requestVideoFrameCallback(cb); };
  vid.requestVideoFrameCallback(cb);
}
function vfcStop() { vfcLauf++; neuB = null; }
// Nächstes Bild: liegt schon ein neues bereit, sofort (Leinwände tauschen); sonst warten (höchstens 500 ms, danach Uhr)
async function holeBild() {
  const w0 = performance.now();
  while (RVFC && !neuB && performance.now() - w0 < 500 && running) await new Promise(r => setTimeout(r, 4));
  if (neuB) { const b = neuB; neuB = null; [fc, fcB] = [fcB, fc]; return { t: b.t, uhr: performance.now(), q: b.q, versatz: b.ms != null ? performance.now() - b.ms : null }; }
  if (RVFC && running) vfcStart(); // z. B. nach Kamera-Neustart: Rückrufkette neu anstoßen
  const uhr = performance.now(); bildFesthalten(); const z = bildZeitAus(uhr, null, uhr); return { t: z.t, uhr, q: z.q, versatz: null };
}
// Zittern der Bildabstände (je Sekunde und gesamt)
let bz = null;
const bzStart = () => bz = { q: {}, dts: [], vs: [], sek: [], letzt: null };
function bzBild(fr) {
  if (!bz) return; bz.q[fr.q] = (bz.q[fr.q] || 0) + 1;
  if (bz.letzt !== null) { const dt = fr.t - bz.letzt; if (dt > 0 && dt < 2) { bz.dts.push(dt); bz.sek.push(dt); } }
  bz.letzt = fr.t; if (fr.versatz != null) bz.vs.push(fr.versatz);
}
const sdOf = a => { if (a.length < 2) return null; const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
const quant = (a, q) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
function bzBericht() {
  if (!bz || !bz.dts.length) return null; const d = bz.dts, m = d.reduce((x, y) => x + y, 0) / d.length, ms = v => v == null ? null : Math.round(v * 1000);
  return { quelle: bz.q, bilder: d.length + 1, abstand_mittel_ms: ms(m), zittern_sd_ms: ms(sdOf(d)), abstand_p95_ms: ms(quant(d, 0.95)), abstand_max_ms: ms(Math.max(...d)), bps_aus_abstand: +(1 / m).toFixed(1),
    versatz_uhr_bild_ms: bz.vs.length ? { mittel: Math.round(bz.vs.reduce((x, y) => x + y, 0) / bz.vs.length), p95: Math.round(quant(bz.vs, 0.95)) } : null };
}
function getPatch(box, w, h) { const w0 = performance.now(); try { return getPatch0(box, w, h); } finally { zmAdd('ausschnitt', performance.now() - w0); } }
function getPatch0(box, w, h) {
  const W = fc.width, H = fc.height, b = box || [0, 0, W, H], k = w + 'x' + h;
  const c = PC[k] ||= (() => { const cv = Object.assign(document.createElement('canvas'), { width: w, height: h }); return cv.getContext('2d', { willReadFrequently: true }); })();
  const bw = b[2] - b[0], bh = b[3] - b[1], sc = Math.min(w / bw, h / bh), ox = (w - bw * sc) / 2, oy = (h - bh * sc) / 2;
  c.fillStyle = 'rgb(114,114,114)'; c.fillRect(0, 0, w, h);
  c.drawImage(fc, b[0], b[1], bw, bh, ox, oy, bw * sc, bh * sc);
  const d = c.getImageData(0, 0, w, h).data, n = w * h, buf = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { buf[i] = d[j] / 255; buf[n + i] = d[j + 1] / 255; buf[2 * n + i] = d[j + 2] / 255; }
  return { data: buf, toF: (x, y) => [b[0] + (x - ox) / sc, b[1] + (y - oy) / sc] };
}
// v2.1: kleines Graubild des ganzen Bildes für den Schwenk aus dem Hintergrund
let grauC = null;
function grau() {
  const w0 = performance.now(), W = SCHWENK.BREITE, H = Math.max(8, Math.round(W * fc.height / fc.width));
  if (!grauC || grauC.canvas.height !== H) grauC = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
  grauC.drawImage(fc, 0, 0, W, H); const d = grauC.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (77 * d[j] + 150 * d[j + 1] + 29 * d[j + 2]) >> 8;
  zmAdd('schwenk', performance.now() - w0); return { d: g, w: W, h: H };
}
// v2.1: Drehsensor (Drehrate um die Senkrechte, Grad/s). Freigabe beim Antippen von Start; ohne Freigabe läuft alles weiter.
let drehStatus = 'nicht angefragt', drehSumme = 0, drehN = 0, schwer = null;
function drehEvent(e) {
  const r = e.rotationRate, g = e.accelerationIncludingGravity; if (!r || r.alpha == null) return;
  if (g && g.x != null) { const n = Math.hypot(g.x, g.y, g.z) || 1; schwer = [g.x / n, g.y / n, g.z / n]; }
  if (!schwer) return; drehSumme += r.beta * schwer[0] + r.gamma * schwer[1] + r.alpha * schwer[2]; drehN++; // beta um x, gamma um y, alpha um z
}
function drehFreigabe() { // muss direkt im Fingertipp laufen
  if (drehStatus === 'an') return; const an = () => { addEventListener('devicemotion', drehEvent); drehStatus = 'an'; };
  try { if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') DeviceMotionEvent.requestPermission().then(p => { if (p === 'granted') an(); else drehStatus = 'abgelehnt'; }).catch(e => drehStatus = 'Fehler: ' + e.message); else if (typeof DeviceMotionEvent !== 'undefined') an(); else drehStatus = 'nicht vorhanden'; } catch (e) { drehStatus = 'Fehler: ' + e.message; }
}
const drehJetzt = () => { if (!drehN || !vid.srcObject) return null; const v = drehSumme / drehN; drehSumme = 0; drehN = 0; return v; };

// ---------- Sprache ----------
// Ansagen als fertige Tondateien (laufen auf iOS über Kopfhörer wie Musik), Sprachsynthese nur als Notlösung
let tonBis = 0; // bis dahin läuft noch eine Ansage (performance.now)
let voice = null, muted = false, busyUntil = 0, nSaid = 0, unlocked = false, sIdx = { 'Coach startet.': 's00' };
// Web Audio: einmal per Fingertipp gestartet, danach dürfen Ansagen jederzeit kommen (iOS)
try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { } // auch bei Stumm-Schalter
const KZ_TEXT = { 'Die Zügel ruhig dran lassen, nicht zupfen.': 'K01' }; // Korrektur-Satz -> Kürzel in index-kuerzel.json
const TEXT_NEU = { 'Zügel gleichmäßig dran lassen, nicht zupfen.': 'Die Zügel ruhig dran lassen, nicht zupfen.' }; // Satz aus core.js -> Satz der Tondatei (core.js bleibt unverändert)
let actx = null, soundsReady = null, cur = null; const bufs = {}; let KZ = {}; // KZ: Kürzel (F01 …) -> Datei (s47 …)
async function loadSounds() {
  try { const j = await (await fetch('../sounds/index.json')).json(); sIdx = j;
    try { KZ = await (await fetch('../sounds/index-kuerzel.json')).json(); } catch { KZ = {}; }
    for (const [txt, k] of Object.entries(KZ_TEXT)) if (KZ[k]) sIdx[txt] = KZ[k]; // Töne nur für die Unterrichtsseite (index.json bleibt wie in v1.9.2)
    const names = [...new Set([...Object.values(j), ...Object.values(KZ)])];
    await Promise.all(names.map(async n => { try { const ab = await (await fetch('../sounds/' + n + '.mp3')).arrayBuffer(); bufs[n] = await actx.decodeAudioData(ab); } catch { } }));
    snd('Ton bereit (' + Object.keys(bufs).length + ' Ansagen geladen)');
  } catch (e) { snd('Ton-Fehler beim Laden: ' + e.message); }
}
// Tondatei abspielen (Name s..), gibt die Länge in Sekunden zurück; null = Datei fehlt
function playBuf(n) {
  const b = n && bufs[n]; if (!actx || !b) return null;
  if (actx.state !== 'running') actx.resume();
  const s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); if (rec?.mix) s.connect(rec.mix); s.start(); cur = s; tonBis = Math.max(tonBis, performance.now() + 1000 * b.duration);
  snd('Ton ok · ' + (++nSaid) + ' Ansagen · ' + actx.state); return b.duration;
}
function stopSound() { tonBis = 0; try { cur?.stop(); } catch { } cur = null; try { speechSynthesis.cancel(); } catch { } }
// Bluetooth wach halten (nur Lektion und Kurztest): fast unhörbarer Dauerton, damit der Kopfhörer nicht einschläft und das erste Wort fehlt
let btOsc = null;
function btStart() { // im Fingertipp aufrufen
  if (!actx || btOsc) return;
  try { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = 30; g.gain.value = 0.001; o.connect(g); g.connect(actx.destination); o.start(); btOsc = { o, g }; } catch { btOsc = null; }
}
function btStop() { if (!btOsc) return; try { btOsc.o.stop(); btOsc.o.disconnect(); btOsc.g.disconnect(); } catch { } btOsc = null; }
function keepAlive() { // stiller Dauerton hält Audio und Bluetooth wach
  const b = actx.createBuffer(1, actx.sampleRate, actx.sampleRate), s = actx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(actx.destination); s.start();
}
function pickVoice() {
  const v = speechSynthesis.getVoices().filter(x => x.lang && x.lang.toLowerCase().startsWith('de'));
  const score = x => (/premium|erweitert|enhanced/i.test(x.name) ? 4 : 0) + (/anna|helena|petra|markus|yannick/i.test(x.name) ? 2 : 0) + (x.localService ? 1 : 0);
  voice = v.sort((a, b) => score(b) - score(a))[0] || null;
}
speechSynthesis.onvoiceschanged = pickVoice; pickVoice();
const snd = t => { const e = $('snd'); if (e) e.textContent = t; };
function tts(text) {
  try { if (speechSynthesis.speaking) speechSynthesis.cancel(); speechSynthesis.resume(); } catch { }
  const u = new SpeechSynthesisUtterance(text); u.lang = 'de-DE'; if (voice) u.voice = voice; u.volume = 1;
  u.onstart = () => snd('Ton ok (Synth) · ' + (++nSaid)); u.onerror = e => snd('Ton-Fehler: ' + e.error);
  speechSynthesis.speak(u); tonBis = Math.max(tonBis, performance.now() + 900 + text.length * 70);
}
function speak(text) {
  busyUntil = performance.now() + 900 + text.length * 70;
  if (playBuf(sIdx[text]) === null) tts(text);
}
function unlock(quiet) { // muss direkt im Fingertipp laufen
  if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)(); keepAlive(); soundsReady = loadSounds(); if (!quiet) soundsReady.then(() => speak('Coach startet.')); }
  actx.resume();
  if (!unlocked) { unlocked = true; try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { } }
}
function say(text) {
  if (muted || performance.now() < busyUntil) return false;
  speak(text); return true;
}

// ---------- Ablauf ----------
const FREQ = { ruhig: { gapAny: 12, gapCat: 30, gapPraise: 24, maxPerMin: 3, gapCatSlow: 60 }, normal: { gapAny: 8, gapCat: 20, gapPraise: 16, maxPerMin: 5, gapCatSlow: 40 }, viel: { gapAny: 6, gapCat: 14, gapPraise: 10, maxPerMin: 8, gapCatSlow: 30 } };
// v2.1.2: Stufe voll / sparsam / minimal aus der laufend gemessenen Geschwindigkeit, höchstens STUFEN.MAX_BPS Bilder je s
let wahl = null, sz = null, ueb = [];
const stufenBericht = () => wahl && { stufe: wahl.name, max_bps: STUFEN.MAX_BPS, wechsel: wahl.log, s_je_stufe: wahl.s };
function stufeBild(r) {
  if (!wahl || !vid.srcObject) return; const w = performance.now(); sz ||= { w, n: 0, b: 0 }; sz.n++; if (r.beinLauf) sz.b++;
  const d = (w - sz.w) / 1000; if (d < 1) return; const v = wahl.name; if (d < 2.5) coach.stufe = wahl.sekunde((w - t0) / 1000, sz.n / d, sz.b >= sz.n / 2); wahl.s[v] = Math.round(10 * ((wahl.s[v] || 0) + d)) / 10; sz = { w, n: 0, b: 0 };
}
let coach = new Coach(FREQ.normal), running = false, t0 = 0, last = null, banner = null, log = [], stats, wake = null, echtzeit = false;
function resetStats() { optSpeichern(); BEINE.AN = $('beine').checked; wahl = new Stufenwahl(); wahl.s = {}; sz = null; ueb = []; msBeine = null; mwOn = haken.messwerte; $('fps').textContent = '–'; mw = []; mwT = []; mwA = null; learn = { samples: [], marks: [] }; lastSampleT = -9; stats = { frames: 0, horse: 0, ang: [], gait: {}, msgs: [], start: Date.now(), fault: {}, seen: {}, work: 0, maxWork: 0, lastT: null, walks: 0, prevG: null }; }

// ---------- Kamera und Mikro öffnen ----------
const KAMERA = { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } };
// Alle geöffneten Kamera-/Mikro-Spuren werden gemerkt: beim Stopp und vor jedem Start wird alles freigegeben, was noch läuft
const SPUREN = new Set();
const gum = async c => { const st = await navigator.mediaDevices.getUserMedia(c); st.getTracks().forEach(t => SPUREN.add(t)); return st; };
const offeneSpuren = () => [...SPUREN].filter(t => t.readyState === 'live');
function alleSpurenZu() { const n = offeneSpuren().length; for (const t of SPUREN) try { t.stop(); } catch { } SPUREN.clear(); return n; }
const tonArt = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch { } };
let mikro = null, mikroFehler = null, kamLog = [];
// v2.0.14: Immer das Mikro im Handy nehmen, nie das im Bluetooth-Kopfhörer (dessen Tonspur war stumm, Ansagen bleiben im Kopfhörer).
// Erst die Geräteliste (Namen gibt es erst nach der ersten Freigabe), dann gezielt per deviceId öffnen.
const MIK_INTERN = /iphone|ipad|eingebaut|integriert|built-?in|internal|interne?s? mikro/i, MIK_BT = /bluetooth|airpods|beats|jbl|headset|kopfh|hands-?free|buds|bose|sony|wh-|wf-/i;
async function mikroListe() { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch { return []; } }
const mikroWahl = l => l.find(d => MIK_INTERN.test(d.label)) || l.find(d => d.label && !MIK_BT.test(d.label) && !/^(default|standard)/i.test(d.deviceId)) || null;
async function handyMikro() {
  let l = await mikroListe(), d = mikroWahl(l);
  kamEintrag('Mikros: ' + (l.map(x => x.label || '?').join(', ') || 'keine Namen'), true);
  if (d) try { return await gum({ audio: { ...MIKRO, deviceId: { exact: d.deviceId } } }); } catch (e) { kamEintrag('Handy-Mikro gezielt', false, e); }
  const ton = await gum({ audio: MIKRO }), alt = ton.getAudioTracks()[0]; // erste Freigabe: jetzt gibt es Namen
  if (!alt || MIK_INTERN.test(alt.label)) return ton;
  l = await mikroListe(); d = mikroWahl(l);
  if (!d || d.label === alt.label) return ton;
  try { alt.stop(); return await gum({ audio: { ...MIKRO, deviceId: { exact: d.deviceId } } }); } catch (e) { kamEintrag('Handy-Mikro nach Freigabe', false, e); return gum({ audio: MIKRO }); }
}
// v2.0.12: Die Haken schalten nur das Mitschreiben. Die Kamera wird IMMER zuerst allein geöffnet (wie ohne Haken),
// das Mikro nur bei "Video" und nur, wenn die Kamera läuft. Beendet das Mikro die Kamera (iPhone), hat die Kamera Vorrang.
const kamEintrag = (schritt, ok, e) => kamLog.push({ ms: Math.round(performance.now()), schritt, ok, ...(e ? { fehler: ((e.name || '') + ' ' + (e.message || '')).trim() } : {}) });
const kamLebt = st => st?.getVideoTracks()[0]?.readyState === 'live';
async function oeffneKamera(mitMikro) {
  mikro = null; mikroFehler = null; kamLog = [];
  const rest = alleSpurenZu(); kamEintrag('vor dem Start offen: ' + rest + ' Spuren' + (rest ? ' (jetzt beendet)' : ''), true);
  tonArt('playback');
  let st = null;
  for (let i = 1; i <= 3 && !st; i++) {
    try { st = await gum({ video: KAMERA, audio: false }); kamEintrag('Kamera (Versuch ' + i + ')', true); }
    catch (e) { kamEintrag('Kamera (Versuch ' + i + ')', false, e); if (i < 3) await new Promise(r => setTimeout(r, 800 * i)); else throw e; }
  }
  if (!mitMikro) return st;
  tonArt('play-and-record');
  try { mikro = await handyMikro(); kamEintrag('Mikro (' + (mikro.getAudioTracks()[0]?.label || '?') + ')', true); }
  catch (e) { mikroFehler = e.name || String(e); kamEintrag('Mikro', false, e); tonArt('playback'); }
  await new Promise(r => setTimeout(r, 300));
  if (!kamLebt(st)) { // Mikro hat die Kamera beendet: Mikro zu, Kamera neu, Video ohne Mikro
    kamEintrag('Kamera nach Mikro beendet', false); mikroZu(); mikroFehler = 'Kamera hat Vorrang';
    st = await gum({ video: KAMERA, audio: false }); kamEintrag('Kamera neu (ohne Mikro)', true);
  }
  return st;
}
// Kamerabild ins Videoelement; play() darf hängen oder scheitern, entscheidend ist die laufende Spur
async function zeigeKamera(st) {
  vid.muted = true; vid.srcObject = st;
  try { await Promise.race([vid.play(), new Promise((_, r) => setTimeout(() => r(new Error('play() Zeitüberschreitung')), 5000))]); kamEintrag('Bild läuft', true); }
  catch (e) { kamEintrag('Bild abspielen', false, e); }
  return kamLebt(st);
}
function mikroZu() { mikro?.getTracks().forEach(t => t.stop()); mikro = null; tonArt('playback'); }
// Nach Stopp alles freigeben: Kamera, Mikro, Videoelement. Ergebnis kommt in den Bericht.
function freigeben() {
  vid.pause(); const n = alleSpurenZu(); mikro = null; vid.srcObject = null; vid.removeAttribute('src'); try { vid.load(); } catch { } tonArt('playback');
  return { spuren_beendet: n, offen_danach: offeneSpuren().length };
}

// ---------- Aufnahme ----------
let rec = null, recFehler = null, hinweisBis = 0;
function hinweis(text, dauer = 6000) { const e = $('hinweis'); e.textContent = text; e.hidden = !text; hinweisBis = performance.now() + dauer; if (text && isFinite(dauer)) setTimeout(() => { if (performance.now() >= hinweisBis - 50) e.hidden = true; }, dauer); }
// Haken beim Start (nur Mitschreiben): video = Video + Ton zum Teilen, messwerte = Messwerte + Diagnose je Sekunde
let haken = { video: false, messwerte: false }, freigabe = null;
let einheit = null; // { kennung, start_utc, name }: gemeinsamer Anfang aller Dateinamen dieser Einheit
const einheitSetzen = kennung => { const id = rec?.id ?? Date.now(); einheit = { kennung, start_utc: new Date(id).toISOString(), name: einheitName(kennung, id) }; };
const hakenText = h => 'Video ' + (h.video ? 'an' : 'aus') + ' · Messwerte ' + (h.messwerte ? 'an' : 'aus');
function starteAufnahme(mitBild, kennung) {
  recFehler = null; if (!haken.video) return;
  if (!mitBild) { recFehler = 'keine Kamera – keine Tonaufnahme'; return; } // keine Tonaufnahme ohne Kamera
  const A = rec = new Aufnahme({ vid, actx, mikro, mitBild, kennung, kopf: { version: VERSION, reiter: OPT.reiter, lektion_id: K?.kennung || null }, melde: t => hinweis(t), einblendung: () => ({
    zeit: mmss((performance.now() - t0) / 1000), gang: 'Gang roh ' + (last?.gaitRaw || '–') + ' / geglättet ' + (last?.gait || '–'),
    ansage: banner && performance.now() - banner.w < 3500 ? banner.msg[0] : '', hinweis: kam?.steht ? 'Kamerabild steht' : $('bildhinweis').hidden ? '' : $('bh-t').textContent }) });
  if (mikroFehler) A.merke('ohne Mikro (' + mikroFehler + ')');
  $('rec-an').hidden = false;
  A.start().catch(e => { recFehler = e.message; hinweis('Aufnahme nicht möglich: ' + e.message); $('rec-an').hidden = true; if (rec === A) rec = null; A.stop(); mikroZu(); });
  A.takt = setInterval(() => A.bericht({ version: VERSION, summary: null, ansagen: log, ...(K ? { lektion: lessonData() } : {}), ...mwData(), ...zusatz(), fertig: false, sent: false }, false), 30000);
}
// Zusatzfelder im Bericht
const technik = () => ({ beine: { an: BEINE.AN, modell: MODELLE[BEINE.MODELL].datei.split('/').pop(), jedes_n_bild: BEINE.JEDES, tempo_ab: BEINE.TEMPO_AB, nur_mitgeschrieben: !GANG2.AN }, modelle: Object.fromEntries(Object.entries(MODELLE).map(([a, m]) => [a, m.datei.split('/').pop()])), drehsensor: drehStatus, mitfuehren: VERFOLGUNG.MITFUEHREN, gangregel: GANG2.AN ? 'Tempo, Beine, Reiterin (27.12.2026)' : GANG_REL.AN ? 'relativ zur Box (v2.0.14)' : 'alt (v2.0.13)', box_jedes_n_bild: VERFOLGUNG.SEG_JEDES, threads: ort.env.wasm.numThreads, cross_origin_isolated: !!self.crossOriginIsolated, bildzeit_rvfc: RVFC });
const zusatz = () => ({ einheit, technik: { ...technik(), zeit_je_bild: zmBericht(), stufen: stufenBericht() }, uebergaenge: ueb, bildzeit: bzBericht(), reiter: OPT.reiter || null, lektion_id: K?.kennung || null, haken: { ...haken, text: hakenText(haken) }, kamera_oeffnen: kamLog, ...(freigabe ? { freigabe_nach_stopp: freigabe } : {}), ...(diag ? { diagnose: diagBericht() } : {}), ...(BP ? { bild: bildBericht() } : {}), ...(kam ? { kamera: kamBericht() } : {}), ...(rec ? { aufnahme: rec.info() } : recFehler ? { aufnahme: { art: 'keine', fehler: recFehler } } : {}) });

// ---------- Gemeinsame Bildprüfung (Logik: Bildpruefung in core.js): Ampel, Hinweis, Ansage, Pause der Lektion ----------
// Ein Takt für alles: erst Einfrieren/Kamera-Neustart (kamPruefen), dann Pferd/Reiter. Stehendes Bild zählt als "nicht erkannt".
let BP = null, bildSperre = {}, bildLog = [];
const BILD_TEXT = { B01: 'Ich kann euch gerade nicht sehen.', B02: 'Bitte zurück ins Bild.' };
const bildZeit = () => vid.srcObject || K ? (performance.now() - t0) / 1000 : vid.currentTime;
function bildStart(nurAnzeige) { BP = new Bildpruefung(bildZeit(), { nurAnzeige }); bildAnzeige(); }
let anh = null, anhLog = []; // "Lektion angehalten" nach 5 min ohne Bild
const freiJetzt = () => !!K && K.startPerf > 0 && K.lek.frei(planT());
function bildWeg() { BP = null; bildSperre = {}; bildLog = []; anh = null; anhLog = []; $('ampel').hidden = $('bildhinweis').hidden = true; }
function bildTakt() { kamPruefen(); lageTakt(); bildTick(); }
// Auftrag 2c Punkt 9: Kamera liefert hochkant -> einmal neu öffnen (wenn das Handy quer ist), sonst deutlicher Hinweis
let lage = null;
function lageTakt() {
  const k = kam; if (!k || !running || !vid.srcObject || k.laeuft) return; const e = (lage ||= new Lage()).pruefe(vid);
  $('quer').textContent = LAGE_TEXT; $('quer').hidden = !e.hinweis; if (e.neuStart) kamNeu(k);
}
function bildTick() {
  if (!BP || !running) return;
  const t = bildZeit(), e = BP.tick(t, kam?.steht ? Math.max(0.1, (performance.now() - kam.neuW) / 1000) : 0);
  if (e.neu === 'weg' && K && !freiJetzt()) bildPause(); // Abschnitt "frei": Planuhr läuft weiter, nur Ansagen sind gesperrt
  // 5 min ohne Bild: einmal Hinweis, Aufnahme pausiert (Lektion: Planuhr hält auch in "frei"); bei Rückkehr weiter
  if (!BP.nurAnzeige && BP.offen && !anh && t - BP.offen.ab >= BILD.ANHALTEN_S) {
    anh = { s: +t.toFixed(1), von_utc: new Date().toISOString(), bis_s: null }; anhLog.push(anh);
    hinweis(K ? 'Lektion angehalten – seit 5 min kein Bild' : 'Angehalten – seit 5 min kein Bild', Infinity); rec?.anhalten('bild'); if (K && !K.paused) bildPause();
  }
  if (anh && BP.zustand === 'da') { anh.bis_s = +t.toFixed(1); anh = null; hinweis(''); rec?.fortsetzen('bild'); }
  if (e.ansage.length) bildAnsage(e.ansage, t);
  bildAnzeige();
}
function bildAnsage(codes, t) {
  const B = BP, dauer = c => bufs[KZ[c]]?.duration ?? 0.9 + BILD_TEXT[c].length * 0.07; let w = Math.max(performance.now(), tonBis ? tonBis + 200 : 0);
  for (const c of codes) {
    const ab = w, n = KZ[c]; w += 1000 * dauer(c) + 100; bildLog.push({ s: +t.toFixed(1), code: n || 'TTS', text: BILD_TEXT[c] });
    setTimeout(() => {
      if (!running || BP !== B || B.ruhe) return;
      if (!muted && playBuf(n) === null) tts(BILD_TEXT[c]);
      if (K) noteLesson(K.lek.add(planT(), c, 'pause', dauer(c), BILD_TEXT[c]));
      else { banner = { msg: [BILD_TEXT[c], 'info'], w: performance.now() }; showBanner(); log.push({ t: Math.round(t), text: BILD_TEXT[c], kind: 'info', code: n || 'TTS', art: 'bild' }); $('cnt').textContent = 'Ansagen: ' + log.length; }
    }, Math.max(0, ab - performance.now()));
  }
  tonBis = w; busyUntil = Math.max(busyUntil, w);
}
const bildOk = () => !BP || BP.nurAnzeige || (BP.zustand === 'da' && performance.now() > tonBis + 200); // Planuhr darf laufen
function bildDarf(art) { return !BP || BP.darf(art, bildZeit()); }
const bildGesperrt = art => bildSperre[art] = (bildSperre[art] || 0) + 1;
function bildAnzeige() {
  const a = $('ampel'), h = $('bildhinweis'); a.hidden = !running || !(BP || K?.ohneBild);
  if (!BP) { a.className = ''; a.textContent = 'ohne Bild-Erkennung'; h.hidden = true; return; }
  a.className = BP.ampel(); a.textContent = BP.text();
  const zeig = !BP.nurAnzeige && !BP.ruhe && BP.zustand !== 'da'; h.hidden = !zeig; if (!zeig) return;
  const was = BP.steht ? 'Kamerabild steht' : !BP.pferd ? 'Kein Pferd im Bild' : !BP.reiter ? 'Kein Reiter im Bild' : 'Pferd und Reiter erkannt';
  const pause = K && BP.zustand === 'weg'; $('bh-t').textContent = pause ? 'Lektion pausiert' : was;
  $('bh-u').textContent = pause ? was + ' · geht von selbst weiter' : K ? 'Lektion startet, sobald Pferd und Reiter erkannt sind' : '';
}
// Erkennung fehlt oder ist ausgefallen: Lektion nur mit Ton weiter (wie ohne Kamera)
function bildAus(grund) {
  if (!K || !running) return; console.warn('Bilderkennung:', grund);
  BP?.nurAnzeige || (K.ohneBild = grund); BP = null; hinweis('Lektion läuft nur mit Ton: ' + grund, 10000); $('l-cam').textContent = 'Kamera: ohne Erkennung (nur Ton)'; bildAnzeige();
}
const ZAEHLWEISE = 'Beide Werte: Anteil der Sekunden, gleiche Zeit (ganze Einheit ohne Pausen von Hand). Eine Sekunde zählt, wenn in mindestens der Hälfte ihrer Bilder das Pferd (Pferd erkannt) bzw. Pferd und Reiter zusammen (Paar im Bild) erkannt sind. Paar ist nie größer als Pferd. Bis v2.0.12 anders gezählt, nicht direkt vergleichbar.';
function bildBericht() {
  const abs = s => new Date(Date.now() + 1000 * (s - bildZeit())).toISOString(), r = x => +x.toFixed(1), jetzt = BP.ende ?? bildZeit();
  return { nur_anzeige: BP.nurAnzeige, pferd_prozent: BP.prozent('Pferd'), paar_prozent: BP.prozent('Paar'), geprueft_s: BP.sekunden, zaehlweise: ZAEHLWEISE, start_nach_s: BP.startBei === null ? null : r(BP.startBei - BP.t0),
    ohne_bild: BP.luecken.filter(l => (l.bis ?? jetzt) - l.ab >= BILD.MIN_PAUSE_S).map(l => ({ weg_seit_s: r(l.von), erkannt_weg_s: r(l.ab), wieder_da_s: l.bis === null ? null : r(l.bis), dauer_s: r((l.bis ?? jetzt) - l.ab), ...(vid.srcObject ? { von_utc: abs(l.ab) } : {}) })),
    gesperrte_ansagen: { ...bildSperre, ...(K ? { hilfe: K.lek.gesperrt.hilfe, lob: K.lek.gesperrt.lob } : {}) }, bild_ansagen: bildLog,
    bild_ansagen_anzahl: BP.ansagen, bild_ansagen_unterdrueckt: BP.still, angehalten_5min: anhLog };
}
function bildRows() {
  if (!BP) return []; const b = bildBericht(), g = Object.entries(b.gesperrte_ansagen).filter(([, v]) => v), N = { lob: 'Lob', hilfe: 'Hilfe', korrektur: 'Korrektur', info: 'Gang/Info' };
  return [['Pausen ohne Bild', b.nur_anzeige ? 'aus (Kurztest)' : b.ohne_bild.length + (b.ohne_bild.length ? ' (' + b.ohne_bild.map(l => 'bei ' + mmss(l.erkannt_weg_s) + ', ' + Math.round(l.dauer_s) + ' s').join('; ') + ')' : '')],
    ['Gesperrte Ansagen', g.length ? g.map(([k, v]) => N[k] + ' ' + v).join(' · ') : '0'], ['Bild-Ansagen (höchstens 1 je Pause)', b.bild_ansagen_anzahl + (b.bild_ansagen_unterdrueckt ? ' · in ' + b.bild_ansagen_unterdrueckt + ' Pausen keine (Abstand unter ' + BILD.ANSAGE_S + ' s)' : '')],
    ...(b.angehalten_5min.length ? [['Angehalten (5 min ohne Bild)', b.angehalten_5min.map(a => 'bei ' + mmss(a.s) + (a.bis_s === null ? '' : ' bis ' + mmss(a.bis_s))).join('; ')]] : [])];
}

// ---------- Kamera-Einfrieren: 3 s kein neues Bild -> Hinweis und Kamera-Neustart (höchstens 3x je Einheit) ----------
const STEHT_S = 3, MAX_NEUSTART = 3;
let kam = null;
const kc = Object.assign(document.createElement('canvas'), { width: 64, height: 48 }), kx = kc.getContext('2d', { willReadFrequently: true });
const sek = () => +(K ? planT() : (performance.now() - t0) / 1000).toFixed(1);
function kamStatus() { const t = vid.srcObject?.getVideoTracks()[0]; if (!t) return { an: false }; const s = t.getSettings?.() || {}; return { an: true, name: t.label, zustand: t.readyState, stumm: t.muted, breite: s.width ?? vid.videoWidth, hoehe: s.height ?? vid.videoHeight, bilder_pro_s: s.frameRate ?? null }; }
function kamStart() { kamStop(); lage = new Lage(); kam = { start: kamStatus(), ereignisse: [], neustarts: 0, steht: null, alt: null, neuW: performance.now(), pruefW: performance.now(), laeuft: false }; if (kam.start.an) kam.timer = setInterval(bildTakt, 500); }
function kamStop() { if (kam) clearInterval(kam.timer); $('quer').hidden = true; }
const kamBericht = () => ({ status_start: kam.start, einfrier_ereignisse: kam.ereignisse.map(e => e === kam.steht ? { ...e, dauer_s: +((performance.now() - kam.neuW) / 1000).toFixed(1) } : e), neustarts: kam.neustarts, lage: lage?.bericht() ?? null });
function kamPruefen() {
  const k = kam, w = performance.now(); if (!k || !running) return;
  const pause = w - k.pruefW > 1500 || document.hidden; k.pruefW = w;
  kx.drawImage(vid, 0, 0, 64, 48); const d = new Uint32Array(kx.getImageData(0, 0, 64, 48).data.buffer), neu = !k.alt || d.some((v, i) => v !== k.alt[i]); k.alt = d;
  if (neu) {
    if (k.steht) { k.steht.dauer_s = +((w - k.neuW) / 1000).toFixed(1); k.steht.behoben = true; k.steht = null; hinweis('Kamera läuft wieder', 3000); }
    k.neuW = w; return;
  }
  if (pause && !k.steht) { k.neuW = w; return; } // Seite war kurz angehalten, kein Einfrieren
  if (w - k.neuW < STEHT_S * 1000) return;
  if (!k.steht) { k.steht = { s: +(sek() - (w - k.neuW) / 1000).toFixed(1), start_utc_ms: Math.round(Date.now() - (w - k.neuW)), dauer_s: null, neustarts: 0, behoben: false }; k.ereignisse.push(k.steht); k.versuchW = -1e9; }
  if (k.laeuft || w - k.versuchW < STEHT_S * 1000) return;
  if (k.neustarts >= MAX_NEUSTART) { hinweis('Kamerabild steht. Bitte Handy prüfen.', Infinity); return; }
  k.neustarts++; k.steht.neustarts++; hinweis('Kamerabild steht. Kamera startet neu (' + k.neustarts + ' von ' + MAX_NEUSTART + ') …', Infinity); kamNeu(k);
}
async function kamNeu(k) {
  k.laeuft = true; let zuSpaet = false;
  try {
    vid.srcObject?.getVideoTracks().forEach(t => t.stop());
    const p = gum({ video: KAMERA, audio: false }); p.then(st => { if (zuSpaet || !running || kam !== k) st.getTracks().forEach(t => t.stop()); }).catch(() => { });
    const st = await Promise.race([p, sleep(8000).then(() => { zuSpaet = true; throw new Error('Zeitüberschreitung'); })]);
    if (running && kam === k) { vid.srcObject = st; await Promise.race([vid.play(), sleep(3000)]); }
  } catch (e) { if (k.steht) k.steht.fehler = e.name === 'Error' ? e.message : e.name; }
  k.versuchW = performance.now(); k.laeuft = false;
}

async function startSession(src) {
  await checkUnsaved();
  await ready; if (!seg && !hg) return;
  haken = { video: $('rec').checked, messwerte: $('mw').checked }; freigabe = null;
  if (src === 'cam') {
    const st = await oeffneKamera(haken.video);
    await zeigeKamera(st);
  } else { alleSpurenZu(); kamLog = []; vid.srcObject = null; vid.muted = true; vid.src = URL.createObjectURL(src); vid.loop = false; mikro = null; mikroFehler = null; await vid.play(); }
  echtzeit = src !== 'cam' && (haken.video || Q.get('echtzeit') === '1'); // ?echtzeit=1: Datei in Echtzeit ohne Aufnahme (Messschalter) // Datei mit "Video": läuft in Echtzeit wie live (Bildrate wie am Handy messbar)
  if (!vid.srcObject && !echtzeit) { vid.pause(); vid.currentTime = 0; } // Datei: Bild fuer Bild (VIDEO_STEP), nicht in Echtzeit
  wakeAn('start');
  $('start').style.display = 'none'; $('panel').hidden = false; $('bar').hidden = false; $('report').style.display = 'none'; $('lmbar').hidden = !learnOn;
  coach = new Coach(FREQ[$('freq').value]); bzStart(); zmStart(); resetStats(); log = []; running = true; t0 = performance.now(); kam = null; recFehler = null; bildWeg(); diagStart();
  if (src === 'cam') { last = null; banner = null; kamStart(); starteAufnahme(true, 'frei'); }
  else if (echtzeit) { last = null; banner = null; starteAufnahme(true, 'datei'); }
  einheitSetzen(src === 'cam' ? 'frei' : 'datei'); bildStart(false);
  vid.onended = () => stopSession();
  loop();
}
const VIDEO_STEP = 1 / 15; // v2.0.14: Datei Bild für Bild mit 15 B/s (neue Gangregel braucht mindestens 10 B/s); Echtzeit-Datei: siehe echtzeit
const seek = x => new Promise(res => { let to; const done = () => { vid.removeEventListener('seeked', done); clearTimeout(to); res(); }; to = setTimeout(done, 3000); vid.addEventListener('seeked', done); vid.currentTime = x; });
async function loop() {
  let n = 0, tf = performance.now(), wB = -1e9; vfcStart();
  while (running) {
    if (vid.readyState < 2) { await new Promise(r => requestAnimationFrame(r)); continue; }
    if (kam?.steht) { await sleep(200); continue; } // stehendes Bild nicht auswerten
    let fr;
    if (!vid.srcObject && !echtzeit) { bildFesthalten(); fr = { t: vid.currentTime, uhr: performance.now(), q: 'Datei Bild für Bild', versatz: null }; }
    else { const rest = wB + 1000 / STUFEN.MAX_BPS - performance.now(); if (rest > 1) await sleep(rest); wB = performance.now(); if (!running) break; const w0 = wB; fr = await holeBild(); zmAdd('warten', performance.now() - w0); }
    if (!running) break;
    const t = fr.t; bzBild(fr); const wS = performance.now();
    const r = await coach.step(t, fc.width, fc.height, getPatch, run, { grau, dreh: drehJetzt() }); zmAdd('gesamt', performance.now() - wS);
    if (!running) break; if (diag) diag.erk++;
    if (BP) { BP.frame(bildZeit(), r); bildTick(); }
    stufeBild(r); if (r.uebergaenge) ueb.push(...r.uebergaenge.map(u => ({ ...u, ...(K && vid.srcObject ? { plan_s: +(planT() - (bildZeit() - u.s)).toFixed(1) } : {}) })));
    last = r; if (K) K.lastFrameW = performance.now(); record(r); sample(r); messwerte(r); draw(r); panel(r);
    if (r.msg && TEXT_NEU[r.msg[0]]) r.msg = [TEXT_NEU[r.msg[0]], r.msg[1]];
    if (r.msg) { const art = { p: 'lob', c: 'korrektur' }[r.msg[1]] || 'info'; if (!bildDarf(art)) { bildGesperrt(art); r.msg = null; } }
    if (r.msg && K) lessonCorrection(r.msg);
    else if (r.msg) { banner = { msg: r.msg, w: performance.now() }; say(r.msg[0]); $('cnt').textContent = 'Ansagen: ' + (log.length + 1); log.push({ t: Math.round(t), text: r.msg[0], kind: r.msg[1], code: sIdx[r.msg[0]] || 'TTS' }); }
    n++; const now = performance.now(); if (now - tf > 2000) { $('fps').textContent = (n * 1000 / (now - tf)).toFixed(1) + ' Bilder/s'; n = 0; tf = now; }
    if (!vid.srcObject && !echtzeit) { // Datei: nächstes Bild holen, am Ende Bericht
      const nt = t + VIDEO_STEP;
      if (!isFinite(vid.duration) || nt >= vid.duration - 0.05) { stopSession(); break; }
      await seek(nt); $('cnt').textContent = 'Ansagen: ' + log.length + ' · Video ' + Math.round(nt) + ' / ' + Math.round(vid.duration) + ' s';
    }
    await new Promise(r => setTimeout(r, 0));
  }
}
// ---------- Lernmodus: Messwerte je Sekunde + Markierungen ----------
// Messwerte der Gangerkennung je Sekunde (nur mit Häkchen auf der Startseite, für den Bericht)
// Jede Sekunde eine Zeile; fehlen die Gangwerte, steht der Grund dabei (z. B. "zu wenig Bilder": Gang braucht mindestens 2,5 B/s)
// v2.0.12: dazu Mittel der Bilder seit der letzten Zeile: Konfidenz Pferd/Reiter (0–1, null = nicht gefunden), Boxgröße Pferd als Anteil der Bildhöhe/-breite, Bilder mit Paar/alle
// v2.0.14 (neue Regel): pl, pg, pt = Bandleistung (halber Trabtakt, Galoppsprung, Trabtakt), asp_sd = Box-Form-Schwankung, f = Gipfel, zittern_ms = Streuung der Bildabstände in dieser Sekunde, bps = Bilder/s im 6-s-Fenster
const MW_FELDER = GANG_REL.AN ? ['s', 'pl', 'pg', 'pt', 'asp_sd', 'sprung', 'f', 'schwelle', 'gang_roh', 'gang_geglaettet', 'bps', 'zittern_ms', 'grund', 'pferd_conf', 'reiter_conf', 'box_h', 'box_b', 'paar_bilder', 'pose_bilder', 'box_neu_bilder', 'ms_pferd', 'ms_reiterin', 'ms_kopf', 'tempo', 'tempo_quer', 'tempo_tiefe', 'tempo_stufe', 'tempo_grund', 'kamera_dreh', 'drehrate', 'hand', 'hand_roh', 'hand_kam', 'hand_blick', 'hand_quer', 'reiterin_sicher_bilder', 'reiterin_grund', 'ms_beine', 'bein_bilder', 'bein_hz', 'bein_klar', 'bein_stimme', 'bein_bps', 'tempo5', 'tempo5_quer', 'tempo5_tiefe', 'reiterin_hz', 'reiterin_klar', 'gang_grund', 'gang_alte_regel', 'stufe']
  : ['s', 'asp_f', 'asp_sd', 'hip_f', 'head_f', 'gang_roh', 'gang_geglaettet', 'bps', 'grund', 'pferd_conf', 'reiter_conf', 'box_h', 'box_b', 'paar_bilder'];
let mwOn = false, mw = [], mwT = [], mwA = null;
const mwAcc = () => ({ n: 0, nB: 0, nS: 0, cp: [], cr: [], bh: [], bw: [], nSi: 0, nBe: 0, gr: {}, dreh: [] });
const mwMittel = a => a.length ? +(a.reduce((s, x) => s + x, 0) / a.length).toFixed(3) : null;
function messwerte(r) {
  if (!mwOn || (K && K.paused)) return;
  mwT.push(r.t); while (mwT.length && mwT[0] <= r.t - 4) mwT.shift();
  const A = mwA ||= mwAcc(); A.n++; if (r.hb && r.rider) A.nB++; if (r.segFrisch) A.nS++; if (r.beinLauf) A.nBe++;
  if (r.hb) { if (r.hconf != null) A.cp.push(r.hconf); if (vid.videoHeight) { A.bh.push((r.hb[3] - r.hb[1]) / vid.videoHeight); A.bw.push((r.hb[2] - r.hb[0]) / vid.videoWidth); } }
  if (r.rider?.conf != null) A.cr.push(r.rider.conf);
  if (r.reiterinSicher) A.nSi++; else if (r.reiterinGrund && r.hb) A.gr[r.reiterinGrund] = (A.gr[r.reiterinGrund] || 0) + 1; if (r.dreh != null) A.dreh.push(r.dreh);
  const s = Math.floor(K ? planT() : r.t); if (s < 0 || (mw.length && s <= mw[mw.length - 1][0])) return;
  for (let x = mw.length ? mw[mw.length - 1][0] + 1 : s; x < s; x++) mw.push(MW_FELDER.map((f, i) => i === 0 ? x : f === 'grund' ? 'keine Auswertung' : null));
  const w = coach.gw, z = v => v === undefined || v === null ? null : +v.toFixed(3), bps = +(mwT.length / 4).toFixed(1);
  const grund = w ? null : bps < 2.5 ? 'zu wenig Bilder' : !r.hb ? 'kein Pferd' : !r.rider ? 'kein Reiter' : 'Gang noch nicht berechnet';
  const a = mwA; mwA = null;
  if (GANG_REL.AN) { const zs = bz ? sdOf(bz.sek) : null; if (bz) bz.sek = [];
    mw.push([s, z(w?.pl), z(w?.pg), z(w?.pt), z(w?.sd_asp), z(w?.sprung), w?.f ?? null, w?.schwelle ?? null, r.gaitRaw || null, r.gait || null, w?.bps ?? bps, zs == null ? null : Math.round(zs * 1000), r.gangGrund || (w ? null : grund), mwMittel(a.cp), mwMittel(a.cr), mwMittel(a.bh), mwMittel(a.bw), a.nB + '/' + a.n, a.n, a.nS, ...msMittel(), z(r.bew?.tempo), z(r.bew?.quer), z(r.bew?.tiefe), r.bew?.tempo_stufe ?? null, r.bew?.tempo_grund ?? null, z(r.bew?.kam), mwMittel(a.dreh), r.bew?.hand ?? null, r.bew?.hand_roh ?? null, r.bew?.hand_kam ?? null, r.bew?.hand_blick ?? null, r.bew?.hand_quer ?? null, a.nSi + '/' + a.n, Object.entries(a.gr).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null, msBeine, a.nBe, r.bein?.hz ?? null, r.bein?.klar ?? null, r.bein?.stimme ?? null, r.bein?.bps ?? null, r.g2?.tempo ?? null, r.g2?.quer ?? null, r.g2?.tiefe ?? null, r.g2?.rhz ?? null, r.g2?.rklar ?? null, r.g2?.warum ?? null, r.gangAlt ?? null, coach.stufe.name]); return; }
  mw.push([s, z(w?.asp_f), z(w?.asp_sd), z(w?.hip_f), z(w?.head_f), r.gaitRaw || null, r.gait || null, bps, grund, mwMittel(a.cp), mwMittel(a.cr), mwMittel(a.bh), mwMittel(a.bw), a.nB + '/' + a.n]);
}
const msMittel = () => { const be = msSek.beine; msBeine = be.length ? Math.round(be.reduce((x, y) => x + y, 0) / be.length) : null; const o = ['pferd', 'reiterin', 'kopf'].map(k => { const a = msSek[k]; return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null; }); msSek = { pferd: [], reiterin: [], kopf: [], beine: [] }; return o; };
const mwData = () => mwOn ? { messwerte_felder: MW_FELDER, messwerte_je_s: mw } : {};
let learnOn = false, learn = { samples: [], marks: [] }, lastSampleT = -9;
const snap = r => { const m = r.m || {}, o = { t: +r.t.toFixed(1), gait: r.gait || null }; for (const k of ['ang', 'hy', 'ny', 'gaze', 'lean', 'hand', 'heel', 'elbow', 'wsd', 'wjit', 'angsd', 'flick']) o[k] = m[k] === null || m[k] === undefined ? null : +(+m[k]).toFixed(3); return o; };
function sample(r) { if (!learnOn || !r.m || r.t - lastSampleT < 1) return; lastSampleT = r.t; learn.samples.push(snap(r)); }
function mark(label) { if (!last || !last.m) return; learn.marks.push({ label, ...snap(last) }); const b = $('lm-info'); if (b) b.textContent = 'Markiert: ' + label + ' (' + learn.marks.length + ')'; }
function record(r) {
  stats.frames++; if (r.hb) stats.horse++;
  if (r.ang !== undefined) stats.ang.push(r.ang);
  if (r.gait) stats.gait[r.gait] = (stats.gait[r.gait] || 0) + 1;
  for (const [k, , , cat] of RULES) { const v = r.m?.[k]; if (v === null || v === undefined) continue; stats.seen[cat] = (stats.seen[cat] || 0) + 1; }
  for (const [k, test, , cat] of RULES) { const v = r.m?.[k]; if (v !== null && v !== undefined && test(v)) stats.fault[cat] = (stats.fault[cat] || 0) + 1; }
  // Arbeitsphasen ohne Schrittpause
  const dt = stats.lastT === null ? 0 : Math.min(2, r.t - stats.lastT); stats.lastT = r.t;
  if (r.gait === 'Trab' || r.gait === 'Galopp') { stats.work += dt; stats.maxWork = Math.max(stats.maxWork, stats.work); }
  else if (r.gait === 'Schritt' || r.gait === 'Halt') { if (stats.work > 30) stats.walks++; stats.work = 0; }
}
const GOOD = { kopf: 'Kopfhaltung', blick: 'Blick nach vorn', oberkoerper: 'Oberkörper aufrecht', hand: 'Handhöhe', handruhe: 'ruhige Hände', zuegel: 'gleichmäßige Anlehnung', ellbogen: 'Ellbogen weich', bein: 'Beinlage' };
const CAT = { kopf: ['Kopf/Hals (Nase hinter der Senkrechten)', 'Zügel länger lassen, Hand vor, Hals dehnen lassen.'], blick: ['Blick nach unten', 'Bewusst vorausschauen: nächster Buchstabe, nächste Linie.'], oberkoerper: ['Oberkörper', 'Groß machen, Schulterblätter zurück, ruhig sitzen.'], hand: ['Hände zu hoch', 'Hände tief und ruhig über dem Widerrist, Linie Ellbogen–Hand–Maul.'], zuegel: ['Zügel flackert (Hand zupft, Kopf unruhig)', 'Hand stehen lassen, gleichmäßig annehmen, nicht zupfen.'], handruhe: ['Hände unruhig', 'Hand stehen lassen, aus dem Sitz mitgehen, Bein macht die Arbeit.'], ellbogen: ['Arme gestreckt', 'Ellbogen locker an der Hüfte, Arm weich.'], bein: ['Bein/Absatz', 'Bein lang, Absatz unter die Hüfte.'] };

// ---------- Anzeige ----------
function fit() { const R = ov.getBoundingClientRect(), d = devicePixelRatio || 1; ov.width = R.width * d; ov.height = R.height * d; }
addEventListener('resize', fit); fit();
function draw(r) {
  const W = vid.videoWidth, H = vid.videoHeight, cw = ov.width, ch = ov.height;
  const sc = Math.min(cw / W, ch / H), ox = (cw - W * sc) / 2, oy = (ch - H * sc) / 2, P = (x, y) => [ox + x * sc, oy + y * sc];
  ctx.clearRect(0, 0, cw, ch); const lw = Math.max(3, cw / 300);
  if (r.seg) {
    const [a, b] = r.seg, v = [b[0] - a[0], b[1] - a[1]], top = P(a[0] - 0.5 * v[0], a[1] - 0.5 * v[1]), ext = P(b[0] + 0.4 * v[0], b[1] + 0.4 * v[1]);
    ctx.lineWidth = lw * 2; ctx.strokeStyle = r.ang > -9 ? '#2fbf6a' : r.ang > -16 ? '#f2b33d' : '#e2453b';
    ctx.beginPath(); ctx.moveTo(...top); ctx.lineTo(...ext); ctx.stroke();
    ctx.lineWidth = lw; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(...top); ctx.lineTo(top[0], ext[1]); ctx.stroke();
  }
  if (r.rider) {
    const k = r.rider.kp, c = r.rider.kc, sd = c[5] + c[11] >= c[6] + c[12] ? 0 : 1;
    ctx.lineWidth = lw * 1.5; ctx.strokeStyle = '#3ce07a';
    for (let [a, b] of [[3, 5], [5, 7], [7, 9], [5, 11], [11, 13], [13, 15]]) { a += sd; b += sd; if (c[a] > .4 && c[b] > .4) { ctx.beginPath(); ctx.moveTo(...P(...k[a])); ctx.lineTo(...P(...k[b])); ctx.stroke(); } }
  }
  showBanner();
}
function showBanner() {
  const bn = $('banner');
  if (banner && performance.now() - banner.w < 3500) { bn.style.display = 'block'; bn.textContent = banner.msg[0]; bn.style.background = { c: '#b8322ae6', p: '#25874be6', info: '#24599be6' }[banner.msg[1]]; }
  else bn.style.display = 'none';
}
const FMT = { ang: [v => (v > 0 ? '+' : '') + v.toFixed(0) + '°', v => v < -16], gaze: [v => v.toFixed(0) + '°', v => v > 27], lean: [v => (v > 0 ? '+' : '') + v.toFixed(0) + '°', v => v > 6 || v < -8], hand: [v => v.toFixed(2), v => v > 0.16], elbow: [v => v.toFixed(0) + '°', v => v > 146], heel: [v => v.toFixed(2), v => v > 0.36] };
const gangText = r => r?.gait || (r?.schneller ? 'schneller als Schritt' : 'unsicher');
function panel(r) {
  $('gait').textContent = 'Gangart: ' + gangText(r) + ' · ' + (r.bew?.hand === 'links' ? 'linke Hand' : r.bew?.hand === 'rechts' ? 'rechte Hand' : 'Hand unsicher') + (r.hb && !r.reiterinSicher ? ' · Reiterin nicht sicher' : '');
  for (const k in FMT) { const el = $('m-' + k), v = r.m?.[k]; if (v === null || v === undefined) { el.textContent = '–'; el.className = 'v'; } else { el.textContent = FMT[k][0](v); el.className = 'v ' + (FMT[k][1](v) ? 'bad' : 'ok'); } }
}

// ---------- Wake Lock und Diagnose je Sekunde ----------
// Bildschirm wach halten; wird bei Rückkehr in den Vordergrund und (falls freigegeben) alle 10 s neu angefordert. Alles kommt ins Protokoll.
let wakeLog = [], wakeLaeuft = false;
const wakeZustand = () => !navigator.wakeLock ? 'nicht unterstützt' : wake && !wake.released ? 'an' : 'aus';
async function wakeAn(anlass) {
  if (!navigator.wakeLock) { if (!wakeLog.length) wakeLog.push({ s: diagS(), ereignis: 'nicht unterstützt' }); return; }
  if (document.hidden || (wake && !wake.released) || wakeLaeuft) return;
  wakeLaeuft = true;
  try { const w = await navigator.wakeLock.request('screen'); wake = w; wakeLog.push({ s: diagS(), ereignis: 'an', anlass }); w.addEventListener('release', () => wakeLog.push({ s: diagS(), ereignis: 'freigegeben' })); }
  catch (e) { wakeLog.push({ s: diagS(), ereignis: 'fehler', anlass, text: (e.name || '') + ' ' + (e.message || '') }); }
  wakeLaeuft = false;
}
const SENKEN = { AB_S: 25, FENSTER_S: 20, MIN_S: 15, UNTER_BPS: 3 };
const DIAG_FELDER = ['s', 'erkennung_bps', 'aufnahme_bps', 'aufnahme_kbit_s', 'sichtbar', 'wakelock', 'hintergrund', 'paar', 'teil'];
let diag = null;
const diagS = () => diag ? Math.round((performance.now() - diag.p0) / 1000) : null;
// wakeLog: Einträge vor dem Start (Fingertipp) bleiben mit s = 0
function diagStart() { diagStop(); wakeLog = wakeLog.filter(e => e.s === null).map(e => ({ ...e, s: 0 })); diag = { p0: performance.now(), letzt: performance.now(), erk: 0, rows: [], ereignisse: [] }; diag.timer = setInterval(diagTick, 1000); }
function diagStop() { if (diag) { clearInterval(diag.timer); diag.ende = diagS(); } }
function diagEreignis(text) { if (diag && running) diag.ereignisse.push({ s: diagS(), text }); }
function diagTick() {
  if (!diag || !running) return;
  const w = performance.now(), dt = (w - diag.letzt) / 1000, spaet = dt > 1.5; diag.letzt = w;
  const a = rec?.letzte || null, erk = +(diag.erk / dt).toFixed(1); diag.erk = 0;
  diag.rows.push([Math.floor((w - diag.p0) / 1000), erk, a ? a.aufnahme_bps ?? a.gemalt_bps : null, a ? a.kbit_s : null, document.visibilityState, wakeZustand(), document.hidden || spaet ? 'ja' : 'nein', BP ? (BP.echtPaar ? 1 : 0) : null, a ? a.teil : null]);
  if (wakeZustand() === 'aus' && !document.hidden && w - (diag.wakeW || 0) > 10000) { diag.wakeW = w; wakeAn('erneut'); }
  // v2.0.12: Erkennung mit Aufnahme 20 s lang im Mittel unter 3 B/s: Aufnahme eine Stufe weniger Bilder/s (15 -> 10, nie tiefer), frühestens nach 25 s, dann alle 20 s prüfen
  if (rec && rec.art !== 'nur ton' && rec.letzte && diag.rows.length >= SENKEN.AB_S && diag.rows.length - (diag.senkS ?? -1e9) >= SENKEN.FENSTER_S) {
    const z = diag.rows.slice(-SENKEN.FENSTER_S).filter(x => x[1] > 0 && x[6] === 'nein'), m = z.length >= SENKEN.MIN_S ? z.reduce((s, x) => s + x[1], 0) / z.length : 99;
    if (m < SENKEN.UNTER_BPS && rec.senken('Erkennung ' + m.toFixed(1) + ' B/s')) { diag.senkS = diag.rows.length; diagEreignis('Aufnahme gesenkt auf ' + rec.fps + ' B/s (Erkennung ' + m.toFixed(1) + ' B/s)'); }
  }
}
function diagBericht() {
  const r = diag.rows, mittel = i => { const v = r.map(x => x[i]).filter(x => typeof x === 'number'); return v.length ? +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(1) : null; };
  return { ...(haken.messwerte ? { felder: DIAG_FELDER, je_s: r } : { je_s: 'nur mit Haken Messwerte' }), erkennung_bps_mittel: mittel(1), aufnahme_bps_mittel: mittel(2), wakelock_an_prozent: r.length ? Math.round(100 * r.filter(x => x[5] === 'an').length / r.length) : null,
    hintergrund_s: r.filter(x => x[6] === 'ja').length, wakelock: wakeLog, ereignisse: diag.ereignisse };
}
function diagRows() {
  if (!diag) return []; const d = diagBericht();
  return [['Diagnose', 'Erkennung Ø ' + ((stats?.frames ? d.erkennung_bps_mittel : null) ?? '–') + ' B/s · Aufnahme Ø ' + (d.aufnahme_bps_mittel ?? '–') + ' B/s · Wake Lock an ' + (d.wakelock_an_prozent ?? '–') + ' % · Hintergrund/gedrosselt ' + d.hintergrund_s + ' s']];
}
// Bericht je Teilstück: "Bild bis … s von 300" und Bildzahl (Abbruch fällt sofort auf)
function teilHtml(info) {
  const el = $('rep-auf'); if (!el || !info?.teilstuecke) return;
  const t = info.teilstuecke, n = info.neustarts?.length || 0;
  el.innerHTML = '<h3>Aufnahme je Teilstück</h3><table>' + t.map(x => `<tr><td>Teil ${x.nr} (${x.art})</td><td>${x.bild_bis_text ? x.bild_bis_text + ' · ' + x.bilder + ' Bilder (' + x.bilder_pro_s + ' B/s)' : Math.round(x.dauer_s) + ' s nur Ton'}</td></tr>`).join('') +
    `<tr><td>Aufnahme hing, neu gestartet</td><td>${n}×${n ? ' (' + info.neustarts.map(e => 'bei ' + mmss(e.s) + ': ' + e.grund).join('; ') + ')' : ''}</td></tr>` + (info.gesenkt_liste ? `<tr><td>Aufnahme gesenkt</td><td>${info.gesenkt_liste.map(g => 'bei ' + mmss(g.s) + ' auf ' + g.fps + ' B/s (' + g.grund + ')').join('; ')}</td></tr>` : '') + '</table>';
}

// ---------- Bericht ----------
function stopSession() {
  if (!running) return; // Video-Ende und Stopp-Knopf dürfen nicht beide den Bericht bauen
  if (BP) { BP.ende = bildZeit(); } const bRows = bildRows(), bRep = BP ? { bild: bildBericht() } : {}; $('ampel').hidden = $('bildhinweis').hidden = true;
  const A = rec, aFertig = A?.stop(); if (A) clearInterval(A.takt); kamStop(); $('hinweis').hidden = true; $('rec-an').hidden = true; // Aufnahme zuerst schließen
  running = false; vfcStop(); speechSynthesis.cancel(); unlocked = false; diagStop(); try { wake?.release(); } catch { } wake = null;
  const isL = !!K, HK = isL ? 'rc21_lek_hist' : 'rc21_u_hist', LK = isL ? 'rc21_lek_last' : 'rc21_u_last';
  if (isL) { clearInterval(K.timer); clearInterval(K.saveTimer); K.endPT = planT(); if (K.ende !== 'fertig') stopSound(); btStop(); }
  const live = !!vid.srcObject, vZeit = vid.currentTime;
  freigabe = freigeben(); // Kamera, Mikro und Videoelement sofort frei (Recorder hat sein Ende schon bekommen)
  const a = stats.ang, mins = (isL ? Math.max(0, K.endPT) / 60 : !live && isFinite(vZeit) ? vZeit / 60 : (Date.now() - stats.start) / 60000).toFixed(1);
  const behind = a.length ? Math.round(100 * a.filter(v => v < -5).length / a.length) : null;
  const med = a.length ? [...a].sort((x, y) => x - y)[a.length >> 1].toFixed(0) : '–';
  // Gang-Anteile bezogen auf ALLE ausgewerteten Bilder (vorher nur auf Bilder mit Gang: wenige Schritt-Bilder ergaben "Schritt 100 %")
  const gsum = Math.max(1, stats.frames), gunsicher = stats.frames - Object.values(stats.gait).reduce((s, v) => s + v, 0);
  const gangRows = !stats.frames ? [['Gang', '–']] : [...Object.entries(stats.gait).map(([g, v]) => ['Anteil ' + g, Math.round(100 * v / gsum) + ' %']), ['Anteil unsicher (kein Gang)', Math.round(100 * gunsicher / gsum) + ' %']];
  const anteil = p => stats.frames && p != null ? p + ' % der Zeit' : '–';
  const cnt = {}; log.filter(l => l.kind === 'c').forEach(l => cnt[l.text] = (cnt[l.text] || 0) + 1);
  const rows = [['Dauer', mins + ' min'], ['Haken', hakenText(haken)], ['Pferd erkannt', anteil(bRep.bild?.pferd_prozent)], ['Paar im Bild (Pferd und Reiter)', anteil(bRep.bild?.paar_prozent)], ['Nase zur Senkrechten (Mittel)', med + '°'], ['Anteil hinter der Senkrechten', behind === null ? '–' : behind + ' %'],
  ...gangRows, ['Ansagen gesamt', log.length], ['davon Korrekturen', log.filter(l => l.kind === 'c').length], ['davon Lob', log.filter(l => l.kind === 'p').length]];
  // Fehleranteile je Bereich, Punktzahl, Schwerpunkte
  const share = {}; for (const c in CAT) if ((stats.seen[c] || 0) > 10) share[c] = Math.round(100 * (stats.fault[c] || 0) / stats.seen[c]);
  const vals = Object.values(share), score = vals.length ? Math.max(0, Math.round(100 - vals.reduce((s, v) => s + v, 0) / vals.length)) : null;
  const worst = Object.entries(share).filter(([, v]) => v >= 15).sort((x, y) => y[1] - x[1]).slice(0, 3), good = Object.entries(share).filter(([, v]) => v < 10).map(([c]) => GOOD[c]);
  const src = isL ? 'Lektion' : live ? 'Live' : 'Video';
  const sum = { d: new Date().toISOString().slice(0, 16).replace('T', ' '), src, mins: +mins, score, med: med === '–' ? null : +med, behind, share };
  let hist = []; try { hist = JSON.parse(localStorage.getItem(HK) || '[]'); } catch { }
  const prev = hist.filter(h => h.src === src).slice(-1)[0];
  if (+mins >= 0.5) { hist.push(sum); hist = hist.slice(-30); try { localStorage.setItem(HK, JSON.stringify(hist)); } catch { } }
  const trend = (n, o, better) => o === null || o === undefined || n === null ? '' : n === o ? ' (=)' : ((better === 'up' ? n > o : n < o) ? ' (↑ besser als letztes Mal: ' + o + ')' : ' (↓ letztes Mal: ' + o + ')');
  rows.unshift(['Gesamtpunkte', score === null ? '–' : score + ' / 100' + trend(score, prev?.score, 'up')]);
  rows.push(['Schrittpausen nach Arbeit', stats.walks], ['Längste Arbeitsphase ohne Pause', Math.round(stats.maxWork / 60 * 10) / 10 + ' min'], ['Quelle', src], ['Technik', VERSION + ' · ' + backend + ' · ' + ort.env.wasm.numThreads + ' Thread(s) · ' + (stats.frames && !/^–/.test($('fps').textContent) ? $('fps').textContent : '– Bilder/s')]);
  { const z = bzBericht(); if (z) rows.push(['Bildzeit', Object.keys(z.quelle).join('/') + ' · Abstand Ø ' + z.abstand_mittel_ms + ' ms (' + z.bps_aus_abstand + ' B/s) · Zittern ' + z.zittern_sd_ms + ' ms · p95 ' + z.abstand_p95_ms + ' ms' + (z.versatz_uhr_bild_ms ? ' · Bild→Erkennung Ø ' + z.versatz_uhr_bild_ms.mittel + ' ms' : '')]); }
  if (isL) rows.unshift(...lessonRows());
  if (kamLog.length) rows.push(['Kamera öffnen', kamLog.map(x => x.schritt + (x.ok ? ' ✓' : ' ✗' + (x.fehler ? ' ' + x.fehler : ''))).join(' · ')]);
  rows.push(['Freigabe nach Stopp', freigabe.spuren_beendet + ' Spuren beendet, offen danach ' + freigabe.offen_danach]);
  rows.push(...bRows, ...diagRows());
  if (ueb.length) rows.push(['Übergänge (Test, sicher erkannt)', Object.entries(ueb.filter(u => u.sicher).reduce((o, u) => (o[u.art] = (o[u.art] || 0) + 1, o), {})).map(([k, v]) => k + ' ' + v + '×').join(' · ') || '–']);
  if (wahl?.log.length) rows.push(['Stufe', wahl.name + ' · Wechsel: ' + wahl.log.map(l => 'bei ' + mmss(l.s) + ' ' + l.nach + ' (' + l.bps + ' B/s)').join('; ')]);
  if (kam?.ereignisse.length) rows.push(['Kamerabild eingefroren', kam.ereignisse.length + '× · Neustarts ' + kam.neustarts]);
  const behindRow = rows.find(r => r[0] === 'Anteil hinter der Senkrechten'); if (behindRow && behind !== null) behindRow[1] += trend(behind, prev?.behind, 'down');
  $('rep').innerHTML = '<table>' + rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('') + '</table>' +
    (bRep.bild ? '<p><small>' + ZAEHLWEISE + '</small></p>' : '') + '<h3>Schwerpunkte fürs nächste Mal</h3>' + (worst.length ? '<table>' + worst.map(([c, v]) => `<tr><td><b>${CAT[c][0]}</b> (${v} % der Zeit)<br>${CAT[c][1]}</td></tr>`).join('') + '</table>' : '<p>Keine deutlichen Schwächen erkannt.</p>') +
    (good.length ? '<h3>Das lief gut</h3><p>' + good.join(', ') + '</p>' : '') +
    '<h3>Anteil der Zeit mit Fehler je Bereich</h3><table>' + Object.entries(share).map(([c, v]) => `<tr><td>${CAT[c][0]}</td><td>${v} %${trend(v, prev?.share?.[c], 'down')}</td></tr>`).join('') + '</table>' +
    '<h3>Häufigste Korrekturen</h3><table>' + Object.entries(cnt).sort((x, y) => y[1] - x[1]).map(([k, v]) => `<tr><td>${k}</td><td>${v}×</td></tr>`).join('') + '</table>' +
    '<h3>Verlauf (letzte Einheiten)</h3><table><tr><td>Datum</td><td>Punkte · hinter Senkr. · Min</td></tr>' + hist.slice(-8).reverse().map(h => `<tr><td>${h.d} (${h.src || 'Live'})${h.rating ? ' ★' + h.rating : ''}</td><td>${h.score ?? '–'} · ${h.behind ?? '–'} % · ${h.mins}</td></tr>`).join('') + '</table>' +
    (isL ? lessonHtml() : '<h3>Alle Ansagen</h3><table>' + log.map(l => `<tr><td>${l.code ? l.code + ' · ' : ''}${l.text}</td><td>${l.t} s</td></tr>`).join('') + '</table>');
  $('rep').insertAdjacentHTML('beforeend', (A ? '<div id="rep-auf"></div>' : '') + '<h3>War es hilfreich für die Reiterin?</h3><div id="rate" style="display:flex;gap:8px;flex-wrap:wrap">' + [1, 2, 3, 4, 5].map(n => `<button data-n="${n}">${n}</button>`).join('') + '</div><div id="rate-info" style="color:#9a958b;margin-top:6px">1 = gar nicht, 5 = sehr</div>');
  lastSum = sum; lastHist = hist;
  $('rate').onclick = e => { const n = +e.target.dataset?.n; if (!n) return; sum.rating = n; try { localStorage.setItem(HK, JSON.stringify(hist)); } catch { } $('rate-info').textContent = 'Gespeichert: ' + n + ' von 5'; };
  const cur = { version: VERSION, summary: sum, bericht: $('rep').innerText, ansagen: log, lernmodus: learn, ...mwData(), ...zusatz(), ...bRep, sent: false }; lastData = cur; rec = null;
  if (isL) { cur.lektion = lessonData(); cur.fertig = true; }
  // Speicher voll: ohne Lernmodus-Daten versuchen, sonst alten Eintrag entfernen (nie einen alten Bericht weiterreichen)
  store(LK, cur);
  $('rec-box').innerHTML = '';
  if (A) { // Aufnahme fertig schreiben, dann Endstand in den Bericht
    // Teilen-Knopf sofort sichtbar (groß, oben im Bericht); aktiv, sobald die Dateien bereitliegen
    $('rec-box').innerHTML = '<p class="rb-t">Aufnahme wird gesichert …</p><div class="rb-b"><button class="main rb-s" disabled>Einheit senden</button></div>';
    aFertig.catch(e => A.merke(e.message)).then(async () => {
      mikroZu(); cur.aufnahme = A.info(); teilHtml(cur.aufnahme); cur.bericht = $('rep').innerText; store(LK, cur); await A.bericht(cur, true);
      if (lastData === cur) einheitBox($('rec-box'), { kopf: A.kopf, teile: benennen(await A.dateien(), A.kennung), json: () => { cur.bericht = $('rep').innerText || cur.bericht; return cur; }, naechste: zurStart });
    });
  } else einheitBox($('rec-box'), { kopf: null, teile: [], json: () => { cur.bericht = $('rep').innerText || cur.bericht; return cur; }, naechste: zurStart });
  $('dl-info').textContent = 'Einheit ist auf dem Handy gesichert. Bitte jetzt senden.';
  $('report').style.display = 'block'; try { scrollTo(0, 0); } catch { } $('panel').hidden = true; $('bar').hidden = true; $('lmbar').hidden = true; $('lpanel').hidden = true; $('lbar').hidden = true; $('cd').hidden = true; document.body.classList.remove('lek');
}
// Einheit senden (Bericht + alle Videos zusammen) / Aufnahme löschen. Dateien liegen schon bereit, damit das Teilen-Fenster direkt im Fingertipp aufgeht (iOS)
const mb = b => (b / 1e6).toFixed(b < 1e7 ? 1 : 0) + ' MB';
const berichtName = d => (d.einheit?.name || 'reitcoach_' + (d.lektion ? d.lektion.kennung + '_' : '') + (d.summary?.d || d.lektion?.start_utc?.slice(0, 16) || 'bericht').replace(/[: T]/g, '-')) + '_Bericht.json';
const uhrzeit = ms => { const d = new Date(ms), heute = d.toDateString() === new Date().toDateString(); return (heute ? '' : d.toLocaleDateString('de-DE') + ', ') + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr'; };
// kopf: gesicherte Aufnahme (null = Einheit ohne Video). Gesendet-Zeiten stehen im Kopf der Aufnahme bzw. im Bericht.
// naechste: v2.0.14 nach einer Einheit großer Knopf "Nächste Einheit" (löscht die Aufnahme vom Handy, zurück zur Startseite) statt "Aufnahme löschen"
function einheitBox(el, { kopf, teile, json, immerLoeschen, fertig, naechste }) {
  el.innerHTML = '<p class="rb-t"></p><div class="rb-b"><button class="main rb-s">Einheit senden</button><button class="rb-l">Aufnahme löschen</button></div><div class="rb-f rb-b" hidden><button class="rb-ja">Ja, noch einmal senden</button><button class="rb-nein">Nein</button></div><div class="rb-e"></div>' + (naechste ? '<div class="rb-b"><button class="rb-n">Nächste Einheit</button></div>' : '');
  const q = c => el.querySelector(c), text = t => q('.rb-t').textContent = t, files = teile.map(alsDatei), n = files.length;
  const inhalt = 'Bericht' + (n ? ' + ' + n + (n === 1 ? ' Video, ' : ' Videos, ') + mb(files.reduce((s, f) => s + f.size, 0)) : ' (ohne Video)');
  const zeiten = () => (kopf || json()).gesendet || [], letzte = () => zeiten().slice(-1)[0];
  const zeig = () => {
    const g = letzte(); if (g && el.id === 'rec-box') $('dl-info').textContent = ''; q('.rb-f').hidden = true; q('.rb-s').textContent = g ? 'Erneut senden' : 'Einheit senden'; q('.rb-s').classList.toggle('main', !g);
    q('.rb-l').hidden = naechste || !n || (!immerLoeschen && !g); if (naechste) q('.rb-n').classList.toggle('main', !!g); text(g ? 'Gesendet um ' + uhrzeit(g) + ' (' + inhalt + ').' + (n ? naechste ? ' Wenn alles angekommen ist: Nächste Einheit (löscht die Aufnahme vom Handy).' : ' Wenn alles angekommen ist: Aufnahme löschen.' : '') : inhalt + '. Nichts wird automatisch gesendet.');
  };
  let laeuft = false;
  const senden = async () => {
    if (laeuft) return; laeuft = true; q('.rb-s').disabled = q('.rb-ja').disabled = true; q('.rb-e').innerHTML = '';
    const d = json();
    try {
      if (await teilen(files, d, berichtName(d))) { const z = [...zeiten(), Date.now()]; if (kopf) { kopf.gesendet = z; kopf.geteilt = true; kopfSpeichern(kopf).catch(() => { }); } d.gesendet = z; markSent(d); zeig(); }
      else { zeig(); if (!letzte()) text('Senden abgebrochen. Die Einheit bleibt gespeichert.'); }
    } catch (e) { // z. B. zu groß: einzeln speichern
      zeig(); text('Senden hat nicht geklappt (' + (e.message || e.name) + '). Bitte nochmal tippen oder einzeln speichern:');
      const knopf = (t, f) => { const b = document.createElement('button'); b.textContent = t; b.onclick = f; q('.rb-e').append(b); };
      files.forEach((f, i) => knopf('Teil ' + (i + 1) + ' von ' + n + ' speichern', () => { speichern(f); q('.rb-l').hidden = false; })); knopf('Bericht speichern', () => download(json()));
    }
    laeuft = false; q('.rb-s').disabled = q('.rb-ja').disabled = false;
  };
  // Rückfrage in der Seite statt confirm(): "Ja" ist ein eigener Fingertipp, sonst sperrt iOS das Teilen-Fenster
  q('.rb-s').onclick = () => { if (!letzte()) return senden(); q('.rb-f').hidden = false; text('Schon gesendet um ' + uhrzeit(letzte()) + '. Wirklich noch einmal senden?'); };
  q('.rb-ja').onclick = senden; q('.rb-nein').onclick = zeig;
  q('.rb-l').onclick = async () => {
    if (!confirm(letzte() ? 'Aufnahme vom Handy löschen?' : 'Einheit wurde noch nicht gesendet. Aufnahme wirklich löschen?')) return;
    try { await loeschen(kopf.id); } catch (e) { text('Löschen fehlgeschlagen: ' + e.message); return; }
    el.innerHTML = '<p>Aufnahme gelöscht.</p>'; fertig?.();
  };
  if (naechste) q('.rb-n').onclick = async () => {
    if (laeuft) return;
    if (!letzte() && !confirm('Noch nicht gesendet – trotzdem löschen?')) return;
    if (!letzte()) verworfen(json());
    if (kopf) try { await loeschen(kopf.id); } catch (e) { text('Löschen fehlgeschlagen: ' + e.message); return; }
    naechste();
  };
  zeig();
}
// Beim Öffnen der Seite: liegt noch eine Aufnahme im Browser (Absturz, neu geladen, nicht gelöscht)?
// vorStart: vor dem nächsten Start nur ungeteilte Aufnahmen zeigen ("Später" startet trotzdem)
async function zeigeFunde(vorStart) {
  let f = []; try { f = await gefunden(rec?.id); } catch { }
  for (const { kopf, teile } of f) {
    if (vorStart && kopf.geteilt) continue;
    if (running || (K && !vorStart) || $('start').style.display === 'none') return;
    const wann = new Date(kopf.id).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
    const b = kopf.bericht || { version: kopf.version, reiter: kopf.reiter || null, lektion_id: kopf.lektion_id, ansagen: [] };
    const benannt = benennen(teile, kopf.kennung), d = { ...b, einheit: b.einheit || { kennung: kopf.kennung, start_utc: kopf.start_utc, name: einheitName(kopf.kennung, kopf.id) }, aufnahme: { ...(b.aufnahme || {}), abgebrochen: kopf.status !== 'fertig', gesamtgroesse_bytes: teile.reduce((s, t) => s + t.groesse_bytes, 0), teilstuecke: benannt.map(({ id, blob, ...x }) => x) } };
    $('fund-t').textContent = 'Aufnahme von ' + wann + ' gefunden' + (kopf.geteilt ? ' (schon gesendet)' : '') + ' – senden oder verwerfen';
    const spaeter = await new Promise(res => { einheitBox($('fund-b'), { kopf, teile: benannt, json: () => d, immerLoeschen: true, fertig: () => res(false) }); const l = $('fund-b').querySelector('.rb-l'); if (l) l.textContent = 'Verwerfen'; $('fund-x').onclick = () => res(true); $('fund').hidden = false; });
    $('fund').hidden = true; if (spaeter) return;
  }
}
let lastSum = null, lastHist = null, lastData = null;
// v2.0.14: Sende-Status in der App: sent, gesendet (Zeiten) und gesendet_um im gespeicherten Bericht und im Verlauf.
// Der mitgesendete Bericht entsteht vorher und zeigt noch sent: false.
function markSent(data) {
  data.sent = true; const um = new Date((data.gesendet || []).slice(-1)[0] || Date.now()).toISOString(); data.gesendet_um = um;
  const key = data.lektion ? 'rc21_lek_last' : 'rc21_u_last', hk = data.lektion ? 'rc21_lek_hist' : 'rc21_u_hist';
  try { const d = JSON.parse(localStorage.getItem(key) || 'null'); if (d && d.summary?.d === data.summary?.d) { d.sent = true; d.gesendet = data.gesendet; d.gesendet_um = um; localStorage.setItem(key, JSON.stringify(d)); } } catch { }
  try { const h = JSON.parse(localStorage.getItem(hk) || '[]'), e = h.find(x => data.summary && x.d === data.summary.d && x.src === data.summary.src); if (e) { e.gesendet_um = um; localStorage.setItem(hk, JSON.stringify(h)); } } catch { }
}
// "Nächste Einheit" ohne Senden: Bericht bewusst verworfen, beim nächsten Start nicht mehr nachfragen
function verworfen(data) { const key = data.lektion ? 'rc21_lek_last' : 'rc21_u_last'; try { const d = JSON.parse(localStorage.getItem(key) || 'null'); if (d && d.summary?.d === data.summary?.d) { d.verworfen = true; localStorage.setItem(key, JSON.stringify(d)); } } catch { } }
function store(key, d) { try { localStorage.setItem(key, JSON.stringify(d)); } catch { try { localStorage.setItem(key, JSON.stringify({ ...d, lernmodus: null, messwerte_je_s: null, gekuerzt: true })); } catch { try { localStorage.removeItem(key); } catch { } } } }
// nur herunterladen (kein Teilen-Menü), danach als gespeichert markieren
function download(data) {
  const name = berichtName(data);
  const u = URL.createObjectURL(new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' })), l = document.createElement('a'); l.href = u; l.download = name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000);
  markSent(data);
}
// beim Start: gibt es noch einen nicht gespeicherten Bericht? Hinweis mit Herunterladen / Verwerfen (kein Teilen-Fenster)
async function checkUnsaved() {
  await zeigeFunde(true); // ungeteilte Aufnahme: Hinweis vor dem Start
  for (const key of ['rc21_lek_last', 'rc21_u_last']) {
    let d = null; try { d = JSON.parse(localStorage.getItem(key) || 'null'); } catch { }
    if (!d || d.sent || d.verworfen) continue;
    const was = d.lektion ? 'Lektion' + (d.fertig ? '' : ', abgebrochen bei ' + Math.round((d.lektion.plan_zeit_s || 0) / 60) + ' min') : 'Freies Reiten';
    const wann = d.summary?.d || d.lektion?.start_utc?.slice(0, 16).replace('T', ' ') || '';
    $('uv-text').textContent = 'Es gibt noch einen nicht gespeicherten Bericht (' + was + ', ' + wann + ' UTC).';
    $('unsaved').hidden = false;
    await new Promise(res => {
      $('uv-dl').onclick = () => { download(d); res(); };            // direkt im Fingertipp (iOS)
      $('uv-drop').onclick = () => { d.sent = true; d.verworfen = true; store(key, d); res(); };
    });
    $('unsaved').hidden = true;
  }
}
// ---------- Unterrichtsmodus (Lektion) ----------
// Zeit nach Uhr (performance.now), Pausen werden abgezogen. Zeitplan selbst steckt in core.js (Lektion), der Node-Test nutzt denselben Code.
const LESSON_CATS = ['kopf', 'blick', 'oberkoerper', 'zuegel']; // Korrekturen im Unterricht
let K = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mmss = x => { x = Math.max(0, Math.round(x)); return Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0'); };
const durOf = code => bufs[KZ[code]]?.duration ?? 0.9 + (K?.plan?.sprechtexte?.[code]?.length || 20) * 0.07;
function planT() { if (!K || !K.startPerf) return -1; return ((K.paused ? K.pauseAt : performance.now()) - K.startPerf - K.pausedMs) / 1000; }
const KIND = { fest: 'info', hilfe: 'info', lob: 'p', korrektur: 'c', pause: 'info', nachfrage: 'info' };
function noteLesson(e) {
  banner = { msg: [e.text, KIND[e.kind]], w: performance.now() }; showBanner();
  log.push({ t: Math.round(e.s), text: e.text, kind: KIND[e.kind], code: e.code, art: e.kind });
  $('l-cnt').textContent = 'Ansagen: ' + K.lek.log.filter(x => x.kind !== 'pause').length + ' · zuletzt: ' + e.text;
}
async function startLesson(file, kennung, ohneSperre = false) {
  K = null; await checkUnsaved();
  let plan; try { plan = await (await fetch('./' + file, { cache: 'no-cache' })).json(); } catch (e) { status('Plan nicht geladen: ' + e.message); btStop(); return; }
  status('Lade Ansagen …'); await soundsReady;
  wakeAn('start');
  let cam = false; haken = { video: $('rec').checked, messwerte: $('mw').checked }; freigabe = null;
  try { cam = await zeigeKamera(await oeffneKamera(haken.video)); }
  catch (e) { cam = false; if (!kamLog.some(x => !x.ok)) kamEintrag('Kamera', false, e); }
  if (!cam) { mikroZu(); alleSpurenZu(); vid.srcObject = null; } // ohne Kamera: auch kein Mikro
  K = { file, kennung, plan, lek: new Lektion(plan, durOf, { darf: bildDarf }), cam, paused: false, pausedMs: 0, pauseAt: 0, startPerf: 0, startUTC: null, gang: [], lastSec: -1, lastFrameW: 0, ende: null };
  K.phasen = phasenAus(K.lek); K.wSek = -1; K.reagiert = $('reagiert').checked && cam && !ohneSperre ? new Reaktion(K.lek) : null; K.rT = null;
  coach = new Coach({ ...FREQ.normal, maxPerMin: plan.regeln?.korrekturen_pro_min_max ?? 3, freiMaxPerMin: plan.regeln?.frei_max_pro_min ?? 5, lesson: true, cats: LESSON_CATS,
    frei: () => !!K && K.startPerf > 0 && K.lek.frei(planT()), gate: (art = 'korrektur') => !!K && !K.paused && K.startPerf > 0 && K.lek.canCorrect(planT(), 2.5, art) });
  resetStats(); log = []; bildWeg();
  document.body.classList.add('lek'); $('start').style.display = 'none'; $('report').style.display = 'none'; $('lpanel').hidden = false; $('lbar').hidden = false; $('panel').hidden = true; $('bar').hidden = true; $('lmbar').hidden = true;
  $('l-cam').textContent = cam ? 'Kamera: an' : 'Kamera: aus (nur Ton)'; $('l-cnt').textContent = 'Ansagen: 0';
  $('pause').disabled = true; $('weiter').disabled = true;
  // Countdown 5 s
  $('cd').hidden = false; for (let i = 5; i > 0; i--) { $('cd').textContent = i; await sleep(1000); } $('cd').hidden = true;
  running = true; t0 = performance.now(); echtzeit = false; bzStart(); zmStart(); diagStart();
  last = null; banner = null; kamStart(); starteAufnahme(cam, kennung); einheitSetzen(kennung);
  const k = K, meins = () => running && K === k;
  // Startprüfung: die Planuhr beginnt erst, wenn Pferd und Reiter erkannt sind. Kurztest zu Fuß und Lektion ohne Kamera beginnen sofort.
  k.wartet = cam && !ohneSperre;
  if (cam) {
    const frist = setTimeout(() => { if (meins() && !BP) { bildAus('Erkennung nicht geladen'); k.wartet = false; } }, 60000);
    ready.then(() => {
      clearTimeout(frist); if (!meins()) return;
      if (!seg && !hg) { bildAus('Erkennung nicht geladen'); k.wartet = false; return; }
      if (!k.ohneBild) bildStart(ohneSperre); k.wartet = false;
      loop().catch(e => { if (meins()) bildAus('Erkennung ausgefallen (' + (e.message || e) + ')'); });
    });
  } else { k.ohneBild = 'keine Kamera'; hinweis('Keine Kamera: Lektion läuft nur mit Ton', 10000); bildAnzeige(); }
  K.timer = setInterval(lessonTick, 50);
  lessonTick();
}
function lessonBegin() {
  K.startPerf = performance.now() + 1000 * K.lek.lead; K.startUTC = new Date().toISOString(); // Plan-Uhr beginnt bei -0,3 s, damit F01 genau bei 0 zu hören ist
  $('pause').disabled = false; saveDraft(); K.saveTimer = setInterval(saveDraft, 30000);
}
// Automatische Pause ohne Bild (ohne F15a/F15b); geht in lessonTick von selbst weiter
function bildPause() {
  if (!K.startPerf || K.paused) return;
  const t = planT(); K.paused = true; K.pauseArt = 'bild'; K.pauseAt = performance.now(); K.lek.pauseStart(t, new Date().toISOString(), 'bild'); saveDraft();
}
function pauseEnde() { K.pausedMs += performance.now() - K.pauseAt; K.paused = false; K.resuming = false; K.lek.pauseEnd(planT(), new Date().toISOString()); }
function lessonTick() {
  if (!K || !running) return;
  if (!K.startPerf && !K.wartet && bildOk()) lessonBegin();
  if (!K.startPerf) { showLesson(0); $('l-phase').textContent = BP ? 'Warte auf Pferd und Reiter' : 'Erkennung lädt …'; return; }
  if (K.paused && K.pauseArt === 'bild' && bildOk()) pauseEnde();
  if (!K.paused && BP && !BP.nurAnzeige && BP.zustand === 'weg' && (anh || !K.lek.frei(planT()))) bildPause(); // Wechsel von "frei" ins Training ohne Bild
  const t = planT();
  if (K.phasen) { const w = Math.floor((performance.now() - t0) / 1000); if (w > K.wSek) { K.wSek = w; const p = phaseAt(t); if (p) { p.zeit_s++; if (!BP?.ruhe) { p.geprueft_s++; if (BP?.echtPaar) p.paar_s++; } if (K.paused) p.pause_s++; } } }
  if (!K.paused) {
    const e = K.lek.tick(t);
    if (e) { if (playBuf(KZ[e.code]) === null) tts(e.text); noteLesson(e); if (e.kind === 'fest') coach.ueb.ansageT = bildZeit(); }
    if (K.reagiert) reagieren(t);
    const s = Math.floor(t);
    if (s > K.lastSec) { K.lastSec = s; const g = K.lek.segAt(s), fresh = K.cam && performance.now() - K.lastFrameW < 2000; K.gang.push([s, g?.gang || null, fresh ? last?.gait || null : null, g?.hand || null, fresh ? last?.bew?.hand || null : null, K.reagiert ? (K.reagiert.w ? 'wartet' : 'läuft') : null]); }
  }
  showLesson(t);
  if (!K.paused && K.lek.done(t) && t > K.lek.busyUntil + 0.5) { K.ende = 'fertig'; stopSession(); }
}
// Lektion reagiert: Plan wartet auf Gang und Hand, höchstens eine Nachfrage (Regeln: REAKTION in core.js)
function reagieren(t) {
  const dt = K.rT === null ? 0 : Math.max(0, Math.min(1, t - K.rT)); K.rT = t; if (!dt) return; const vor = K.lek.end;
  const fresh = !!BP && !K.ohneBild && performance.now() - K.lastFrameW < 2000, ist = fresh ? { paar: BP.paar && BP.zustand === 'da', gang: last?.gait || null, gangSicher: ['Tempo', 'Beine', 'Reiterin', 'Beine, langsam'].includes(last?.g2?.warum), hand: last?.bew?.hand || null } : { paar: false };
  const c = K.reagiert.tick(t, dt, ist); phasenSchieben(t, K.lek.end - vor);
  if (c) { if (playBuf(KZ[c]) === null) tts(K.lek.text(c)); noteLesson(K.lek.add(t, c, 'nachfrage', durOf(c), NACHFRAGE[c])); }
}
const NACHFRAGE = { F06: 'Antraben.', F08: 'Durchparieren zum Schritt.', F09: 'Handwechsel.', F12: 'Angaloppieren.', F13: 'Durchparieren zum Trab.' };
function phasenSchieben(t, dt) { if (!dt || !K.phasen) return; for (const p of K.phasen) { if (p.bis_s > t) p.bis_s += dt; if (p.von_s > t) p.von_s += dt; } }
function showLesson(t) {
  const i = K.lek.info(t);
  $('l-phase').textContent = K.paused ? (K.pauseArt === 'bild' ? 'Lektion pausiert' : 'PAUSE') + (K.resuming ? ' · weiter in 3 s' : '') : i.phase + (K.reagiert?.w ? ' · wartet auf ' + [K.reagiert.w.gang, { rechts: 'rechte Hand', links: 'linke Hand' }[K.reagiert.w.hand]].filter(Boolean).join(', ') : '');
  $('l-gang').textContent = i.gang + (i.hand ? ' · Hand ' + i.hand : '');
  $('l-rest').textContent = 'Rest ' + mmss(i.rest) + ' (Stunde ' + mmss(i.total) + ')';
  $('l-next').textContent = i.next ? 'Nächste in ' + mmss(i.next.in) + ': ' + i.next.text : 'Nächste: –';
  $('l-erk').textContent = 'Erkannter Gang: ' + (K.cam ? gangText(last) : '– (ohne Kamera)');
  if (!K.paused) showBanner();
}
// Korrektur (und im Abschnitt "frei" auch Lob) aus der Kamera: nur, wenn der Plan sie gerade zulässt
function lessonCorrection(msg) {
  if (!K.startPerf || K.paused) return;
  const t = planT(), art = msg[1] === 'c' ? 'korrektur' : msg[1] === 'p' && K.lek.frei(t) ? 'lob' : null; if (!art) return;
  const n = sIdx[msg[0]], d = bufs[n]?.duration ?? 0.9 + msg[0].length * 0.07;
  if (!K.lek.offer(t, msg[0], d, n || 'TTS', art)) return; // TTS = keine Tondatei, Sprachausgabe des Handys
  if (playBuf(n) === null) tts(msg[0]);
  noteLesson(K.lek.log[K.lek.log.length - 1]);
}
function pauseLesson() {
  if (!K || !K.startPerf || (K.paused && K.pauseArt !== 'bild')) return;
  const t = planT(); if (K.paused) K.lek.pauseEnd(t, new Date().toISOString()); else K.pauseAt = performance.now();
  K.paused = true; K.pauseArt = 'hand'; BP?.handPause(true, bildZeit()); bildAnzeige(); // von Hand: nur "Weiter" setzt fort
  stopSound(); K.lek.pauseStart(t, new Date().toISOString());
  let d = playBuf(KZ.F15a); if (d === null) { tts(K.plan.sprechtexte.F15a); d = 1; }
  noteLesson(K.lek.add(t, 'F15a', 'pause', d));
  $('pause').disabled = true; $('weiter').disabled = false; saveDraft();
}
function resumeLesson() {
  if (!K || !K.paused || K.resuming) return;
  K.resuming = true; $('weiter').disabled = true;
  const t = planT(); let d = playBuf(KZ.F15b); if (d === null) { tts(K.plan.sprechtexte.F15b); d = 2; }
  noteLesson(K.lek.add(t, 'F15b', 'pause', d));
  setTimeout(() => { if (!K || !running) return; pauseEnde(); if (K.reagiert) { const t = planT(); phasenSchieben(t, K.reagiert.nachPause(t)); K.rT = t; } BP?.handPause(false, bildZeit()); $('pause').disabled = false; }, Math.max(3, d + 0.5) * 1000);
}
function endLesson() { if (!K || !running) return; if (!confirm('Stunde wirklich beenden?')) return; K.ende = 'beendet'; stopSession(); }
function lessonData() {
  const p = K.plan, t = K.endPT ?? planT(), ok = K.gang.filter(g => g[1] && g[2]), hit = ok.filter(g => g[1] === g[2]).length;
  const an = K.lek.log.filter(e => e.kind !== 'pause').map(e => e.s).sort((a, b) => a - b); let mx = 0; for (let i = 0; i < an.length; i++) { let n = 0; for (let j = i; j < an.length && an[j] < an[i] + 60; j++) n++; mx = Math.max(mx, n); }
  return { kennung: K.kennung, plan: p.name, plan_datei: K.file, plan_stand: p.stand, version: VERSION, start_utc: K.startUTC, ende: K.ende || 'läuft', plan_zeit_s: Math.round(Math.max(0, t)), kamera: K.cam, ...(K.ohneBild ? { ohne_bilderkennung: K.ohneBild } : {}),
    segmente: p.segmente.map(s => ({ id: s.id, start_s: s.start_s, ende_s: s.ende_s, gang: s.gang, hand: s.hand, phase: s.phase, ...(K.phasen ? { teil: s.typ === 'frei' ? 'frei' : 'training' } : {}) })),
    ansagen: K.lek.log.map(e => ({ s: +e.s.toFixed(1), code: e.code, art: e.kind, text: e.text, dauer_s: +e.dur.toFixed(2), ...(K.phasen ? { teil: K.lek.teil(Math.min(e.t + 0.5, K.lek.end - 0.01)) } : {}), ...(e.quelle ? { quelle: e.quelle } : {}) })),
    ...(K.phasen ? { phasen: phasenBericht() } : {}),
    max_ansagen_60s: mx, pausen: K.lek.pausen,
    gang_je_s_felder: ['s', 'plan', 'erkannt', 'hand_plan', 'hand_erkannt', 'reagiert'], gang_je_s: K.gang, reagiert: K.reagiert ? { an: true, bloecke: K.reagiert.log, verlaengert_s: Math.round(K.reagiert.dehnung), nachfragen: K.lek.log.filter(e => e.kind === 'nachfrage').length } : { an: false },
    hand_passt_prozent: (h => h.length ? Math.round(100 * h.filter(g => g[3] === g[4]).length / h.length) : null)(K.gang.filter(g => ['links', 'rechts'].includes(g[3]) && g[4])),
    gang_passt_prozent: ok.length ? Math.round(100 * hit / ok.length) : null, gang_erkannt_s: ok.length };
}
function saveDraft() { if (!K || !K.startPerf) return; store('rc21_lek_last', { version: VERSION, summary: null, ansagen: log, lektion: lessonData(), ...mwData(), ...zusatz(), fertig: false, sent: false, gespeichert_utc: new Date().toISOString() }); }
// ---------- Phasen frei/Training (nur Pläne mit Abschnitten vom Typ "frei", z. B. Lektion 3) ----------
// Aufeinanderfolgende Abschnitte mit gleichem Teil bilden eine Phase. Zeit mit Paar im Bild zählt in Echtzeit (auch während Pausen).
function phasenAus(lek) {
  if (!lek.segs.some(s => s.typ === 'frei')) return null;
  const P = []; for (const s of lek.segs) { const teil = s.typ === 'frei' ? 'frei' : 'training', l = P[P.length - 1]; if (l && l.teil === teil && l.bis_s === s.start_s) l.bis_s = s.ende_s; else P.push({ nr: P.length + 1, teil, von_s: s.start_s, bis_s: s.ende_s, zeit_s: 0, geprueft_s: 0, paar_s: 0, pause_s: 0 }); }
  return P;
}
const phaseAt = t => K.phasen?.find(p => t >= p.von_s && t < p.bis_s) || (t >= K.lek.end ? K.phasen?.[K.phasen.length - 1] : K.phasen?.[0]);
function phasenBericht() {
  return K.phasen.map(p => {
    const an = K.lek.log.filter(e => e.kind !== 'pause' && e.s >= p.von_s && e.s < p.bis_s), n = k => an.filter(e => e.kind === k).length;
    const ts = an.map(e => e.s).sort((a, b) => a - b); let mx = 0; for (let i = 0; i < ts.length; i++) { let c = 0; for (let j = i; j < ts.length && ts[j] < ts[i] + 60; j++) c++; mx = Math.max(mx, c); }
    const gs = K.gang.filter(g => g[0] >= p.von_s && g[0] < p.bis_s), gang = {}; for (const g of gs) { const k = g[2] || 'unsicher'; gang[k] = (gang[k] || 0) + 1; }
    const ok = gs.filter(g => g[2] && g[1] && g[1] !== 'frei');
    return { nr: p.nr, teil: p.teil, von_s: p.von_s, bis_s: p.bis_s, ansagen: an.length, feste: n('fest'), hilfen: n('hilfe'), korrekturen: n('korrektur'), lob: n('lob'), max_ansagen_60s: mx,
      gang_s: gang, gang_passt_prozent: p.teil === 'training' && ok.length ? Math.round(100 * ok.filter(g => g[1] === g[2]).length / ok.length) : null,
      zeit_s: p.zeit_s, geprueft_s: p.geprueft_s, paar_s: p.paar_s, paar_prozent: p.geprueft_s ? Math.round(100 * p.paar_s / p.geprueft_s) : null, pause_s: p.pause_s };
  });
}
function phasenHtml(L) {
  if (!L.phasen) return '';
  const g = x => Object.entries(x).map(([k, v]) => k + ' ' + mmss(v)).join(', ') || '–';
  return '<h3>Phasen (frei / Training)</h3><table><tr><td>Phase</td><td>Korrekturen · Lob · Hilfen · fest · max/60 s</td><td>Gang (erkannt)</td><td>Paar im Bild</td></tr>' +
    L.phasen.map(p => `<tr><td>${p.nr}. ${p.teil === 'frei' ? 'frei' : 'Training'} ${mmss(p.von_s)}–${mmss(p.bis_s)}</td><td>${p.korrekturen} · ${p.lob} · ${p.hilfen} · ${p.feste} · ${p.max_ansagen_60s}</td><td>${g(p.gang_s)}${p.gang_passt_prozent === null ? '' : ' (passt ' + p.gang_passt_prozent + ' %)'}</td><td>${p.paar_prozent === null ? '–' : p.paar_prozent + ' % von ' + mmss(p.geprueft_s)}</td></tr>`).join('') + '</table>';
}
function lessonRows() {
  const L = lessonData(), n = k => L.ansagen.filter(a => a.art === k).length;
  return [['Modus', L.plan], ['Start (UTC)', (L.start_utc || '').slice(0, 19).replace('T', ' ')],
    ['Ende', L.ende === 'fertig' ? 'Plan vollständig' : 'beendet bei ' + mmss(L.plan_zeit_s)], ['Pausen von Hand', L.pausen.filter(p => p.art !== 'bild').length],
    ['Ansagen fest · Hilfe · Lob · Korrektur', n('fest') + ' · ' + n('hilfe') + ' · ' + n('lob') + ' · ' + n('korrektur')], ['Größte Zahl Ansagen in 60 s', L.max_ansagen_60s],
    ['Gang passt zum Plan', L.gang_passt_prozent === null ? '–' : L.gang_passt_prozent + ' % (von ' + L.gang_erkannt_s + ' s)'], ['Kamera', L.kamera ? 'an' : 'aus']];
}
function lessonHtml() {
  const L = lessonData();
  return phasenHtml(L) + '<h3>Plan (Abschnitte)</h3><table>' + L.segmente.map(s => `<tr><td>${s.id} · ${s.phase} · ${s.gang} (${s.hand})${s.teil ? ' · ' + s.teil : ''}</td><td>${mmss(s.start_s)}–${mmss(s.ende_s)}</td></tr>`).join('') + '</table>' +
    '<h3>Alle Ansagen</h3><table>' + L.ansagen.map(a => `<tr><td>${a.code || ''} · ${a.text} <small>(${a.art}${a.teil ? ', ' + a.teil : ''})</small></td><td>${mmss(a.s)}</td></tr>`).join('') + '</table>' +
    (L.pausen.length ? '<h3>Pausen</h3><table>' + L.pausen.map(p => `<tr><td>bei ${mmss(p.t)}${p.art === 'bild' ? ' (kein Bild)' : ''}</td><td>${(p.von || '').slice(11, 19)}–${(p.bis || '').slice(11, 19)} UTC</td></tr>`).join('') + '</table>' : '');
}
addEventListener('pagehide', () => { if (K && running) saveDraft(); });

// ---------- Bedienung ----------
$('go-cam').onclick = () => { K = null; unlock(); drehFreigabe(); wakeAn('tipp'); startSession('cam').catch(e => status('Kamera nicht verfügbar: ' + e.message)); };
$('file').onclick = () => unlock(); document.querySelector('label[for=file]').addEventListener('click', unlock);
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; K = null; if (f) startSession(f).catch(e => status('Video-Fehler: ' + e.message)); };
$('stop').onclick = stopSession;
$('lm').onclick = () => { learnOn = !learnOn; $('lm').textContent = learnOn ? 'Lernmodus an' : 'Lernmodus'; $('lmbar').hidden = !learnOn; };
for (const [id, label] of [['lm-ok', 'korrekt'], ['lm-push', 'drückt raus'], ['lm-behind', 'dahinter'], ['lm-flick', 'flackert']]) $(id).onclick = () => mark(label);
$('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? 'Ton aus' : 'Ton an'; if (muted) speechSynthesis.cancel(); };
$('freq').onchange = () => Object.assign(coach.opt, FREQ[$('freq').value]);
$('test').onclick = () => { unlock(); speak('Hand vor, Nase raus.'); };
document.addEventListener('visibilitychange', () => { diagEreignis(document.visibilityState); if (document.hidden) { if (K && running) saveDraft(); rec?.anhalten(); return; } if (actx) actx.resume(); rec?.fortsetzen(); if (running) wakeAn('sichtbar'); });
$('go-lek').onclick = () => { unlock(true); drehFreigabe(); btStart(); wakeAn('tipp'); startLesson(lektion().datei, lektion().id).catch(e => { btStop(); status('Fehler: ' + e.message); }); };
$('go-kurz').onclick = () => { unlock(true); drehFreigabe(); btStart(); startLesson('lektion_kurz.json', 'lektion1-kurz', true).catch(e => { btStop(); status('Fehler: ' + e.message); }); };
$('pause').onclick = pauseLesson; $('weiter').onclick = resumeLesson; $('ende').onclick = endLesson;
function zurStart() { K = null; lastData = null; $('rec-box').innerHTML = ''; $('report').style.display = 'none'; $('start').style.display = 'grid'; status('Bereit.'); try { scrollTo(0, 0); } catch { } zeigeFunde(); }
$('again').onclick = zurStart;
$('mw').onchange = $('kz').onchange = $('beine').onchange = $('reagiert').onchange = optSpeichern;
$('rec').onchange = () => { optSpeichern(); erkennungNeu(); };
// Lektionen: neue Lektion = JSON-Datei + Eintrag in lektionen.json
let LEKTIONEN = [{ id: 'lektion1', name: 'Lektion 1', datei: 'lektion.json', dauer_min: 26 }];
const lektion = () => LEKTIONEN.find(l => l.id === $('lek-wahl').value) || LEKTIONEN[0];
function zeigeLektionen() {
  $('lek-wahl').replaceChildren(...LEKTIONEN.map(l => new Option(l.name, l.id))); if (LEKTIONEN.some(l => l.id === OPT.lektion)) $('lek-wahl').value = OPT.lektion;
  const t = () => $('go-lek').textContent = lektion().name + ' starten' + (lektion().dauer_min ? ' (' + lektion().dauer_min + ' min)' : ''); t(); $('lek-wahl').onchange = () => { optSpeichern(); t(); };
}
zeigeLektionen();
fetch('./lektionen.json', { cache: 'no-cache' }).then(r => r.json()).then(l => { if (Array.isArray(l) && l.length) { LEKTIONEN = l; zeigeLektionen(); } }).catch(() => { });
zeigeFunde();
window.__state = () => ({ stufe: wahl?.name, ueb, g2: last?.g2, reagiert: K?.reagiert && { w: K.reagiert.w, log: K.reagiert.log }, cam: K ? K.cam : !!vid.srcObject, spuren: offeneSpuren().length, kamLog, haken, freigabe, recFps: rec?.fps ?? null, diag: diag && diagBericht(), mw, rec: rec && { stufe: rec.stufe, letzte: rec.letzte, neustarts: rec.neustarts, pausiert: rec.pausiert, senken: g => rec.senken(g) }, anh, bild: BP && { z: BP.zustand, ampel: BP.ampel(), text: BP.text(), ...bildBericht() }, paused: !!K?.paused, hin: $('bildhinweis').hidden ? null : $('bildhinweis').innerText, kam: kam && kamBericht(), auf: rec?.info(), hg: !!hg, running, bt: !!btOsc, t: planT(), lek: K?.lek?.log, log, frames: stats?.frames, horse: stats?.horse, fps: $('fps').textContent, gait: last?.gait, ang: last?.m?.ang });
