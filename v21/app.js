import { Coach, RULES, Lektion, Bildpruefung, BILD, MODELLE, SCHWENK, GANG2, WEG, TAKT, Messtakt, Reaktion, reitstunde, schwerpunkt, SCHWERPUNKTE, GANG_KOMMANDO, SITZ, schieflage, grossSeitlich, Uebungen, UEBUNG, zaehltAlsRuhe } from './core.js?v=2.2.2';
import { Lage, LAGE_TEXT } from './lage.js?v=2.1.2';
import { Aufnahme, MIKRO, gefunden, loeschen, teilen, alsDatei, speichern, kopfSpeichern, teilSpeichern, benennen, einheitName } from './aufnahme.js?v=2.2.2';
import { Rueckmeldung } from './rueckmeldung.js?v=2.2.2';

const $ = id => document.getElementById(id);
const vid = $('vid'), ov = $('ov'), ctx = ov.getContext('2d');
const status = t => $('status').textContent = t;

// ---------- Schalter der Startseite (werden gemerkt) ----------
// Video ist bei jedem Öffnen AUS (Wärme: mit Aufnahme fiel die Erkennung am 27.12. von 9 auf 4 B/s)
const OPT = { mw: true, uebungen: true, reagiert: false, reiter: '', lektion: '', frei_min: 10, lektion_min: 10, ...(() => { try { return JSON.parse(localStorage.getItem('rc21_u_opt') || '{}'); } catch { return {}; } })() };
const optSpeichern = () => { OPT.mw = $('mw').checked; OPT.uebungen = $('ueb').checked; OPT.reagiert = $('reagiert').checked; OPT.reiter = $('kz').value.trim().slice(0, 6); OPT.lektion = $('lek-wahl').value || OPT.lektion; OPT.frei_min = +$('rs-frei').value; OPT.lektion_min = +$('rs-lek').value; try { localStorage.setItem('rc21_u_opt', JSON.stringify(OPT)); } catch { } };
$('mw').checked = !!OPT.mw; $('ueb').checked = OPT.uebungen !== false; $('rec').checked = false; $('reagiert').checked = OPT.reagiert === true; $('kz').value = OPT.reiter; for (const [id, v] of [['rs-frei', OPT.frei_min], ['rs-lek', OPT.lektion_min]]) if ([...$(id).options].some(o => +o.value === v)) $(id).value = v;

// ---------- Modelle laden ----------
// Messschalter über die Adresse (nur für Tests): ?threads=0 (ein Kern), ?takt=0 (ohne Messpausen), ?frei= und ?lek= (Minuten der Reitstunde)
const Q = new URLSearchParams(location.search), VERSION = 'v2.2.2-test';
const THREADS = Q.get('threads') === '0' || !self.crossOriginIsolated ? 1 : Math.min(4, navigator.hardwareConcurrency || 2);
// v2.2.0: Die Erkennung rechnet immer im Hintergrund (Rechenteil). Nach jedem Lauf wird er beendet und für den nächsten neu geladen.
let hg = null, neuGeladen = 0; const AUFGABEN = ['eins', 'reiterin', 'pferd'];
async function ladeRechenteil() {
  rechenteilZu(); const w = new Worker(new URL('./erkennung-worker.js?v=2.1.2&t=' + THREADS, import.meta.url), { type: 'module' }), offen = new Map(); let nr = 0;
  const h = { w, haengt: 0, offen, ab: t => { for (const o of offen.values()) o.rej(new Error(t)); offen.clear(); }, frage: (m, tr) => new Promise((res, rej) => { h.haengt = 0; offen.set(++nr, { res, rej }); w.postMessage({ ...m, id: nr }, tr || []); }) };
  w.onerror = e => h.ab(e.message || 'Worker-Fehler');
  w.onmessage = ({ data: m }) => { const o = offen.get(m.id); offen.delete(m.id); h.haengt = 0; if (m.fehler) o?.rej(new Error(m.fehler)); else o?.res(m.out); };
  try { await h.frage({ lade: Object.fromEntries(AUFGABEN.map(a => [a, new URL(MODELLE[a].datei, location.href).href])) }); } catch (e) { w.terminate(); throw e; }
  hg = h;
}
function rechenteilZu() { const h = hg; hg = null; if (h) { h.w.terminate(); h.ab('Rechenteil beendet'); } }
let ready = Promise.resolve();
const erkennungNeu = () => ready = ready.then(async () => { if (hg) return; status('Lade Modelle …'); await ladeRechenteil(); status('Bereit. (' + VERSION + ' · ' + THREADS + (THREADS > 1 ? ' Kerne)' : ' Kern)')); }).catch(e => status('Fehler beim Laden: ' + e.message));
erkennungNeu();
// Rechenteil ausgefallen oder hängt (z. B. nach einem Anruf): im laufenden Ritt neu laden, höchstens 3x
async function rechenteilNeu(e) { diagEreignis('Rechenteil neu gestartet: ' + (e.message || e)); if (++neuGeladen > 3) throw e; hinweis('Erkennung startet neu …', Infinity); await ladeRechenteil(); hinweis('Erkennung läuft wieder', 3000); }
// Zeitmessung: ms je Modell und Nebenarbeit, je Sekunde (Messwerte), je Minute und gesamt; nur Summen, keine wachsenden Listen
let zm = {}, msSek = {}; const zmAdd = (k, v) => { for (const z of [zm, msSek, minute?.ms]) if (z) { const a = z[k] ||= [0, 0]; a[0] += v; a[1]++; } }, zmMittel = (z, k) => z?.[k] ? Math.round(z[k][0] / z[k][1]) : null;
const zmBericht = () => zm.gesamt ? { ...Object.fromEntries(Object.keys(zm).map(k => [k + '_ms', zmMittel(zm, k)])), ...Object.fromEntries(AUFGABEN.map(k => [k + '_laeufe_je_bild', +((zm[k]?.[1] || 0) / zm.gesamt[1]).toFixed(2)])) } : null;
async function run(name, data, dims) { const w = performance.now(); if (!hg) throw new Error('Rechenteil fehlt'); try { return await hg.frage({ name, data, dims }); } finally { zmAdd(name, performance.now() - w); } }

// ---------- Ausschnitt fürs Modell ----------
let PC = {}; // Leinwand je Ausschnittgröße
// Jede Auswertung arbeitet auf EINEM festgehaltenen Bild (fc) mit dessen Zeit, nicht auf dem laufenden Video.
// v2.2.0: Das Kamerabild wird nur kopiert, wenn die Auswertung eines braucht (wunsch), höchstens 9x je s und nie in der Messpause.
let fc = document.createElement('canvas'), wunsch = false, neuB = null, vfcLauf = 0;
function leinwaendeFrei() { for (const c of [fc, grauC?.canvas, ...Object.values(PC).map(x => x.canvas)]) if (c) c.width = c.height = 0; fc = document.createElement('canvas'); grauC = null; PC = {}; } // Größe 0 gibt den Speicher sofort frei
const RVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function malen(c) { const W = vid.videoWidth, H = vid.videoHeight; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } c.getContext('2d', { willReadFrequently: true }).drawImage(vid, 0, 0, W, H); } // Leinwand im Speicher: Ausschnitt lesen ohne Grafik-Rückweg
function bildFesthalten() { malen(fc); }
function bildZeitAus(now, md, uhr) {
  if (vid.srcObject) { let ms = md?.captureTime ?? md?.presentationTime ?? null, q = md?.captureTime != null ? 'captureTime' : md?.presentationTime != null ? 'presentationTime' : 'uhr'; if (ms == null || Math.abs(ms - uhr) > 1000) { ms = now ?? uhr; if (q !== 'uhr') q += ' (verworfen)'; } return { t: (ms - t0) / 1000, q, ms }; }
  return { t: md ? md.mediaTime : vid.currentTime, q: md ? 'mediaTime' : 'currentTime', ms: null };
}
function vfcStart() {
  if (!RVFC) return; const lauf = ++vfcLauf;
  const cb = (now, md) => { if (lauf !== vfcLauf || !running) return; if (wunsch) { const uhr = performance.now(); wunsch = false; malen(fc); neuB = { ...bildZeitAus(now, md, uhr), uhr }; } vid.requestVideoFrameCallback(cb); };
  vid.requestVideoFrameCallback(cb);
}
function vfcStop() { vfcLauf++; neuB = null; wunsch = false; }
// Nächstes Bild bestellen und abwarten; null = 0,5 s lang kam keines (Kamera steht oder startet neu)
async function holeBild() {
  if (!RVFC) { const uhr = performance.now(); bildFesthalten(); const z = bildZeitAus(uhr, null, uhr); return { t: z.t, uhr, q: z.q, versatz: null }; }
  const w0 = performance.now(); neuB = null; wunsch = true; while (!neuB && performance.now() - w0 < 500 && running) await new Promise(r => setTimeout(r, 3));
  wunsch = false; const b = neuB; neuB = null; if (!b) { if (running) vfcStart(); return null; } // Rückrufkette neu anstoßen
  return { t: b.t, uhr: performance.now(), q: b.q, versatz: b.ms != null ? performance.now() - b.ms : null };
}
// Zittern der Bildabstände (je Sekunde und gesamt)
let bz = null;
const bzStart = () => bz = { q: {}, dts: [], vs: [], sek: [], letzt: null };
function bzBild(fr) {
  if (!bz) return; bz.q[fr.q] = (bz.q[fr.q] || 0) + 1;
  if (bz.letzt !== null) { const dt = fr.t - bz.letzt; if (dt > 0 && dt < 1) { bz.dts.push(dt); bz.sek.push(dt); } }
  bz.letzt = fr.t; if (fr.versatz != null) bz.vs.push(fr.versatz);
}
const sdOf = a => { if (a.length < 2) return null; const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
const quant = (a, q) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
function bzBericht() {
  if (!bz || !bz.dts.length) return null; const d = bz.dts, m = d.reduce((x, y) => x + y, 0) / d.length, ms = v => v == null ? null : Math.round(v * 1000);
  return { quelle: bz.q, bilder: d.length + 1, abstand_mittel_ms: ms(m), zittern_sd_ms: ms(sdOf(d)), abstand_p95_ms: ms(quant(d, 0.95)), abstand_max_ms: ms(Math.max(...d)), bps_aus_abstand: +(1 / m).toFixed(1),
    versatz_uhr_bild_ms: bz.vs.length ? { mittel: Math.round(bz.vs.reduce((x, y) => x + y, 0) / bz.vs.length), p95: Math.round(quant(bz.vs, 0.95)) } : null };
}
function getPatch(box, w, h, grad = 0) { const w0 = performance.now(); try { return getPatch0(box, w, h, grad); } finally { zmAdd('ausschnitt', performance.now() - w0); } }
function getPatch0(box, w, h, grad) {
  const W = fc.width, H = fc.height, b = box || [0, 0, W, H], k = w + 'x' + h;
  const c = PC[k] ||= (() => { const cv = Object.assign(document.createElement('canvas'), { width: w, height: h }); return cv.getContext('2d', { willReadFrequently: true }); })();
  const bw = b[2] - b[0], bh = b[3] - b[1], sc = Math.min(w / bw, h / bh), ox = (w - bw * sc) / 2, oy = (h - bh * sc) / 2;
  c.fillStyle = 'rgb(114,114,114)'; c.fillRect(0, 0, w, h);
  const co = Math.cos(grad * Math.PI / 180), si = Math.sin(grad * Math.PI / 180), mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
  if (grad) { const g = 0.3 * Math.max(bw, bh); c.setTransform(co, si, -si, co, w / 2 - co * w / 2 + si * h / 2, h / 2 - si * w / 2 - co * h / 2); c.drawImage(fc, b[0] - g, b[1] - g, bw + 2 * g, bh + 2 * g, ox - g * sc, oy - g * sc, (bw + 2 * g) * sc, (bh + 2 * g) * sc); c.setTransform(1, 0, 0, 1, 0, 0); } // schiefes Handy: Ausschnitt um seine Mitte gerade drehen
  else c.drawImage(fc, b[0], b[1], bw, bh, ox, oy, bw * sc, bh * sc);
  const d = c.getImageData(0, 0, w, h).data, n = w * h, buf = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { buf[i] = d[j] / 255; buf[n + i] = d[j + 1] / 255; buf[2 * n + i] = d[j + 2] / 255; }
  return { data: buf, toF: (x, y) => { const u = b[0] + (x - ox) / sc, v = b[1] + (y - oy) / sc; return grad ? [mx + co * (u - mx) + si * (v - my), my - si * (u - mx) + co * (v - my)] : [u, v]; } };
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
// v2.2.0: Schieflage (Grad) aus demselben Sensor, Mittel seit dem letzten Bild
let schiefSek = [], lagSumme = [0, 0, 0], lagN = 0, lagLetzt = null, lagMeldW = -1e9;
function lageJetzt() { if (lagN) { lagLetzt = schieflage(lagSumme.map(x => x / lagN)); lagSumme = [0, 0, 0]; lagN = 0; } else if (drehStatus !== 'an') lagLetzt = null; if (lagLetzt) { schiefSek.push(lagLetzt.schief); if (schiefSek.length > 60) schiefSek.shift(); } return lagLetzt; }
function schiefMelden() { // am Bildschirm, höchstens 1x je min; keine Ansage
  const s = coach.sitz, w = performance.now(); if (!vid.srcObject || !s || jetztS() < 10 || w - lagMeldW < 60000 || !$('hinweis').hidden || (s.gerade() && !/schief/.test(s.handy || '')) || MT?.pause || (s.hatLage && s.G.length < 5)) return; lagMeldW = w; // kurz nach einer Messpause fehlen noch Werte
  const steil = s.hatLage && Math.abs(s.schief) > SITZ.SCHIEF_MAX, t = steil ? 'Handy steht schief (' + String(Math.abs(s.schief)).replace('.', ',') + '°)' : 'Lagesensor fehlt'; diagEreignis(t); hinweis(t + (steil ? '. Zum Sitz wird nichts angesagt.' : '. Oberkörper wird nicht angesagt.'), 6000);
}
let drehStatus = 'nicht angefragt', drehSumme = 0, drehN = 0, schwer = null;
function drehEvent(e) {
  const r = e.rotationRate, g = e.accelerationIncludingGravity; if (!r || r.alpha == null) return;
  if (g && g.x != null) { const b = e.acceleration, [x, y, z] = b && b.x != null ? [g.x - b.x, g.y - b.y, g.z - b.z] : [g.x, g.y, g.z], n = Math.hypot(x, y, z) || 1; schwer = [x / n, y / n, z / n]; for (let i = 0; i < 3; i++) lagSumme[i] += schwer[i]; lagN++; }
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
const KZ_TEXT = { 'Jetzt ist es schon viel besser.': 'L24', 'Die Zügel ruhig dran lassen, nicht zupfen.': 'K01' }; // Korrektur-Satz -> Kürzel in index-kuerzel.json
const TON_ERSATZ = { s49: 's49b', s88: 's88b', s115: 's115b', s117: 's117b', s32: 's32c', s37: 's37c', s25: 's110', s80: 's111', s81: 's112' }; // v2.2.2: alte Tondatei -> neue, nur in v21 (sounds/ und /unterricht/ bleiben unverändert)
const KZ_ERSATZ = { L02: 'Genau so, das ist richtig.', L03: 'Toll, das sieht gut aus.' }; // Text dazu, damit Anzeige und Bericht zum Ton passen
const TEXT_NEU = { 'Gut so!': 'Sehr gut, genau so weiter.', 'Schritt. Lob sie, Zügel hingeben.': 'Ihr seid jetzt im Schritt. Du darfst sie loben, die Zügel ganz lang.', 'Halt. Lob sie.': 'Jetzt steht ihr. Du darfst sie loben.', 'Zügel gleichmäßig dran lassen, nicht zupfen.': 'Die Zügel ruhig dran lassen, nicht zupfen.' }; // Satz aus core.js -> Satz der Tondatei (core.js bleibt unverändert)
let UEBPLAN = null, actx = null, soundsReady = null, cur = null; const bufs = {}; let KZ = {}; // KZ: Kürzel (F01 …) -> Datei (s47 …)
async function loadSounds() {
  try { const j = await (await fetch('../sounds/index.json')).json(); sIdx = j;
    try { KZ = await (await fetch('../sounds/index-kuerzel.json')).json(); } catch { KZ = {}; }
    for (const [txt, k] of Object.entries(KZ_TEXT)) if (KZ[k]) sIdx[txt] = KZ[k]; // Töne nur für die Unterrichtsseite (index.json bleibt wie in v1.9.2)
    try { const p = await (await fetch('./sitzuebungen.json', { cache: 'no-cache' })).json(); UEBPLAN = p; } catch { UEBPLAN = null; } // v2.2.2: eigene Liste, sounds/index*.json bleiben unverändert
    for (const [alt, neu] of Object.entries(TEXT_NEU)) if (sIdx[alt] && !sIdx[neu]) sIdx[neu] = sIdx[alt]; for (const M of [sIdx, KZ]) for (const k in M) M[k] = TON_ERSATZ[M[k]] || M[k];
    const names = [...new Set([...Object.values(sIdx), ...Object.values(KZ), ...(UEBPLAN?.uebungen || []).map(u => u.ton)])];
    await Promise.all(names.map(async n => { try { const ab = await (await fetch('../sounds/' + n + '.mp3')).arrayBuffer(); bufs[n] = await actx.decodeAudioData(ab); } catch { } }));
    snd('Ton bereit (' + Object.keys(bufs).length + ' Ansagen geladen)');
  } catch (e) { snd('Ton-Fehler beim Laden: ' + e.message); }
}
// Tondatei abspielen (Name s..), gibt die Länge in Sekunden zurück; null = Datei fehlt
function uebungAb() { if (ueTon) { const q = ueTon; ueTon = null; try { q.stop(); } catch { } } } // jede andere Ansage geht vor
function playBuf(n) {
  uebungAb();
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
  uebungAb();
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
// v2.2.0: Messen und Pause im Wechsel (Messtakt in core.js), Werte je Minute
let MT = null, minute = null, minuten = [], messSek = { n: 0, m: 0 }, pauseSek = new Set();
const jetztS = () => (performance.now() - t0) / 1000, live = () => !!vid.srcObject || echtzeit;
const neueMinute = () => ({ s0: jetztS(), n: 0, m: 0, pause: 0, ms: {}, stufe: MT?.name() ?? null });
function minuteZu() { const a = minute, d = jetztS() - a.s0; if (d < 5) return; minuten.push({ minute: minuten.length + 1, sekunden: Math.round(d), bps: a.m ? +(a.n / a.m).toFixed(1) : null, bilder: a.n, messzeit_s: Math.round(a.m), pause_s: Math.round(a.pause), ms_pferd_beine_kopf: zmMittel(a.ms, 'eins'), ms_reiterin: zmMittel(a.ms, 'reiterin'), ms_kontrolle: zmMittel(a.ms, 'pferd'), ms_je_bild: zmMittel(a.ms, 'gesamt'), takt: a.stufe }); }
// -> true, solange Messpause ist. Gang, Anzeige und Bildprüfung bleiben stehen; Lektion und Stimme laufen weiter
function messPause() {
  if (!MT || !live()) return false; const vor = MT.pause, p = MT.tick(jetztS(), !BP || BP.nurAnzeige || BP.zustand === 'da' || MT.stufe > 0);
  if (p !== vor) taktWechsel(); return p;
}
function taktWechsel() { BP?.messPause(MT.pause, bildZeit()); $('fps').textContent = MT.pause ? 'Messpause (Handy kühlt)' : fpsText; }
let fpsText = '–';
function taktSekunde(dt) { // 1x je s aus diagTick
  if (!minute) return; const { n, m } = messSek; messSek = { n: 0, m: 0 }; minute.n += n; minute.m += m; if (MT?.pause) { minute.pause += dt; pauseSek.add(Math.floor(K ? planT() : jetztS())); }
  if (n && m > 0.2) { fpsText = (n / m).toFixed(1) + ' Bilder/s'; if (!MT?.pause) $('fps').textContent = fpsText; }
  const v = MT?.stufe; MT?.sekunde(jetztS(), n, m); if (MT && MT.stufe !== v) diagEreignis('Takt: ' + MT.name()); if (jetztS() - minute.s0 >= 60) { minuteZu(); minute = neueMinute(); }
}
const taktBericht = () => ({ an: !!MT, max_bps: WEG.MAX_BPS, takt: MT?.name() ?? 'ohne Pausen', wechsel: MT?.log ?? [], pausen: MT?.pausen ?? 0 });
// Kurzer, deutlicher Startton (3 x 2 kHz) und weißer Blitz, damit sich das GoPro-Video zuordnen lässt
let startton = null, ueb = [];
function starttonSpielen() {
  const ab = 0.05; if (actx && !muted) try { const T = actx.currentTime + ab; for (let i = 0; i < 3; i++) { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 2000; g.gain.setValueAtTime(0, T + i * 0.3); g.gain.linearRampToValueAtTime(0.8, T + i * 0.3 + 0.01); g.gain.setValueAtTime(0.8, T + i * 0.3 + 0.15); g.gain.linearRampToValueAtTime(0, T + i * 0.3 + 0.17); o.connect(g); g.connect(actx.destination); if (rec?.mix) g.connect(rec.mix); o.start(T + i * 0.3); o.stop(T + i * 0.3 + 0.2); } } catch { }
  const ms = Date.now() + 1000 * ab; startton = { utc_ms: Math.round(ms), utc: new Date(ms).toISOString(), s: +(jetztS() + ab).toFixed(2), muster: '3 x 0,15 s, 2000 Hz, Abstand 0,3 s, dazu weißer Blitz', verzug_kopfhoerer_ms: actx?.outputLatency ? Math.round(1000 * actx.outputLatency) : null };
  tonBis = Math.max(tonBis, performance.now() + 1000); const b = $('blitz'); b.hidden = false; setTimeout(() => b.hidden = true, 700);
}
let coach = new Coach(FREQ.normal), running = false, t0 = 0, last = null, banner = null, log = [], stats, wake = null, echtzeit = false;
function resetStats() { optSpeichern(); ueb = []; ub = []; ubAuf = null; startton = null; neuGeladen = 0; MT = Q.get('takt') === '0' ? null : new Messtakt(0); minuten = []; minute = null; messSek = { n: 0, m: 0 }; pauseSek = new Set(); schiefSek = []; UE = null; ueTon = null; ansageBis = wichtigBis = performance.now(); zm = {}; msSek = {}; fpsText = '–'; mwOn = haken.messwerte; $('fps').textContent = '–'; mw = []; mwT = []; mwA = null; learn = { samples: [], marks: [] }; lastSampleT = -9; stats = { frames: 0, horse: 0, ang: [], gait: {}, msgs: [], start: Date.now(), fault: {}, seen: {}, work: 0, maxWork: 0, lastT: null, walks: 0, prevG: null }; }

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
const technik = () => ({ modelle: Object.fromEntries(AUFGABEN.map(a => [a, MODELLE[a].datei.split('/').pop()])), drehsensor: drehStatus, gangregel: 'Tempo, Beine, Reiterin (27.12.2026)', reiterin_jedes_n_bild: WEG.REITERIN_JEDES, kontrolle_alle_s: WEG.KONTROLLE_S, kontrolle: coach.kontrolle, threads: THREADS, cross_origin_isolated: !!self.crossOriginIsolated, bildzeit_rvfc: RVFC });
const zusatz = () => ({ einheit, technik: { ...technik(), zeit_je_bild: zmBericht(), messtakt: taktBericht(), rechenteil_neustarts: neuGeladen }, startton, je_minute: minuten, unterbrechungen: ub, unterdrueckte_ansagen: stillBericht(), sitzuebungen: { an: !!OPT.uebungen, geladen: !!UEBPLAN, anzahl: log.filter(x => x.art === 'uebung').length, nach_s_ruhe: UEBUNG.RUHE_S, abstand_s: UEBUNG.ABSTAND_S, hoechstens_1_je_s: UEBUNG.ZWISCHEN_S }, uebergaenge: ueb, bildzeit: bzBericht(), reiter: OPT.reiter || null, lektion_id: K?.kennung || null, haken: { ...haken, text: hakenText(haken) }, kamera_oeffnen: kamLog, ...(freigabe ? { freigabe_nach_stopp: freigabe } : {}), ...(diag ? { diagnose: diagBericht() } : {}), ...(BP ? { bild: bildBericht() } : {}), ...(kam ? { kamera: kamBericht() } : {}), ...(rec ? { aufnahme: rec.info() } : recFehler ? { aufnahme: { art: 'keine', fehler: recFehler } } : {}) });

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
      else { banner = { msg: [BILD_TEXT[c], 'info'], w: performance.now() }; showBanner(); merkeAnsage({ t: Math.round(t), text: BILD_TEXT[c], kind: 'info', code: n || 'TTS', art: 'bild' }); $('cnt').textContent = 'Ansagen: ' + log.length; }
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
function kamStart() { kamStop(); lage = new Lage(); kam = { start: kamStatus(), ereignisse: [], neustarts: 0, folge: 0, steht: null, alt: null, neuW: performance.now(), pruefW: performance.now(), laeuft: false }; if (kam.start.an) kam.timer = setInterval(bildTakt, 500); }
function kamStop() { if (kam) clearInterval(kam.timer); $('quer').hidden = true; }
const kamBericht = () => ({ status_start: kam.start, einfrier_ereignisse: kam.ereignisse.map(e => e === kam.steht ? { ...e, dauer_s: +((performance.now() - kam.neuW) / 1000).toFixed(1) } : e), neustarts: kam.neustarts, lage: lage?.bericht() ?? null });
function kamPruefen() {
  const k = kam, w = performance.now(); if (!k || !running) return;
  const pause = w - k.pruefW > 1500 || document.hidden; k.pruefW = w;
  kx.drawImage(vid, 0, 0, 64, 48); const d = new Uint32Array(kx.getImageData(0, 0, 64, 48).data.buffer), neu = !k.alt || d.some((v, i) => v !== k.alt[i]); k.alt = d;
  if (neu) {
    if (k.steht) { k.steht.dauer_s = +((w - k.neuW) / 1000).toFixed(1); k.steht.behoben = true; k.steht = null; k.folge = 0; hinweis('Kamera läuft wieder', 3000); }
    k.neuW = w; return;
  }
  if (pause && !k.steht) { k.neuW = w; return; } // Seite war kurz angehalten, kein Einfrieren
  if (w - k.neuW < STEHT_S * 1000) return;
  if (!k.steht) { k.steht = { s: +(sek() - (w - k.neuW) / 1000).toFixed(1), start_utc_ms: Math.round(Date.now() - (w - k.neuW)), dauer_s: null, neustarts: 0, behoben: false }; k.ereignisse.push(k.steht); k.versuchW = -1e9; }
  const oft = k.folge >= MAX_NEUSTART; if (k.laeuft || w - k.versuchW < (oft ? 20 : STEHT_S) * 1000) return; // nach 3 Versuchen (z. B. im Anruf) weiter alle 20 s
  k.folge++; k.neustarts++; k.steht.neustarts++; hinweis(oft ? 'Kamerabild steht. Bitte Handy prüfen.' : 'Kamerabild steht. Kamera startet neu (' + k.folge + ' von ' + MAX_NEUSTART + ') …', Infinity); kamNeu(k);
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
  await ready; if (!hg) return;
  haken = { video: $('rec').checked, messwerte: $('mw').checked }; freigabe = null;
  if (src === 'cam') {
    const st = await oeffneKamera(haken.video);
    await zeigeKamera(st);
  } else { alleSpurenZu(); kamLog = []; vid.srcObject = null; vid.muted = true; vid.src = URL.createObjectURL(src); vid.loop = false; mikro = null; mikroFehler = null; await vid.play(); }
  echtzeit = src !== 'cam' && (haken.video || Q.get('echtzeit') === '1'); // ?echtzeit=1: Datei in Echtzeit ohne Aufnahme (Messschalter) // Datei mit "Video": läuft in Echtzeit wie live (Bildrate wie am Handy messbar)
  if (!vid.srcObject && !echtzeit) { vid.pause(); vid.currentTime = 0; } // Datei: Bild fuer Bild (VIDEO_STEP), nicht in Echtzeit
  wakeAn('start');
  $('start').style.display = 'none'; $('panel').hidden = false; $('bar').hidden = false; $('report').style.display = 'none'; $('lmbar').hidden = !learnOn;
  coach = new Coach(FREQ[$('freq').value]); bzStart(); resetStats(); log = []; running = true; t0 = performance.now(); kam = null; recFehler = null; bildWeg(); diagStart();
  minute = neueMinute(); if (src === 'cam') { last = null; banner = null; kamStart(); starteAufnahme(true, 'frei'); starttonSpielen(); }
  else if (echtzeit) { last = null; banner = null; starteAufnahme(true, 'datei'); }
  einheitSetzen(src === 'cam' ? 'frei' : 'datei'); bildStart(false);
  vid.onended = () => stopSession();
  loop().catch(ausgefallen);
}
const VIDEO_STEP = 1 / 15; // v2.0.14: Datei Bild für Bild mit 15 B/s (neue Gangregel braucht mindestens 10 B/s); Echtzeit-Datei: siehe echtzeit
const seek = x => new Promise(res => { let to; const done = () => { vid.removeEventListener('seeked', done); clearTimeout(to); res(); }; to = setTimeout(done, 3000); vid.addEventListener('seeked', done); vid.currentTime = x; });
const ausgefallen = e => { console.warn('Erkennung:', e.message); diagEreignis('Erkennung ausgefallen: ' + (e.message || e)); if (running) hinweis('Erkennung ausgefallen. Bitte Stopp drücken und neu starten.', Infinity); };
async function loop() {
  let soll = performance.now(); vfcStart(); const lauf = stats;
  while (running && stats === lauf) {
    if (document.hidden || vid.readyState < 2) { await sleep(100); continue; }
    if (messPause()) { await sleep(60); soll = performance.now(); continue; }
    if (kam?.steht) { await sleep(200); soll = performance.now(); continue; } // stehendes Bild nicht auswerten
    let fr; const a = performance.now();
    if (!live()) { bildFesthalten(); fr = { t: vid.currentTime, uhr: performance.now(), q: 'Datei Bild für Bild', versatz: null }; }
    else { const rest = soll - a - 25; if (rest > 1) await sleep(rest); if (!running) break; soll = Math.max(performance.now(), soll) + 1000 / WEG.MAX_BPS; const w0 = performance.now(); fr = await holeBild(); zmAdd('warten', performance.now() - w0); if (!fr) continue; }
    if (!running) break;
    const t = fr.t; bzBild(fr); const wS = performance.now(); let r;
    try { r = await coach.step(t, fc.width, fc.height, getPatch, run, { grau, dreh: drehJetzt(), schief: lageJetzt()?.schief ?? null }); } catch (e) { if (!running) break; await rechenteilNeu(e); soll = performance.now(); continue; }
    zmAdd('gesamt', performance.now() - wS); if (!running || stats !== lauf) break; if (diag) diag.erk++;
    if (BP) { BP.frame(bildZeit(), r); bildTick(); }
    if (r.uebergaenge) ueb.push(...r.uebergaenge.map(u => ({ ...u, ...(K && vid.srcObject ? { plan_s: +(planT() - (bildZeit() - u.s)).toFixed(1) } : {}) })));
    last = r; if (K) K.lastFrameW = performance.now(); record(r); sample(r); messwerte(r); draw(r); panel(r);
    if (r.msg && TEXT_NEU[r.msg[0]]) r.msg = [TEXT_NEU[r.msg[0]], ...r.msg.slice(1)];
    if (r.msg) { const art = { p: 'lob', c: 'korrektur' }[r.msg[1]] || 'info'; if (!bildDarf(art)) { bildGesperrt(art); stillMerken(r, 'Pferd und Reiterin nicht sicher im Bild'); r.msg = null; } }
    if (r.msg && K) lessonCorrection(r.msg, r);
    else if (r.msg) { banner = { msg: r.msg, w: performance.now() }; say(r.msg[0]); merkeAnsage({ t: Math.round(t), text: r.msg[0], kind: r.msg[1], code: sIdx[r.msg[0]] || 'TTS', ausloeser: r.msg[1] === 'info' ? 'Gang oder Pause' : 'Messwerte', werte: snap(r), sicherheit: r.rider?.conf ?? r.riderAlt?.conf ?? null }); $('cnt').textContent = 'Ansagen: ' + log.length; }
    if (!live()) { // Datei: nächstes Bild holen, am Ende Bericht
      const nt = t + VIDEO_STEP; messSek.n++;
      if (!isFinite(vid.duration) || nt >= vid.duration - 0.05) { stopSession(); break; }
      await seek(nt); $('cnt').textContent = 'Ansagen: ' + log.length + ' · Video ' + Math.round(nt) + ' / ' + Math.round(vid.duration) + ' s';
    }
    await new Promise(r => setTimeout(r, 0));
    const d = (performance.now() - a) / 1000; if (d < 2) { if (live()) messSek.n++; messSek.m += d; } // längere Lücken (Anruf, Neustart) zählen nicht als langsam
  }
}
// ---------- v2.2.2: Sitzübungen, nur beim freien Reiten (Reitstunde "frei" und Freies Reiten), Regel: Uebungen in core.js ----------
let UE = null, ueTon = null, ansageBis = 0, wichtigBis = 0; // Ende der letzten Ansage / der letzten Korrektur, Kommando oder Übung (performance.now)
function uebungTick() { // 1x je s
  if (!UE && UEBPLAN && OPT.uebungen) UE = new Uebungen(UEBPLAN); if (!UE || !running || !live() || ubAuf || !BP || BP.nurAnzeige || (K && (!K.rs || !K.startPerf || K.paused))) return;
  const w = performance.now(), t = jetztS(), pt = K ? planT() : 0, frei = !K || K.lek.frei(pt), P = K ? schwerpunkt(K.plan, pt) : 'oberkoerper', frisch = last && t - last.t < 7;
  const u = UE.tick({ t, ruhe: (w - wichtigBis) / 1000, abstand: (w - Math.max(ansageBis, tonBis)) / 1000, frei, paar: bildDarf('info') && !!last?.hb, gang: last?.gait || null, sicher: !!frisch && ['Tempo', 'Beine', 'Reiterin', 'Beine, langsam'].includes(last?.g2?.warum), korrektur: !!coach.sitz?.korrekturNah(last?.t ?? 0, P, UEBUNG.VORRANG_S), inMin: log.filter(x => x.s > t - 60).length });
  if (!u) return; const d = bufs[u.ton]?.duration ?? u.dauer_s; if (K ? !K.lek.canPlay(pt, d, 'uebung') : w < busyUntil) return;
  UE.gesagt(u, t); ueTon = null; if (!muted) { if (playBuf(u.ton) === null) tts(u.text); else { const q = cur; ueTon = q; q.onended = () => { if (ueTon === q) ueTon = null; }; } }
  const info = { ausloeser: 'Übung', uebung: u.thema, passend_zu: u.gang, werte: { gang: last?.gait || null } };
  if (K) noteLesson(K.lek.add(pt, u.id, 'uebung', d, u.text), info); else { banner = { msg: [u.text, 'info'], w }; showBanner(); merkeAnsage({ t: Math.round(last?.t ?? t), text: u.text, kind: 'info', code: u.id, art: 'uebung', ...info }); $('cnt').textContent = 'Ansagen: ' + log.length; }
}
// v2.2.1: unterdrückte Sitz-Ansagen mit Grund (gesammelt in Sitz.U, Zeit = Sekunden seit Start)
const stillMerken = (r, grund) => { const a = r.msg[2]; if (r.msg[1] === 'c' && a?.thema) coach.sitz?.still(r.t, a.thema, grund, Object.values(a.werte || {})[0] ?? null); };
const stillSummen = () => { const o = {}; for (const u of coach.sitz?.U || []) { const k = o[u.grund] ||= { faelle: 0, sekunden: 0 }; k.faelle++; k.sekunden += Math.round(u.bis - u.s) + 1; } return o; };
const stillBericht = () => ({ hinweis: 'Fehler gemessen, aber nicht angesagt. s und bis = Sekunden seit Start, ein Eintrag je zusammenhängender Zeit mit gleichem Grund.', schieflage_ausgleich_bis_grad: SITZ.SCHIEF_MAX, schneller_schwenk_ab_grad_s: SITZ.SCHWENK_MAX, je_grund: stillSummen(), liste: (coach.sitz?.U || []).map(u => ({ uhrzeit: new Date(stats.start + 1000 * u.s).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }), ...u })) });
const stillHtml = () => { const e = Object.entries(stillSummen()); return e.length ? '<h3>Unterdrückte Ansagen</h3><table><tr><td>Grund</td><td>Fälle · Sekunden</td></tr>' + e.sort((a, b) => b[1].sekunden - a[1].sekunden).map(([k, v]) => `<tr><td>${k}</td><td>${v.faelle} · ${v.sekunden}</td></tr>`).join('') + '</table>' : ''; };
// Jede Ansage im Bericht: Uhrzeit, Satz, Auslöser, Messwerte, Sicherheit
function merkeAnsage(e) {
  const bis = performance.now() + 1000 * (bufs[e.code]?.duration ?? bufs[KZ[e.code]]?.duration ?? 2.5), art = e.art || { p: 'lob', info: 'gang' }[e.kind] || 'korrektur';
  ansageBis = Math.max(ansageBis, bis); if (!zaehltAlsRuhe(art)) wichtigBis = Math.max(wichtigBis, bis);
  const d = new Date(); log.push({ utc: d.toISOString(), uhrzeit: d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }), s: +jetztS().toFixed(1), satz: e.text, ausloeser: null, werte: null, sicherheit: null, ...e, sicherheit: e.sicherheit == null ? null : +(+e.sicherheit).toFixed(2) });
}
// ---------- Unterbrechung: Anruf, gesperrter Bildschirm, andere App ----------
let ub = [], ubAuf = null;
function unterbrochen(grund) {
  if (!running || ubAuf) return; ubAuf = { s: +jetztS().toFixed(1), von_utc: new Date().toISOString(), w: Date.now(), grund, dauer_s: null, weiter: null }; ub.push(ubAuf); diagEreignis('Unterbrechung: ' + grund);
  BP?.messPause(true, bildZeit()); if (K) { bildPause(); saveDraft(); }
}
function wiederDa() {
  if (!running || !ubAuf || document.hidden) return; const u = ubAuf; ubAuf = null; u.dauer_s = +((Date.now() - u.w) / 1000).toFixed(1); delete u.w;
  if (MT) { MT.pause = false; MT.seit = jetztS(); $('fps').textContent = fpsText; } BP?.messPause(false, bildZeit()); if (kam) { kam.neuW = kam.pruefW = performance.now(); kam.folge = 0; }
  actx?.resume?.().catch(() => { }); wakeAn('nach Unterbrechung'); vid.play().catch(() => { }); hinweis('Weiter nach Unterbrechung (' + Math.round(u.dauer_s) + ' s)', 4000);
  const st = vid.srcObject; if (st && kam && !kam.laeuft && (!kamLebt(st) || st.getVideoTracks()[0].muted)) kamNeu(kam); mikroPruefen();
  const f0 = stats.frames, l = stats; setTimeout(() => { if (!running || stats !== l || ubAuf) return; const ton = !actx || actx.state === 'running', bild = !st || stats.frames > f0; u.weiter = ton && bild ? 'ja' : [ton ? '' : 'Ton', bild ? '' : 'Bild'].filter(Boolean).join(' und ') + ' erst nach Antippen'; if (u.weiter !== 'ja') hinweis('Bitte einmal auf den Bildschirm tippen: ' + (ton ? 'Kamera' : 'Ton') + ' läuft nicht', Infinity); }, 8000);
}
addEventListener('pointerdown', () => { if (!running) return; if (actx && actx.state !== 'running') actx.resume().then(() => hinweis('')).catch(() => { }); if (vid.srcObject && vid.paused) vid.play().then(() => hinweis('')).catch(() => { }); });
// Aufnahme: Mikro nach einem Anruf beendet -> neu öffnen
async function mikroPruefen() { const A = rec; if (!A || !A.mix || !mikro || mikro.getAudioTracks()[0]?.readyState === 'live') return; try { mikro = A.mikro = await handyMikro(); try { A.quelle?.disconnect(); } catch { } A.quelle = actx.createMediaStreamSource(mikro); A.quelle.connect(A.mix); if (A.pegel) A.quelle.connect(A.pegel); A.merke('Mikro neu geöffnet'); } catch (e) { A.merke('Mikro nach Unterbrechung nicht verfügbar (' + (e.name || e) + ')'); } }
// ---------- Lernmodus: Messwerte je Sekunde + Markierungen ----------
// Messwerte der Gangerkennung je Sekunde (nur mit Häkchen auf der Startseite, für den Bericht)
// Jede Sekunde eine Zeile; fehlen die Gangwerte, steht der Grund dabei (z. B. "zu wenig Bilder": Gang braucht mindestens 2,5 B/s)
// v2.0.12: dazu Mittel der Bilder seit der letzten Zeile: Konfidenz Pferd/Reiter (0–1, null = nicht gefunden), Boxgröße Pferd als Anteil der Bildhöhe/-breite, Bilder mit Paar/alle
const MW_FELDER = ['s', 'gang', 'gang_grund', 'bps', 'zittern_ms', 'grund', 'pferd_conf', 'reiter_conf', 'box_h', 'box_b', 'bilder', 'paar_bilder', 'reiterin_laeufe', 'reiterin_sicher', 'reiterin_grund', 'ms_pferd_beine_kopf', 'ms_reiterin', 'ms_kontrolle', 'tempo5', 'tempo5_quer', 'tempo5_tiefe', 'bein_hz', 'bein_klar', 'bein_stimme', 'bein_bps', 'hand', 'kamera_dreh', 'drehrate', 'nase', 'blick', 'oberkoerper', 'handhoehe', 'fuss', 'handunruhe', 'seitlich_sicher', 'messtakt_stufe', 'ellbogen', 'zuegel_zupfen', 'takt_spanne_hz', 'takt_gleich', 'schieflage', 'neigung', 'gross_seitlich', 'unterdrueckt'];
let mwOn = false, mw = [], mwT = [], mwA = null;
const mwAcc = () => ({ n: 0, nB: 0, nR: 0, nSi: 0, cp: [], cr: [], bh: [], bw: [], gr: {}, dreh: [] });
const mwMittel = a => a.length ? +(a.reduce((s, x) => s + x, 0) / a.length).toFixed(3) : null;
function messwerte(r) {
  if (!mwOn || (K && K.paused)) return;
  mwT.push(r.t); while (mwT.length && mwT[0] <= r.t - 4) mwT.shift();
  const A = mwA ||= mwAcc(); A.n++; if (r.hb && r.paar) A.nB++; if (r.reiterinLauf) { A.nR++; if (r.rider) A.nSi++; else if (r.reiterinGrund) A.gr[r.reiterinGrund] = (A.gr[r.reiterinGrund] || 0) + 1; }
  if (r.hb) { if (r.hconf != null) A.cp.push(r.hconf); if (vid.videoHeight) { A.bh.push((r.hb[3] - r.hb[1]) / vid.videoHeight); A.bw.push((r.hb[2] - r.hb[0]) / vid.videoWidth); } }
  if (r.rider?.conf != null) A.cr.push(r.rider.conf); if (r.dreh != null) A.dreh.push(r.dreh);
  const s = Math.floor(K ? planT() : r.t); if (s < 0 || (mw.length && s <= mw[mw.length - 1][0])) return;
  for (let x = mw.length ? mw[mw.length - 1][0] + 1 : s; x < s; x++) mw.push(MW_FELDER.map((f, i) => i === 0 ? x : f === 'grund' ? pauseSek.has(x) ? 'Messpause' : 'keine Auswertung' : null));
  const z = v => v === undefined || v === null ? null : +v.toFixed(3), m = r.m || {}, g = r.g2 || {}, b = r.bein || {}, tk = coach.sitz?.takt(r.gait), zs = bz ? sdOf(bz.sek) : null; if (bz) bz.sek = []; mwA = null;
  mw.push([s, r.gait || null, g.warum ?? null, g.bps ?? null, zs == null ? null : Math.round(zs * 1000), !r.hb ? 'kein Pferd' : !r.paar ? 'kein Reiter' : null, mwMittel(A.cp), mwMittel(A.cr), mwMittel(A.bh), mwMittel(A.bw), A.n, A.nB, A.nR, A.nSi, Object.entries(A.gr).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null, zmMittel(msSek, 'eins'), zmMittel(msSek, 'reiterin'), zmMittel(msSek, 'pferd'), g.tempo ?? null, g.quer ?? null, g.tiefe ?? null, b.hz ?? null, b.klar ?? null, b.stimme ?? null, b.bps ?? null, r.bew?.hand ?? null, z(r.bew?.kam), mwMittel(A.dreh), z(m.ang), z(m.gaze), z(m.lean), z(m.hand), z(m.heel), z(m.wjit), coach.sitz?.sicher ?? null, MT?.stufe ?? null, z(m.elbow), z(m.flick), tk?.spanne ?? null, tk ? (tk.gleich ? 'gleichmäßig' : tk.ungleich ? 'ungleichmäßig' : 'unklar') : null, schiefSek.length ? +(schiefSek.reduce((a, b) => a + b, 0) / schiefSek.length).toFixed(1) : null, z(lagLetzt?.neigung), grossSeitlich(r.hb, vid.videoWidth, vid.videoHeight) ? 1 : 0, coach.sitz?.stillJetzt ?? null]); msSek = {}; schiefSek = [];
}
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
  const rd = r.rider || r.riderAlt; if (rd) {
    const k = rd.kp, c = rd.kc, sd = c[5] + c[11] >= c[6] + c[12] ? 0 : 1;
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
  $('gait').textContent = 'Gangart: ' + gangText(r) + ' · ' + (r.bew?.hand === 'links' ? 'linke Hand' : r.bew?.hand === 'rechts' ? 'rechte Hand' : 'Hand unsicher') + (r.hb && !r.paar ? ' · Reiterin nicht sicher' : '');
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
  if (spaet && dt > 3 && !document.hidden && !ubAuf) { unterbrochen('Seite stand ' + Math.round(dt) + ' s'); ubAuf.w -= 1000 * dt; wiederDa(); }
  if (hg?.offen.size && !document.hidden) { hg.haengt += Math.min(dt, 1.5); if (hg.haengt > 8) hg.ab('Rechenteil antwortet nicht'); } // Absturz ohne Fehlermeldung
  if (!document.hidden && actx && actx.state !== 'running') actx.resume().catch(() => { });
  schiefMelden(); uebungTick(); taktSekunde(Math.min(dt, 2)); const L = rec?.lauf; if (L && rec.art !== 'nur ton' && !rec.pausiert && rec.sliceOk && L.sek.length >= 6 && L.sek.slice(-6).every(x => !x.daten) && w - (diag.recW || -1e9) > 20000) { diag.recW = w; rec.neustart('keine Daten seit 6 s'); }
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
  if (minute) { taktSekunde(0); minuteZu(); minute = null; } if (ubAuf) { ubAuf.dauer_s = +((Date.now() - ubAuf.w) / 1000).toFixed(1); delete ubAuf.w; ubAuf = null; }
  if (isL && K.plan.offen_ab_s != null) { const e = K.lek.segs.at(-1), x = Math.round(Math.max(e.start_s, K.endPT)); e.ende_s = K.lek.end = x; if (K.phasen) K.phasen.at(-1).bis_s = x; } // "bis Stopp"
  const live = !!vid.srcObject, vZeit = vid.currentTime;
  rechenteilZu(); leinwaendeFrei(); freigabe = { ...freigeben(), rechenteil: 'beendet', leinwaende: 'freigegeben' }; // Kamera, Mikro und Videoelement sofort frei (Recorder hat sein Ende schon bekommen)
  const a = stats.ang, mins = (isL ? Math.max(0, K.endPT) / 60 : !live && isFinite(vZeit) ? vZeit / 60 : (Date.now() - stats.start) / 60000).toFixed(1);
  const behind = a.length ? Math.round(100 * a.filter(v => v < -5).length / a.length) : null;
  const med = a.length ? [...a].sort((x, y) => x - y)[a.length >> 1].toFixed(0) : '–';
  // Gang-Anteile bezogen auf ALLE ausgewerteten Bilder (vorher nur auf Bilder mit Gang: wenige Schritt-Bilder ergaben "Schritt 100 %")
  const gsum = Math.max(1, stats.frames), gunsicher = stats.frames - Object.values(stats.gait).reduce((s, v) => s + v, 0);
  const gangRows = !stats.frames ? [['Gang', '–']] : [...Object.entries(stats.gait).map(([g, v]) => ['Anteil ' + g, Math.round(100 * v / gsum) + ' %']), ['Anteil unsicher (kein Gang)', Math.round(100 * gunsicher / gsum) + ' %']];
  const anteil = p => stats.frames && p != null ? p + ' % der Zeit' : '–';
  const cnt = {}; log.filter(l => l.kind === 'c').forEach(l => cnt[l.text] = (cnt[l.text] || 0) + 1);
  const rows = [['Dauer', mins + ' min'], ['Haken', hakenText(haken)], ['Pferd erkannt', anteil(bRep.bild?.pferd_prozent)], ['Paar im Bild (Pferd und Reiter)', anteil(bRep.bild?.paar_prozent)], ['Nase zur Senkrechten (Mittel)', med + '°'], ['Anteil hinter der Senkrechten', behind === null ? '–' : behind + ' %'],
  ...gangRows, ['Ansagen gesamt', log.length], ['davon Korrekturen', log.filter(l => l.kind === 'c').length], ['davon Lob', log.filter(l => l.kind === 'p').length], ['davon Übungen', log.filter(l => l.art === 'uebung').length]];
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
  rows.push(['Schrittpausen nach Arbeit', stats.walks], ['Längste Arbeitsphase ohne Pause', Math.round(stats.maxWork / 60 * 10) / 10 + ' min'], ['Quelle', src], ['Technik', VERSION + ' · ' + THREADS + ' Thread(s) · zuletzt ' + (stats.frames ? fpsText : '– Bilder/s')]);
  { const z = bzBericht(); if (z) rows.push(['Bildzeit', Object.keys(z.quelle).join('/') + ' · Abstand Ø ' + z.abstand_mittel_ms + ' ms (' + z.bps_aus_abstand + ' B/s) · Zittern ' + z.zittern_sd_ms + ' ms · p95 ' + z.abstand_p95_ms + ' ms' + (z.versatz_uhr_bild_ms ? ' · Bild→Erkennung Ø ' + z.versatz_uhr_bild_ms.mittel + ' ms' : '')]); }
  if (isL) rows.unshift(...lessonRows());
  if (kamLog.length) rows.push(['Kamera öffnen', kamLog.map(x => x.schritt + (x.ok ? ' ✓' : ' ✗' + (x.fehler ? ' ' + x.fehler : ''))).join(' · ')]);
  rows.push(['Freigabe nach Stopp', freigabe.spuren_beendet + ' Spuren beendet, offen danach ' + freigabe.offen_danach]);
  rows.push(...bRows, ...diagRows());
  if (ueb.length) rows.push(['Übergänge (Test, sicher erkannt)', Object.entries(ueb.filter(u => u.sicher).reduce((o, u) => (o[u.art] = (o[u.art] || 0) + 1, o), {})).map(([k, v]) => k + ' ' + v + '×').join(' · ') || '–']);
  if (MT) rows.push(['Messtakt', MT.name() + (MT.log.length ? ' · Wärmeschutz: ' + MT.log.map(l => 'bei ' + mmss(l.s) + ' ' + l.nach + ' (' + l.bps + ' B/s)').join('; ') : ' · Wärmeschutz nicht nötig')]);
  if (ub.length) rows.push(['Unterbrechungen', ub.map(u => 'bei ' + mmss(u.s) + ', ' + Math.round(u.dauer_s ?? 0) + ' s (' + u.grund + ')' + (u.weiter && u.weiter !== 'ja' ? ', ' + u.weiter : '')).join('; ')]);
  if (kam?.ereignisse.length) rows.push(['Kamerabild eingefroren', kam.ereignisse.length + '× · Neustarts ' + kam.neustarts]);
  const behindRow = rows.find(r => r[0] === 'Anteil hinter der Senkrechten'); if (behindRow && behind !== null) behindRow[1] += trend(behind, prev?.behind, 'down');
  $('rep').innerHTML = '<table>' + rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('') + '</table>' +
    (bRep.bild ? '<p><small>' + ZAEHLWEISE + '</small></p>' : '') + '<h3>Schwerpunkte fürs nächste Mal</h3>' + (worst.length ? '<table>' + worst.map(([c, v]) => `<tr><td><b>${CAT[c][0]}</b> (${v} % der Zeit)<br>${CAT[c][1]}</td></tr>`).join('') + '</table>' : '<p>Keine deutlichen Schwächen erkannt.</p>') +
    (good.length ? '<h3>Das lief gut</h3><p>' + good.join(', ') + '</p>' : '') +
    '<h3>Anteil der Zeit mit Fehler je Bereich</h3><table>' + Object.entries(share).map(([c, v]) => `<tr><td>${CAT[c][0]}</td><td>${v} %${trend(v, prev?.share?.[c], 'down')}</td></tr>`).join('') + '</table>' +
    '<h3>Häufigste Korrekturen</h3><table>' + Object.entries(cnt).sort((x, y) => y[1] - x[1]).map(([k, v]) => `<tr><td>${k}</td><td>${v}×</td></tr>`).join('') + '</table>' +
    '<h3>Verlauf (letzte Einheiten)</h3><table><tr><td>Datum</td><td>Punkte · hinter Senkr. · Min</td></tr>' + hist.slice(-8).reverse().map(h => `<tr><td>${h.d} (${h.src || 'Live'})${h.rating ? ' ★' + h.rating : ''}</td><td>${h.score ?? '–'} · ${h.behind ?? '–'} % · ${h.mins}</td></tr>`).join('') + '</table>' +
    (isL ? lessonHtml() : '<h3>Alle Ansagen</h3><table>' + log.map(l => `<tr><td>${l.code ? l.code + ' · ' : ''}${l.text}${l.art === 'uebung' ? ' <small>(Übung)</small>' : ''}</td><td>${l.t} s</td></tr>`).join('') + '</table>') + minutenHtml();
  $('rep').insertAdjacentHTML('beforeend', themenHtml() + stillHtml() + (A ? '<div id="rep-auf"></div>' : '') + '<h3>War es hilfreich für die Reiterin?</h3><div id="rate" style="display:flex;gap:8px;flex-wrap:wrap">' + [1, 2, 3, 4, 5].map(n => `<button data-n="${n}">${n}</button>`).join('') + '</div><div id="rate-info" style="color:#9a958b;margin-top:6px">1 = gar nicht, 5 = sehr</div>');
  lastSum = sum; lastHist = hist;
  $('rate').onclick = e => { const n = +e.target.dataset?.n; if (!n) return; sum.rating = n; try { localStorage.setItem(HK, JSON.stringify(hist)); } catch { } $('rate-info').textContent = 'Gespeichert: ' + n + ' von 5'; };
  const cur = { version: VERSION, summary: sum, bericht: $('rep').innerText, ansagen: log, lernmodus: learn, ...mwData(), ...zusatz(), ...bRep, sent: false }; lastData = cur; rec = null;
  if (isL) { cur.lektion = lessonData(); cur.fertig = true; }
  // Speicher voll: ohne Lernmodus-Daten versuchen, sonst alten Eintrag entfernen (nie einen alten Bericht weiterreichen)
  store(LK, cur);
  $('rec-box').innerHTML = ''; diktatStart(cur, A);
  if (A) { // Aufnahme fertig schreiben, dann Endstand in den Bericht
    // Teilen-Knopf sofort sichtbar (groß, oben im Bericht); aktiv, sobald die Dateien bereitliegen
    $('rec-box').innerHTML = '<p class="rb-t">Aufnahme wird gesichert …</p><div class="rb-b"><button class="main rb-s" disabled>Einheit senden</button></div>';
    aFertig.catch(e => A.merke(e.message)).then(async () => {
      mikroZu(); cur.aufnahme = A.info(); teilHtml(cur.aufnahme); cur.bericht = $('rep').innerText; store(LK, cur); await A.bericht(cur, true);
      paket.kopf = A.kopf; paket.video = await A.dateien(); paket.bereit = true; if (lastData === cur) paketZeigen(cur);
    });
  } else { paket.bereit = true; paketZeigen(cur); }
  $('dl-info').textContent = 'Einheit ist auf dem Handy gesichert. Bitte jetzt senden.';
  $('report').style.display = 'block'; try { scrollTo(0, 0); } catch { } $('panel').hidden = true; $('bar').hidden = true; $('lmbar').hidden = true; $('lpanel').hidden = true; $('lbar').hidden = true; $('cd').hidden = true; document.body.classList.remove('lek');
}
const minutenHtml = () => minuten.length ? '<h3>Geschwindigkeit je Minute</h3><table><tr><td>Minute</td><td>B/s · ms je Bild (Pferd / Reiterin / Kontrolle) · Pause</td></tr>' + minuten.map(m => `<tr><td>${m.minute}</td><td>${m.bps ?? '–'} · ${m.ms_je_bild ?? '–'} (${m.ms_pferd_beine_kopf ?? '–'} / ${m.ms_reiterin ?? '–'} / ${m.ms_kontrolle ?? '–'}) · ${m.pause_s} s</td></tr>`).join('') + '</table>' : '';
const themenZaehlen = () => log.reduce((o, l) => { if (l.thema) { const k = (l.kind === 'p' ? 'Lob ' : '') + (SCHWERPUNKTE[l.thema] || { gang: 'Gang' }[l.thema] || l.thema); o[k] = (o[k] || 0) + 1; } return o; }, {});
const themenHtml = () => { const t = Object.entries(themenZaehlen()); return t.length ? '<h3>Themen der Ansagen</h3><p>' + t.sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n + '×').join(', ') + '</p>' : ''; };
// ---------- Rückmeldung sprechen ----------
// Die Tonaufnahme liegt neben Bericht und Video im Browser und geht nur über "Einheit senden" hinaus.
let paket = { kopf: null, video: [], ton: null, bereit: false }, rm = null;
function paketZeigen(cur) { if (!paket.bereit) return; einheitBox($('rec-box'), { kopf: paket.kopf, teile: benennen([...paket.video, ...(paket.ton ? [paket.ton] : [])], einheit.kennung), json: () => { cur.bericht = $('rep').innerText || cur.bericht; return cur; }, naechste: zurStart }); }
function diktatStart(cur, A) {
  paket = { kopf: null, video: [], ton: null, bereit: false }; const p = paket; rm?.zu();
  rm = new Rueckmeldung({ el: $('diktat'), actx, gum, tonArt, fertig: async x => {
    const id = A?.id ?? Date.parse(einheit.start_utc), teil = { id, nr: 900, art: 'rueckmeldung', start_utc_ms: x.start_ms, ende_utc_ms: x.start_ms + Math.round(1000 * x.dauer_s), dauer_s: x.dauer_s, groesse_bytes: x.blob.size, typ: x.typ, blob: x.blob }; p.ton = teil;
    cur.rueckmeldung = { datei: benennen([teil], einheit.kennung)[0].name, start_utc: new Date(x.start_ms).toISOString(), dauer_s: x.dauer_s, mikro: x.mikro, gewechselt: x.gewechselt, pegel_max: x.pegel_max };
    p.kopf ||= A ? A.kopf : { id, start_utc: einheit.start_utc, kennung: einheit.kennung, version: VERSION, reiter: OPT.reiter, lektion_id: cur.lektion_id, status: 'fertig', geteilt: false }; p.kopf.bericht = cur; store(cur.lektion ? 'rc21_lek_last' : 'rc21_u_last', cur);
    try { await teilSpeichern(teil); await kopfSpeichern(p.kopf); } catch (e) { hinweis('Rückmeldung nur bis zum Schließen der Seite gesichert: ' + (e.message || e)); }
    if (lastData === cur) paketZeigen(cur);
  } });
}
// Einheit senden (Bericht + alle Videos zusammen) / Aufnahme löschen. Dateien liegen schon bereit, damit das Teilen-Fenster direkt im Fingertipp aufgeht (iOS)
const mb = b => (b / 1e6).toFixed(b < 1e7 ? 1 : 0) + ' MB';
const berichtName = d => (d.einheit?.name || 'reitcoach_' + (d.lektion ? d.lektion.kennung + '_' : '') + (d.summary?.d || d.lektion?.start_utc?.slice(0, 16) || 'bericht').replace(/[: T]/g, '-')) + '_Bericht.json';
const uhrzeit = ms => { const d = new Date(ms), heute = d.toDateString() === new Date().toDateString(); return (heute ? '' : d.toLocaleDateString('de-DE') + ', ') + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr'; };
// kopf: gesicherte Aufnahme (null = Einheit ohne Video). Gesendet-Zeiten stehen im Kopf der Aufnahme bzw. im Bericht.
// naechste: v2.0.14 nach einer Einheit großer Knopf "Nächste Einheit" (löscht die Aufnahme vom Handy, zurück zur Startseite) statt "Aufnahme löschen"
function einheitBox(el, { kopf, teile, json, immerLoeschen, fertig, naechste }) {
  el.innerHTML = '<p class="rb-t"></p><div class="rb-b"><button class="main rb-s">Einheit senden</button><button class="rb-l">Aufnahme löschen</button></div><div class="rb-f rb-b" hidden><button class="rb-ja">Ja, noch einmal senden</button><button class="rb-nein">Nein</button></div><div class="rb-e"></div>' + (naechste ? '<div class="rb-b"><button class="rb-n">Nächste Einheit</button></div>' : '');
  const q = c => el.querySelector(c), text = t => q('.rb-t').textContent = t, files = teile.map(alsDatei), n = files.length, nT = teile.filter(t => t.art === 'rueckmeldung').length, nV = n - nT;
  const inhalt = 'Bericht' + (nV ? ' + ' + nV + (nV === 1 ? ' Video' : ' Videos') : '') + (nT ? ' + Rückmeldung' : '') + (n ? ', ' + mb(files.reduce((s, f) => s + f.size, 0)) : ' (ohne Video)');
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
const KIND = { fest: 'info', hilfe: 'info', lob: 'p', korrektur: 'c', pause: 'info', nachfrage: 'info', gang: 'info', uebung: 'info' };
const AUSLOESER = { fest: 'Plan', hilfe: 'Plan (Hilfe)', lob: 'Plan (Lob)', nachfrage: 'Plan wartet', pause: 'Bild fehlt oder Pause' };
function noteLesson(e, info = null) {
  banner = { msg: [e.text, KIND[e.kind]], w: performance.now() }; showBanner();
  merkeAnsage({ t: Math.round(e.s), text: e.text, kind: KIND[e.kind], code: e.code, art: e.kind, ausloeser: AUSLOESER[e.kind] ?? null, ...(info || {}) }); if (e.kind === 'fest' && GANG_KOMMANDO.includes(e.code) && MT) { const p = MT.pause; MT.kommando(jetztS()); if (p) taktWechsel(); } // nach einem Gang-Kommando messen, Pause später
  $('l-cnt').textContent = 'Ansagen: ' + K.lek.log.filter(x => x.kind !== 'pause').length + ' · zuletzt: ' + e.text;
}
async function startLesson(file, kennung, ohneSperre = false, rs = null) { // rs = { frei_min, lektion_min }: Reitstunde
  K = null; await checkUnsaved();
  let plan; try { plan = await (await fetch('./' + file, { cache: 'no-cache' })).json(); } catch (e) { status('Plan nicht geladen: ' + e.message); btStop(); return; } if (rs) plan = reitstunde(plan, rs); for (const k in KZ_ERSATZ) if (plan.sprechtexte?.[k]) plan.sprechtexte[k] = KZ_ERSATZ[k];
  status('Lade Ansagen …'); await soundsReady;
  wakeAn('start');
  let cam = false; haken = { video: $('rec').checked, messwerte: $('mw').checked }; freigabe = null;
  try { cam = await zeigeKamera(await oeffneKamera(haken.video)); }
  catch (e) { cam = false; if (!kamLog.some(x => !x.ok)) kamEintrag('Kamera', false, e); }
  if (!cam) { mikroZu(); alleSpurenZu(); vid.srcObject = null; } // ohne Kamera: auch kein Mikro
  K = { file, kennung, plan, lek: new Lektion(plan, durOf, { darf: bildDarf }), cam, paused: false, pausedMs: 0, pauseAt: 0, startPerf: 0, startUTC: null, gang: [], lastSec: -1, lastFrameW: 0, ende: null };
  K.phasen = phasenAus(K.lek); K.wSek = -1; K.rs = rs; K.reagiert = $('reagiert').checked && cam && !ohneSperre && !rs ? new Reaktion(K.lek) : null; K.rT = null;
  coach = new Coach({ ...FREQ.normal, maxPerMin: plan.regeln?.korrekturen_pro_min_max ?? 3, freiMaxPerMin: plan.regeln?.frei_max_pro_min ?? 5, lesson: true, cats: LESSON_CATS, ...(rs ? { sitz: () => K && K.startPerf > 0 && !K.paused ? { schwerpunkt: schwerpunkt(plan, planT()), frei: K.lek.frei(planT()), darf: art => bildDarf(art === 'gang' ? 'info' : art) && K.lek.canPlay(planT(), 3, art) } : null } : {}),
    frei: () => !!K && K.startPerf > 0 && K.lek.frei(planT()), gate: (art = 'korrektur') => !!K && !K.paused && K.startPerf > 0 && K.lek.canCorrect(planT(), 2.5, art) });
  resetStats(); log = []; bildWeg();
  document.body.classList.add('lek'); $('start').style.display = 'none'; $('report').style.display = 'none'; $('lpanel').hidden = false; $('lbar').hidden = false; $('panel').hidden = true; $('bar').hidden = true; $('lmbar').hidden = true;
  $('l-cam').textContent = cam ? 'Kamera: an' : 'Kamera: aus (nur Ton)'; $('l-cnt').textContent = 'Ansagen: 0';
  $('pause').disabled = true; $('weiter').disabled = true; $('ende').textContent = rs ? 'Stopp & Bericht' : 'Stunde beenden';
  // Countdown 5 s
  $('cd').hidden = false; for (let i = 5; i > 0; i--) { $('cd').textContent = i; await sleep(1000); } $('cd').hidden = true;
  running = true; t0 = performance.now(); echtzeit = false; bzStart(); diagStart(); minute = neueMinute();
  last = null; banner = null; kamStart(); starteAufnahme(cam, kennung); einheitSetzen(kennung); starttonSpielen();
  const k = K, meins = () => running && K === k;
  // Startprüfung: die Planuhr beginnt erst, wenn Pferd und Reiter erkannt sind. Kurztest zu Fuß und Lektion ohne Kamera beginnen sofort.
  k.wartet = cam && !ohneSperre;
  if (cam) {
    const frist = setTimeout(() => { if (meins() && !BP) { bildAus('Erkennung nicht geladen'); k.wartet = false; } }, 60000);
    ready.then(() => {
      clearTimeout(frist); if (!meins()) return;
      if (!hg) { bildAus('Erkennung nicht geladen'); k.wartet = false; return; }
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
  { const w = performance.now(), d = (K.paused ? K.pauseAt : w) - (K.tickW ?? w); K.tickW = w; if (d > 2000) K.pausedMs += d; } // Seite stand still: Planuhr nicht weiterlaufen lassen
  if (ubAuf) { showLesson(planT()); return; } // Anruf, Sperre, andere App: Lektion hält an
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
  if (K.plan.offen_ab_s != null) { const P = K.plan, o = t >= P.offen_ab_s; $('l-gang').textContent = (i.gang === 'frei' ? 'Schwerpunkt ' : i.gang + ' · Schwerpunkt ') + SCHWERPUNKTE[schwerpunkt(P, t)]; $('l-rest').textContent = o ? 'seit ' + mmss(t - P.offen_ab_s) + ', bis Stopp' : 'Rest ' + mmss(i.rest); } else $('l-rest').textContent = 'Rest ' + mmss(i.rest) + ' (Stunde ' + mmss(i.total) + ')';
  $('l-next').textContent = i.next ? 'Nächste in ' + mmss(i.next.in) + ': ' + i.next.text : 'Nächste: –';
  $('l-erk').textContent = 'Erkannter Gang: ' + (K.cam ? gangText(last) : '– (ohne Kamera)');
  if (!K.paused) showBanner();
}
// Korrektur (und im Abschnitt "frei" auch Lob) aus der Kamera: nur, wenn der Plan sie gerade zulässt
function lessonCorrection(msg, r) {
  if (!K.startPerf || K.paused) return;
  const t = planT(), art = msg[1] === 'c' ? 'korrektur' : msg[1] === 'p' && (K.rs || K.lek.frei(t)) ? 'lob' : msg[1] === 'info' && K.rs && K.lek.frei(t) ? 'gang' : null; if (!art) return;
  const n = sIdx[msg[0]], d = bufs[n]?.duration ?? 0.9 + msg[0].length * 0.07;
  if (!K.lek.offer(t, msg[0], d, n || 'TTS', art)) { stillMerken({ msg, t: r.t }, 'Plan oder Obergrenze je Minute'); return; } // TTS = keine Tondatei, Sprachausgabe des Handys
  if (playBuf(n) === null) tts(msg[0]);
  if (K.rs) coach.sitz.gesagt(msg, r.t); noteLesson(K.lek.log[K.lek.log.length - 1], msg[2] || { ausloeser: 'Messwerte', werte: snap(r), sicherheit: r.rider?.conf ?? r.riderAlt?.conf ?? null });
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
  return { kennung: K.kennung, plan: p.name, plan_datei: K.file, plan_stand: p.stand, ...(K.rs ? { reitstunde: K.rs, schwerpunkte: p.schwerpunkte } : {}), version: VERSION, start_utc: K.startUTC, ende: K.ende || 'läuft', plan_zeit_s: Math.round(Math.max(0, t)), kamera: K.cam, ...(K.ohneBild ? { ohne_bilderkennung: K.ohneBild } : {}),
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
    return { nr: p.nr, teil: p.teil, von_s: p.von_s, bis_s: p.bis_s, ansagen: an.length, feste: n('fest'), hilfen: n('hilfe'), korrekturen: n('korrektur'), lob: n('lob'), gang_ansagen: n('gang'), uebungen: n('uebung'), max_ansagen_60s: mx,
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
    ['Ansagen fest · Hilfe · Lob · Korrektur', n('fest') + ' · ' + n('hilfe') + ' · ' + n('lob') + ' · ' + n('korrektur')], ['Übungen', OPT.uebungen ? n('uebung') : 'aus'], ['Größte Zahl Ansagen in 60 s', L.max_ansagen_60s],
    ['Gang passt zum Plan', L.gang_passt_prozent === null ? '–' : L.gang_passt_prozent + ' % (von ' + L.gang_erkannt_s + ' s)'], ['Kamera', L.kamera ? 'an' : 'aus']];
}
function lessonHtml() {
  const L = lessonData();
  return phasenHtml(L) + '<h3>Plan (Abschnitte)</h3><table>' + L.segmente.map(s => `<tr><td>${s.id} · ${s.phase} · ${s.gang} (${s.hand})${s.teil ? ' · ' + s.teil : ''}</td><td>${mmss(s.start_s)}–${mmss(s.ende_s)}</td></tr>`).join('') + '</table>' +
    '<h3>Alle Ansagen</h3><table>' + L.ansagen.map(a => `<tr><td>${a.code || ''} · ${a.text} <small>(${a.art === 'uebung' ? 'Übung' : a.art}${a.teil ? ', ' + a.teil : ''})</small></td><td>${mmss(a.s)}</td></tr>`).join('') + '</table>' +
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
document.addEventListener('visibilitychange', () => { diagEreignis(document.visibilityState); if (document.hidden) { unterbrochen('Seite nicht sichtbar'); rec?.anhalten(); return; } if (actx) actx.resume(); rec?.fortsetzen(); wiederDa(); if (running) wakeAn('sichtbar'); });
$('go-rs').onclick = () => { unlock(true); drehFreigabe(); btStart(); wakeAn('tipp'); optSpeichern(); startLesson('reitstunde.json', 'reitstunde', false, { frei_min: +(Q.get('frei') ?? OPT.frei_min), lektion_min: +(Q.get('lek') ?? OPT.lektion_min) }).catch(e => { btStop(); status('Fehler: ' + e.message); }); };
$('go-lek').onclick = () => { unlock(true); drehFreigabe(); btStart(); wakeAn('tipp'); startLesson(lektion().datei, lektion().id).catch(e => { btStop(); status('Fehler: ' + e.message); }); };
$('go-kurz').onclick = () => { unlock(true); drehFreigabe(); btStart(); startLesson('lektion_kurz.json', 'lektion1-kurz', true).catch(e => { btStop(); status('Fehler: ' + e.message); }); };
$('pause').onclick = pauseLesson; $('weiter').onclick = resumeLesson; $('ende').onclick = endLesson;
function zurStart() { rm?.zu(); rm = null; K = null; lastData = null; $('rec-box').innerHTML = ''; $('report').style.display = 'none'; $('start').style.display = 'grid'; erkennungNeu(); try { scrollTo(0, 0); } catch { } zeigeFunde(); }
$('again').onclick = zurStart;
$('mw').onchange = $('ueb').onchange = $('kz').onchange = $('reagiert').onchange = $('rs-frei').onchange = $('rs-lek').onchange = optSpeichern;
$('rec').onchange = () => $('rec-warm').hidden = !$('rec').checked;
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
window.__state = () => ({ takt: MT && { stufe: MT.stufe, pause: MT.pause, ...taktBericht() }, minuten, ub, startton, sitz: coach.sitz && { L: coach.sitz.L, sicher: coach.sitz.sicher }, kontrolle: coach.kontrolle, ueb, g2: last?.g2, reagiert: K?.reagiert && { w: K.reagiert.w, log: K.reagiert.log }, cam: K ? K.cam : !!vid.srcObject, spuren: offeneSpuren().length, kamLog, haken, freigabe, recFps: rec?.fps ?? null, diag: diag && diagBericht(), mw, rec: rec && { stufe: rec.stufe, letzte: rec.letzte, neustarts: rec.neustarts, pausiert: rec.pausiert, senken: g => rec.senken(g) }, anh, bild: BP && { z: BP.zustand, ampel: BP.ampel(), text: BP.text(), ...bildBericht() }, paused: !!K?.paused, hin: $('bildhinweis').hidden ? null : $('bildhinweis').innerText, kam: kam && kamBericht(), auf: rec?.info(), hg: !!hg, running, bt: !!btOsc, t: planT(), lek: K?.lek?.log, log, frames: stats?.frames, horse: stats?.horse, fps: $('fps').textContent, gait: last?.gait, ang: last?.m?.ang });
