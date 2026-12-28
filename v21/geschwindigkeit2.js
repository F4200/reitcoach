// Auftrag 2f Teil 1: Tempotest 20 min mit der Last von Weg A, wie sie später in der App läuft. Die App-Dateien bleiben unverändert.
// Je Bild EIN Modell (192) für Pferderahmen, Beine und Kopf, Reiterin jedes 2. Bild, YOLOX alle 2 s zur Kontrolle, höchstens 9 B/s, Videoaufnahme und Messwerte an.
// Feste Ausschnitte ohne Rücksicht auf das Bild: Die Last ist immer gleich, auch ohne Pferd.
// 2f2: Schalter "Aufnahme aus", "5 s messen, 5 s Pause", "Rechenteil alle 4 min neu starten". Nach jedem Test werden Rechenteil, Modelle und Leinwände freigegeben, der nächste Start beginnt frisch.
import { Coach, MODELLE, SCHWENK, eingabe, liesRahmen, liesPunkte, maskeIns, spreizung, headGeom, reiterinAusschnitt } from './core.js?v=2.2.0';
import { Lage, LAGE_TEXT } from './lage.js?v=2.1.2';
import { Aufnahme, MIKRO, gefunden, loeschen } from './aufnahme.js?v=2.0.14';
const $ = i => document.getElementById(i), Q = new URLSearchParams(location.search), vid = $('vid'), VERSION = 'tempotest-2f2', jetzt = () => performance.now(), warte = ms => new Promise(r => setTimeout(r, ms));
const LAST = { MAX_BPS: 9, REITERIN_JEDES: 2, YOLOX_ALLE_S: 2, KOPF_ALLE_S: 1 }, EINS = { datei: 'modelle/pferd_rtmdet_ins_tiny_192.onnx', art: 'rtmins', S: 192, MIN: 0.3 };
const KURZ = Q.get('kurz') === '1', MIN = Math.max(1, Math.min(30, +Q.get('min') || 20)), MINUTE = KURZ ? 6000 : 60000; // ?kurz=1: Minute = 6 s, ?min=: Anzahl Minuten (nur zum Prüfen der Seite)
const THREADS = Q.get('threads') === '0' || !self.crossOriginIsolated ? 1 : Math.min(4, navigator.hardwareConcurrency || 2);
const NAMEN = { eins: 'Pferd, Beine, Kopf', reiterin: 'Reiterin', yolox: 'Kontrolle' }, KENNUNG = 'tempotest', MERK = 'rc21_tempotest', MERK_MODELL = 'rc21_tempotest_modell', ZIEL = 8, TAKT_MS = 5000, NEUSTART_MIN = 4;
const lies = k => { try { return localStorage.getItem(k); } catch { return null; } }, merke = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
$('ablauf').textContent = 'Dauer ' + MIN + ' min. Ziel: in jeder Minute mindestens ' + ZIEL + ' Bilder je Sekunde.'; $('quer').textContent = LAGE_TEXT;

// ---------- Modelle im Worker der App ----------
let w = null, nr = 0, bereit = false; const offen = new Map(), frage = (m, tr) => new Promise((res, rej) => { offen.set(++nr, { res, rej }); w.postMessage({ ...m, id: nr }, tr || []); });
const beendeRechenteil = () => { w?.terminate(); w = null; bereit = false; for (const o of offen.values()) o.rej(new Error('Rechenteil beendet')); offen.clear(); };
async function ladeRechenteil(quellen) {
  beendeRechenteil(); w = new Worker(new URL('./erkennung-worker.js?v=2.1.2&t=' + THREADS, import.meta.url), { type: 'module' });
  const alle = t => { for (const o of offen.values()) o.rej(new Error(t)); offen.clear(); }; w.onerror = e => alle(e.message || 'Worker-Fehler');
  w.onmessage = ({ data: m }) => { const o = offen.get(m.id); offen.delete(m.id); if (m.fehler) o?.rej(new Error(m.fehler)); else o?.res(m.out); };
  await frage({ lade: quellen || MODELL_URL }); bereit = true;
}
const MODELL_URL = Object.fromEntries(Object.entries({ eins: EINS.datei, reiterin: MODELLE.reiterin.datei, yolox: MODELLE.pferd.datei }).map(([k, d]) => [k, new URL(d, location.href).href]));
// Nur für den Neustart alle 4 min: Modelle einmal holen und bereithalten, sonst lädt jeder Neustart rund 57 MB aus dem Netz
async function modelleBereithalten() { const o = {}; for (const [k, u] of Object.entries(MODELL_URL)) { const a = await fetch(u); if (!a.ok) throw new Error('Modell ' + k + ': ' + a.status); o[k] = URL.createObjectURL(await a.blob()); } return o; }
async function laden() {
  $('status').textContent = 'Lade Modelle …'; await ladeRechenteil(); $('status').textContent = 'Bereit. ' + VERSION + ' · ' + THREADS + (THREADS > 1 ? ' Kerne' : ' Kern (langsam: Seite einmal neu laden)'); startFrei();
}
const startFrei = () => $('start').disabled = !bereit || !!T || $('modell').value.trim().length < 2;
$('modell').value = lies(MERK_MODELL) || ''; $('modell').oninput = startFrei;

// ---------- Bild festhalten und Ausschnitte, wie in app.js ----------
const lw = () => document.createElement('canvas'); let fc = lw(), fcB = lw(), neu = false, kette = 0;
const malen = c => { const W = vid.videoWidth, H = vid.videoHeight; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } c.getContext('2d', { willReadFrequently: true }).drawImage(vid, 0, 0, W, H); };
function rueckruf() { const l = ++kette; if (!vid.requestVideoFrameCallback) return; const cb = () => { if (l !== kette) return; if (!T?.ruht) { malen(fcB); neu = true; } vid.requestVideoFrameCallback(cb); }; vid.requestVideoFrameCallback(cb); }
async function holeBild() { const a = jetzt(); while (!neu && jetzt() - a < 500) await warte(4); if (neu) { neu = false; [fc, fcB] = [fcB, fc]; return true; } if (!vid.requestVideoFrameCallback) { malen(fc); return true; } return false; }
let PC = {}; function getPatch(b, w, h) {
  const c = PC[w + 'x' + h] ||= Object.assign(lw(), { width: w, height: h }).getContext('2d', { willReadFrequently: true }), bw = b[2] - b[0], bh = b[3] - b[1], sc = Math.min(w / bw, h / bh), ox = (w - bw * sc) / 2, oy = (h - bh * sc) / 2;
  c.fillStyle = 'rgb(114,114,114)'; c.fillRect(0, 0, w, h); c.drawImage(fc, b[0], b[1], bw, bh, ox, oy, bw * sc, bh * sc); const d = c.getImageData(0, 0, w, h).data, n = w * h, u = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { u[i] = d[j] / 255; u[n + i] = d[j + 1] / 255; u[2 * n + i] = d[j + 2] / 255; } return { data: u, toF: (x, y) => [b[0] + (x - ox) / sc, b[1] + (y - oy) / sc] };
}
let gc = null; function grau() { const W = SCHWENK.BREITE, H = Math.max(8, Math.round(W * fc.height / fc.width)); if (!gc || gc.canvas.height !== H) gc = Object.assign(lw(), { width: W, height: H }).getContext('2d', { willReadFrequently: true }); gc.drawImage(fc, 0, 0, W, H); const d = gc.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (77 * d[j] + 150 * d[j + 1] + 29 * d[j + 2]) >> 8; return { d: g, w: W, h: H }; }

// Alle eigenen Leinwände freigeben (Größe 0 gibt den Bildspeicher sofort frei, wichtig bei Safari)
function leinwaendeFrei() { for (const c of [fc, fcB, gc?.canvas, ...Object.values(PC).map(x => x.canvas)]) if (c) c.width = c.height = 0; fc = lw(); fcB = lw(); gc = null; PC = {}; neu = false; }

// ---------- Rechnung je Bild ----------
let T = null, B = null, sperre = null; // T = laufender Test, B = Bericht
const mw = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null, rund = (x, n = 1) => x == null ? null : +x.toFixed(n), p95 = a => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(0.95 * a.length))] : null;
async function rechne(k, data, dims) { const a = jetzt(), o = await frage({ name: k, data, dims }), d = jetzt() - a; T.sek.ms[k].push(d); T.min.ms[k].push(d); return o; }
async function bild(i) {
  const t = (jetzt() - T.p0) / 1000, W = fc.width, H = fc.height, h = 0.25 * Math.min(W, H), cx = W / 2, cy = H / 2, hb = [cx - 0.7 * h, cy - 0.5 * h, cx + 0.7 * h, cy + 0.5 * h], M = MODELLE, ko = T.coach, S = EINS.S;
  const g = grau(), sw = ko.schwenk.step(g, [hb[0] * g.w / W, hb[1] * g.h / H, hb[2] * g.w / W, hb[3] * g.h / H]), r = { t, hb, hbFest: hb, segFrisch: true, reiterinSicher: false, schwenk: sw && { ...sw, dx: 0, dy: 0 } };
  const b = [cx - 1.1 * h, hb[3] - 1.15 * h, cx + 1.1 * h, hb[3] + 0.1 * h, h], P = getPatch(b.slice(0, 4), S, S), o = await rechne('eins', P.data, [1, 3, S, S]), e = liesRahmen(EINS, o).pferd[0]; if (e) T.min.pferd++;
  const m = maskeIns(EINS, o, e || { i: 0, box: [0.1 * S, 0.25 * S, 0.9 * S, 0.75 * S] }), x = spreizung(m, P, b, S); ko.beine.S.push({ t, x });
  if (t - T.kopf >= LAST.KOPF_ALLE_S) { T.kopf = t; headGeom(m, true); }
  if (i % LAST.REITERIN_JEDES === 0) { const R = M.reiterin; liesPunkte(R, await rechne('reiterin', getPatch(reiterinAusschnitt(R, [cx - 0.2 * h, cy - 0.9 * h, cx + 0.2 * h, cy]), R.W, R.H).data, [1, 3, R.H, R.W])); }
  if (t - T.yolox >= LAST.YOLOX_ALLE_S) { T.yolox = t; const Y = M.pferd; liesRahmen(Y, await rechne('yolox', eingabe(Y, getPatch([hb[0] - 0.2 * h, hb[1] - 0.8 * h, hb[2] + 0.2 * h, hb[3] + 0.08 * h], Y.S, Y.S).data), [1, 3, Y.S, Y.S])); }
  ko.hist.push(r); ko.after(r); T.bein = x;
}

// ---------- Minuten, Messwerte, Bericht ----------
const leer = () => ({ eins: [], reiterin: [], yolox: [] }), neueSek = () => ({ t0: jetzt(), n: 0, mess: 0, ms: leer(), pause: 0 }), neueMinute = () => ({ t0: jetzt(), n: 0, mess: 0, ms: leer(), rechen: [], pause: 0, pferd: 0, rec: [], verdeckt: false });
const MW_FELDER = ['s', 'bps', 'ms_eins', 'ms_reiterin', 'ms_kontrolle', 'pause_prozent', 'aufnahme_bps', 'aufnahme_kbit_s', 'spreizung', 'verdeckt', 'gemessen_s'];
function minuteDaten() {
  const m = T.min, d = jetzt() - m.t0, re = mw(m.rechen);
  return { minute: T.minuten.length + 1, sekunden: rund(d / 1000), messzeit_s: rund(m.mess / 1000), bps_messphase: m.mess ? rund(1000 * m.n / m.mess) : null, bilder_pro_s: rund(1000 * m.n / d), rechenzeit_je_bild_ms: rund(re, 0), rechenzeit_p95_ms: rund(p95(m.rechen), 0), pause_prozent: m.mess ? Math.round(100 * m.pause / m.mess) : null, ohne_grenze_bps: re ? rund(1000 / re) : null,
    ms: Object.fromEntries(Object.entries(m.ms).map(([k, a]) => [k, rund(mw(a), 0)])), laeufe: Object.fromEntries(Object.entries(m.ms).map(([k, a]) => [k, a.length])), aufnahme_bps: rund(mw(m.rec)), ...(m.verdeckt ? { seite_verdeckt: true } : {}) };
}
function minuteEnde(rest) { const d = jetzt() - T.min.t0; if ((T.min.n || !rest) && (!rest || d >= MINUTE / 12)) T.minuten.push(minuteDaten()); T.min = neueMinute(); if (!rest) sichern(false); }
function bericht(fertig) {
  const m = T.minuten, b = m.map(x => x.bps_messphase).filter(x => x != null), A = T.rec?.info?.();
  return { art: 'tempotest', version: VERSION, iphone_modell: T.modell, start_utc: T.start, fertig, abgebrochen: !!T.stopp, schalter: T.schalter, seite: T.seite, ende_utc: fertig ? T.ende || null : null, neustarts_rechenteil: T.neustarts.map(({ ziel, ...x }) => x), soll_min: MIN, minute_s: MINUTE / 1000, quelle: T.kamera ? 'Kamera' : 'Datei', bild: T.groesse, kerne: THREADS, browser: navigator.userAgent, last: { ...LAST, eins: EINS.datei.split('/').pop() },
    mittel_bps: rund(mw(b)), kleinste_minute_bps: b.length ? Math.min(...b) : null, minuten_ab_8: b.filter(x => x >= ZIEL).length, minuten: m,
    aufnahme: A ? { art: A.art, bild: A.bild, bilder_pro_s_soll: A.bilder_pro_s_soll, mikro: !!A.mikro_geraet, neustarts: A.neustarts.length, meldungen: A.meldungen.map(x => x.text), verworfen: T.verworfen ?? null } : null, lage: T.lage.bericht(), fehler: T.fehler, messwerte_felder: MW_FELDER, messwerte_je_s: T.mw };
}
const sichern = fertig => { B = bericht(fertig); merke(MERK, JSON.stringify(B)); };
const komma = x => x == null ? '–' : String(x).replace('.', ','), zelle = (x, t = 'td') => Object.assign(document.createElement(t), { textContent: komma(x) }), zeile = (a, t) => { const tr = document.createElement('tr'); tr.append(...a.map(x => zelle(x, t))); return tr; };
function sekunde() {
  if (!T) return; const s = T.sek, d = jetzt() - s.t0, ges = jetzt() - T.p0, a = T.rec?.letzte, bps = s.mess ? 1000 * s.n / s.mess : null, ms = Object.fromEntries(Object.entries(s.ms).map(([k, x]) => [k, rund(mw(x), 0)])); T.sek = neueSek();
  const recB = a ? a.aufnahme_bps ?? a.gemalt_bps : null; if (recB != null) T.min.rec.push(recB); if (document.hidden) T.min.verdeckt = true;
  T.mw.push([Math.round(ges / 1000), rund(bps), ms.eins, ms.reiterin, ms.yolox, s.mess ? Math.round(100 * s.pause / s.mess) : null, recB, a?.kbit_s ?? null, rund(T.bein, 3), document.hidden ? 1 : 0, rund(s.mess / 1000)]);
  $('phase').textContent = 'Minute ' + Math.min(MIN, T.minuten.length + 1) + ' von ' + MIN; const kl = Object.assign(document.createElement('small'), { textContent: 'B/s' }); if (T.neuLaeuft) $('bps').textContent = '…'; else if (bps != null) $('bps').replaceChildren(komma(bps.toFixed(1)), kl); $('phase').textContent += T.neuLaeuft ? ', Rechenteil startet neu' : T.ruht ? ', Pause' : '';
  const l = T.minuten.at(-1); $('minute').textContent = l ? 'Letzte Minute: ' + komma(l.bps_messphase) + ' B/s, Reserve ' + l.pause_prozent + ' %' : 'Läuft …';
  for (const k in ms) if (ms[k] != null) T.letzt[k] = ms[k]; $('ms').replaceChildren(...Object.keys(NAMEN).map(k => zeile([NAMEN[k], T.letzt[k] == null ? '–' : T.letzt[k] + ' ms']))); $('recinfo').textContent = !T.rec ? (T.schalter.aufnahme ? 'Aufnahme läuft nicht' : 'Aufnahme aus') : (T.rec.art === 'nur ton' ? 'Aufnahme: nur Ton' : 'Aufnahme: ' + komma(recB) + ' B/s') + (T.mikro || !T.rec ? '' : ', ohne Mikro');
  if (T.kamera) { const q = T.lage.pruefe(vid); $('quer').hidden = !q.hinweis; if (q.neuStart) kameraNeu('hochkant'); }
}

// ---------- Kamera, Mikro, Aufnahme ----------
const spurenZu = s => s?.getTracks().forEach(t => t.stop()), tonArt = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch { } };
async function kamera() { spurenZu(vid.srcObject); vid.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); await Promise.race([vid.play(), warte(5000)]); }
function kameraNeu(grund) { if (!T || T.kamLaeuft) return; const X = T; X.kamLaeuft = true; X.fehler.push('Kamera neu geöffnet (' + grund + ')'); kamera().then(() => { if (T === X) rueckruf(); else kameraZu(); }).catch(e => X.fehler.push('Kamera: ' + (e.message || e.name))).finally(() => X.kamLaeuft = false); }
function kameraZu() { spurenZu(vid.srcObject); vid.srcObject = null; vid.removeAttribute('src'); vid.load(); }
const wach = async () => { try { if (!sperre || sperre.released) sperre = await navigator.wakeLock?.request('screen'); } catch { } };
document.addEventListener('visibilitychange', () => { if (!T) return; if (document.hidden) { T.min.verdeckt = true; T.rec?.anhalten(); } else { wach(); T.actx?.resume?.().catch(() => { }); vid.play().catch(() => { }); T.rec?.fortsetzen(); } });
// Reste eines abgestürzten Tests löschen, nur eigene (Kennung), nie Aufnahmen der App
async function aufraeumen() { let n = 0; try { for (const f of await gefunden()) if (f.kopf.kennung === KENNUNG) { await loeschen(f.kopf.id); n++; } } catch { } return n; }

// ---------- Neustart des Rechenteils im laufenden Test ----------
// B/s über die letzten bzw. nächsten 30 s Messzeit (Pausen und Neustarts zählen nicht)
const FENSTER = MINUTE / 2;
function bpsVor() { const z = T.zeiten.filter(x => x > T.mess - FENSTER).length, d = Math.min(FENSTER, T.mess); return d > 0 ? rund(1000 * z / d) : null; }
function neustartNach(X) { const e = X.neustarts.at(-1); if (!e || e.ziel == null || (X.mess < e.ziel && !X.zu)) return; const ab = e.ziel - FENSTER, d = Math.min(X.mess, e.ziel) - ab; e.bps_danach = d >= FENSTER / 6 ? rund(1000 * X.zeiten.filter(x => x > ab && x <= e.ziel).length / d) : null; e.danach_s = rund(d / 1000); e.ziel = null; }
async function neustart(X) {
  const a = jetzt(), e = { s: Math.round((a - X.p0) / 1000), bps_davor: bpsVor(), davor_s: rund(Math.min(FENSTER, X.mess) / 1000), laden_ms: null, unterbrechung_ms: null, bps_danach: null, danach_s: null, ziel: null };
  neustartNach(X); X.neustarts.push(e); X.neuLaeuft = true; try { await ladeRechenteil(X.quellen); } finally { X.neuLaeuft = false; } e.laden_ms = Math.round(jetzt() - a); X.wartet = { e, a }; neu = false;
}

// ---------- Ablauf ----------
let laeufe = 0; const LADEZEIT = new Date().toISOString(), LADEART = performance.getEntriesByType?.('navigation')[0]?.type ?? null, MERK_ENDE = 'rc21_tempotest_ende';
async function starten(datei) {
  const modell = $('modell').value.trim(); if (!bereit || T || modell.length < 2) return; $('start').disabled = true; merke(MERK_MODELL, modell); let mikro = null, mikroFehler = null, actx = null, quellen = null; const schalter = { aufnahme: !$('s-aus').checked, takt_5s: $('s-takt').checked, neustart_4min: $('s-neu').checked };
  if (schalter.aufnahme) try { actx = new (window.AudioContext || window.webkitAudioContext)(); actx.resume().catch(() => { }); } catch { } wach();
  try {
    if (datei) { vid.srcObject = null; vid.src = URL.createObjectURL(datei); vid.loop = true; await vid.play(); }
    else { tonArt('playback'); await kamera(); if (schalter.aufnahme) { tonArt('play-and-record'); try { mikro = await navigator.mediaDevices.getUserMedia({ audio: MIKRO }); } catch (e) { mikroFehler = e.name || String(e); } await warte(300); } if (vid.srcObject?.getVideoTracks()[0]?.readyState !== 'live') { spurenZu(mikro); mikro = null; mikroFehler = 'Kamera hat Vorrang'; await kamera(); } }
    if (schalter.neustart_4min) { $('status').textContent = 'Halte Modelle bereit …'; quellen = await modelleBereithalten(); }
  } catch (e) { spurenZu(mikro); kameraZu(); actx?.close().catch(() => { }); $('status').textContent = 'Start nicht möglich: ' + (e.message || e.name); $('start').disabled = false; return; }
  $('vor').hidden = true; $('ende').hidden = true; $('lauf').hidden = false; await aufraeumen();
  T = { modell, start: new Date().toISOString(), kamera: !datei, p0: jetzt(), minuten: [], fehler: mikroFehler ? ['ohne Mikro (' + mikroFehler + ')'] : [], mw: [], letzt: {}, kopf: -1e9, yolox: -1e9, coach: new Coach({ lesson: true }), lage: new Lage(), min: neueMinute(), sek: neueSek(), stopp: false, mikro, actx, bein: null, schalter, quellen, neustarts: [], mess: 0, zeiten: [], ruht: false, neuT: 0,
    seite: (() => { const n = ++laeufe, l = +lies(MERK_ENDE) || null; return { neu_geladen: n === 1, test_nr_seit_laden: n, geladen_utc: LADEZEIT, ladeart: LADEART, pause_seit_letztem_test_s: l ? Math.round((Date.now() - l) / 1000) : null }; })() };
  const X = T; if (schalter.aufnahme) try { X.rec = new Aufnahme({ vid, actx, mikro, mitBild: true, kennung: KENNUNG, kopf: { version: VERSION }, melde: () => { }, einblendung: () => ({ zeit: Math.round((jetzt() - X.p0) / 1000) + ' s', gang: 'Tempotest', ansage: '', hinweis: '' }) }); await X.rec.start(); } catch (e) { X.fehler.push('Aufnahme: ' + (e.message || e)); X.rec?.stop().catch(() => { }); X.rec = null; }
  neu = false; rueckruf(); X.p0 = X.neuT = jetzt(); X.min = neueMinute(); X.sek = neueSek(); const uhr = setInterval(sekunde, 1000); let i = 0, stehen = 0, soll = jetzt();
  const zeit = d => { X.mess += d; X.min.mess += d; X.sek.mess += d; while (X.zeiten.length && X.zeiten[0] <= X.mess - 2 * FENSTER) X.zeiten.shift(); neustartNach(X); };
  while (!X.stopp) {
    if (jetzt() - X.min.t0 >= MINUTE) { minuteEnde(false); if (X.minuten.length >= MIN) break; }
    if (schalter.neustart_4min && jetzt() - X.neuT >= NEUSTART_MIN * MINUTE) { X.neuT += NEUSTART_MIN * MINUTE; try { await neustart(X); } catch (e) { X.fehler.push('Neustart: ' + (e.message || e)); break; } soll = jetzt(); continue; }
    if (schalter.takt_5s) { const ph = (jetzt() - X.p0) % (2 * TAKT_MS); if (ph >= TAKT_MS) { X.ruht = true; neu = false; await warte(Math.min(100, 2 * TAKT_MS - ph)); soll = jetzt(); continue; } X.ruht = false; }
    const a = jetzt(), rest = soll - a; if (rest > 1) await warte(rest); soll = Math.max(jetzt(), soll) + 1000 / LAST.MAX_BPS;
    const da = !!vid.videoWidth && await holeBild(), p = jetzt() - a; X.min.pause += p; X.sek.pause += p;
    if (!da) { stehen++; if (stehen === 4) { rueckruf(); vid.play().catch(() => { }); } if (stehen === 12 && X.kamera) kameraNeu('kein Bild'); if (stehen > 60) { X.fehler.push('kein Kamerabild'); break; } await warte(50); }
    else { stehen = 0; const c = jetzt(); try { await bild(i++); } catch (e) { X.fehler.push(e.message || String(e)); break; } X.min.rechen.push(jetzt() - c); X.min.n++; X.sek.n++; X.zeiten.push(X.mess + jetzt() - a); if (X.wartet) { const { e, a: von } = X.wartet; e.unterbrechung_ms = Math.round(jetzt() - von); e.ziel = X.mess + FENSTER; X.wartet = null; } }
    await warte(0); zeit(jetzt() - a);
  }
  clearInterval(uhr); kette++; X.zu = true; neustartNach(X); X.ende = new Date().toISOString(); merke(MERK_ENDE, String(Date.now())); if (X.min.n) minuteEnde(true); X.groesse = vid.videoWidth + 'x' + vid.videoHeight; sichern(true); $('phase').textContent = 'Aufnahme wird gelöscht …';
  if (X.rec) { try { await X.rec.stop(); await loeschen(X.rec.id); X.verworfen = !(await gefunden()).some(f => f.kopf.id === X.rec.id); } catch (e) { X.verworfen = false; X.fehler.push('Löschen der Aufnahme: ' + (e.message || e)); } }
  spurenZu(mikro); kameraZu(); tonArt('playback'); actx?.close().catch(() => { }); sperre?.release().catch(() => { }); $('quer').hidden = true; sichern(true);
  // Alles freigeben, was sonst den nächsten Start überlebt: Rechenteil mit WASM-Speicher und Modellen, bereitgehaltene Modelle, Leinwände, Aufnahme
  beendeRechenteil(); leinwaendeFrei(); for (const u of Object.values(X.quellen || {})) URL.revokeObjectURL(u); X.rec = X.mikro = X.actx = X.coach = X.quellen = null; T = null; zeigen();
}
function zeigen() {
  const m = B.minuten, n = m.length, a = B.aufnahme; $('vor').hidden = true; $('lauf').hidden = true; $('ende').hidden = false;
  $('fazit').textContent = (n ? B.minuten_ab_8 + ' von ' + n + ' Minuten mit mindestens ' + ZIEL + ' B/s. Mittel ' + komma(B.mittel_bps) + ', kleinste Minute ' + komma(B.kleinste_minute_bps) + '.' : 'Zu kurz, keine Minute gemessen.') + (B.abgebrochen ? ' Abgebrochen.' : !B.fertig ? ' Seite wurde mitten im Test geschlossen.' : '')
    + (B.schalter?.aufnahme === false ? ' Ohne Aufnahme (Schalter).' : a ? a.verworfen ? ' Aufnahme gelöscht.' : ' Die Aufnahme wird beim Öffnen dieser Seite gelöscht.' : ' Ohne Aufnahme gemessen, Last zu klein.') + (B.fehler.length ? ' Hinweise: ' + B.fehler.join('; ') + '.' : '');
  $('tab').replaceChildren(zeile(['Min', 'B/s', 'Rechenzeit ms', 'Reserve %', ...Object.values(NAMEN).map(x => x + ' ms')], 'th'), ...m.map(x => zeile([x.minute + (x.sekunden < 0.9 * B.minute_s ? ' (' + Math.round(x.sekunden) + ' s)' : ''), x.bps_messphase ?? x.bilder_pro_s, x.rechenzeit_je_bild_ms, x.pause_prozent, ...Object.keys(NAMEN).map(k => x.ms[k])]))); 
  const N = B.neustarts_rechenteil || []; $('neu').textContent = N.length ? 'Neustarts des Rechenteils: ' + N.map(e => 'bei ' + Math.round(e.s / 60 * 10) / 10 + ' min ' + komma(e.bps_davor) + ' → ' + komma(e.bps_danach) + ' B/s, Unterbrechung ' + komma(rund(e.unterbrechung_ms / 1000)) + ' s').join('; ') + '.' : '';
  $('info').textContent = (B.seite ? (B.seite.neu_geladen ? 'Seite neu geladen' : 'Seite nicht neu geladen, Test Nr. ' + B.seite.test_nr_seit_laden) + ' · ' : '') + (B.schalter?.takt_5s ? '5 s messen, 5 s Pause · ' : '') + 'iPhone-Modell: ' + B.iphone_modell + ' · ' + B.kerne + (B.kerne > 1 ? ' Kerne' : ' Kern');
}
const text = () => JSON.stringify(B), name = () => 'tempotest_' + B.start_utc.slice(0, 16).replace(/[:T]/g, '-') + '.json';
const herunter = () => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new File([text()], name(), { type: 'application/json' })), download: name() }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$('start').onclick = () => starten(null); $('datei').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if ($('start').disabled) $('status').textContent = 'Bitte zuerst das Modell eintragen.'; else starten(f); };
let sicher = 0; $('stopp').onclick = () => { if (!T) return; if (jetzt() - sicher < 4000) { T.stopp = true; $('stopp').textContent = 'Abbrechen'; sicher = 0; return; } sicher = jetzt(); $('stopp').textContent = 'Wirklich abbrechen?'; setTimeout(() => $('stopp').textContent = 'Abbrechen', 4000); };
$('nochmal').onclick = () => { $('ende').hidden = true; $('vor').hidden = false; startFrei(); if (!bereit && !w) laden().catch(ladeFehler); };
$('kopie').onclick = async () => { try { await navigator.clipboard.writeText(text()); $('info').textContent = 'Kopiert.'; } catch { $('info').textContent = 'Kopieren nicht möglich, bitte herunterladen.'; } };
$('laden').onclick = herunter;
// Teilen: JSON-Datei, sonst als Textdatei (manche Geräte teilen kein JSON), sonst herunterladen
$('teilen').onclick = async () => { const f = [[name(), 'application/json'], [name() + '.txt', 'text/plain']].map(([n, type]) => new File([text()], n, { type })).find(x => navigator.canShare?.({ files: [x] })); try { if (f) await navigator.share({ files: [f] }); else herunter(); } catch (e) { if (e.name !== 'AbortError') herunter(); } };
// Bericht eines früheren oder abgestürzten Tests
try { const x = JSON.parse(lies(MERK) || 'null'); if (x?.art === 'tempotest') { $('alt').hidden = false; $('alt').onclick = () => { B ||= x; zeigen(); }; } } catch { }
const ladeFehler = e => { beendeRechenteil(); $('status').textContent = 'Fehler beim Laden: ' + e.message; };
aufraeumen(); laden().catch(ladeFehler);
