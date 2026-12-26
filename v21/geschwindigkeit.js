// Auftrag 2c Punkt 8: Geschwindigkeitstest. 5 min Beine an, 5 min Beine aus; Bilder je Sekunde, ms je Modell, Bericht je Minute.
// Gleiche Modelle, gleicher Worker und gleiche Ausschnitte wie die App. Volle Last ohne Rücksicht auf das Bild: Pferd jedes 3. Bild, Reiterin jedes Bild, Kopf 1x je s, Beine wie in BEINE eingestellt.
import { MODELLE, VERFOLGUNG, BEINE, SCHWENK, Schwenk, eingabe, liesRahmen, liesPunkte, maskeIns, spreizung, reiterinAusschnitt } from './core.js?v=2.1.1';
import { Lage, LAGE_TEXT } from './lage.js?v=2.1.1';
const $ = i => document.getElementById(i), Q = new URLSearchParams(location.search), vid = $('vid'), VERSION = 'v2.1.1-test', jetzt = () => performance.now();
const MIN = Math.max(1, Math.min(30, +Q.get('min') || 5)), MINUTE = Q.get('kurz') === '1' ? 6000 : 60000; // ?min=5 Minuten je Phase; ?kurz=1: Minute = 6 s (nur zum Prüfen der Seite)
const THREADS = Q.get('threads') === '0' || !self.crossOriginIsolated ? 1 : Math.min(4, navigator.hardwareConcurrency || 2);
const PHASEN = [{ name: 'Beine an', beine: true }, { name: 'Beine aus', beine: false }], NAMEN = { pferd: 'Pferd', reiterin: 'Reiterin', kopf: 'Kopf', beine: 'Beine' };
$('ablauf').textContent = MIN + ' min mit Beinmessung, danach ' + MIN + ' min ohne. Zusammen ' + 2 * MIN + ' min.'; $('quer').textContent = LAGE_TEXT;
let w = null, nr = 0; const offen = new Map(), frage = (m, tr) => new Promise((res, rej) => { offen.set(++nr, { res, rej }); w.postMessage({ ...m, id: nr }, tr || []); });
async function laden() {
  w = new Worker(new URL('./erkennung-worker.js?v=2.1.1&t=' + THREADS, import.meta.url), { type: 'module' });
  const alle = t => { for (const o of offen.values()) o.rej(new Error(t)); offen.clear(); }; w.onerror = e => alle(e.message || 'Worker-Fehler');
  w.onmessage = ({ data: m }) => { const o = offen.get(m.id); offen.delete(m.id); if (m.fehler) o?.rej(new Error(m.fehler)); else o?.res(m.out); };
  await frage({ lade: Object.fromEntries(Object.entries(MODELLE).map(([a, m]) => [a, new URL(m.datei, location.href).href])) });
  $('start').disabled = false; $('status').textContent = 'Bereit. ' + VERSION + ' · ' + THREADS + (THREADS > 1 ? ' Kerne' : ' Kern (langsam: Seite einmal neu laden)');
}
laden().catch(e => $('status').textContent = 'Fehler beim Laden: ' + e.message);

// Bild festhalten wie in app.js: jedes neue Videobild sofort in eine zweite Leinwand
const lw = () => document.createElement('canvas'); let fc = lw(), fcB = lw(), neu = false, lauf = 0;
const malen = c => { const W = vid.videoWidth, H = vid.videoHeight; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } c.getContext('2d', { willReadFrequently: true }).drawImage(vid, 0, 0, W, H); };
function rueckruf() { const l = lauf; if (!vid.requestVideoFrameCallback) return; const cb = () => { if (l !== lauf) return; malen(fcB); neu = true; vid.requestVideoFrameCallback(cb); }; vid.requestVideoFrameCallback(cb); }
async function holeBild() { const a = jetzt(); while (!neu && jetzt() - a < 500) await new Promise(r => setTimeout(r, 4)); if (neu) { neu = false; [fc, fcB] = [fcB, fc]; return true; } if (!vid.requestVideoFrameCallback) { malen(fc); return true; } return false; }
const PC = {}; function getPatch(b, w, h) {
  const c = PC[w + 'x' + h] ||= Object.assign(lw(), { width: w, height: h }).getContext('2d', { willReadFrequently: true }), bw = b[2] - b[0], bh = b[3] - b[1], sc = Math.min(w / bw, h / bh), ox = (w - bw * sc) / 2, oy = (h - bh * sc) / 2;
  c.fillStyle = 'rgb(114,114,114)'; c.fillRect(0, 0, w, h); c.drawImage(fc, b[0], b[1], bw, bh, ox, oy, bw * sc, bh * sc); const d = c.getImageData(0, 0, w, h).data, n = w * h, u = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { u[i] = d[j] / 255; u[n + i] = d[j + 1] / 255; u[2 * n + i] = d[j + 2] / 255; } return { data: u, toF: (x, y) => [b[0] + (x - ox) / sc, b[1] + (y - oy) / sc] };
}
let gc = null; function grau() { const W = SCHWENK.BREITE, H = Math.max(8, Math.round(W * fc.height / fc.width)); if (!gc || gc.canvas.height !== H) gc = Object.assign(lw(), { width: W, height: H }).getContext('2d', { willReadFrequently: true }); gc.drawImage(fc, 0, 0, W, H); const d = gc.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (77 * d[j] + 150 * d[j + 1] + 29 * d[j + 2]) >> 8; return { d: g, w: W, h: H }; }

let T = null, sperre = null; // laufender Test
const mw = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null, r1 = x => x == null ? null : +x.toFixed(1);
async function rechne(k, data, dims) { const a = jetzt(), o = await frage({ name: k === 'beine' ? BEINE.MODELL : k, data, dims }), d = jetzt() - a; if (T) { T.sek[k].push(d); T.min.ms[k].push(d); } return o; }
// Ersatz, wenn kein Pferd im Bild ist: gleiche Umriss-Rechnung mit festem Rahmen, damit die Last gleich bleibt
const umriss = (M, o) => maskeIns(M, o, liesRahmen(M, o).pferd[0] || { i: 0, box: [0.1 * M.S, 0.25 * M.S, 0.9 * M.S, 0.75 * M.S] });
async function bild(i, beine) {
  const W = fc.width, H = fc.height, h = 0.25 * Math.min(W, H), cx = W / 2, cy = H / 2, hb = [cx - 0.7 * h, cy - 0.5 * h, cx + 0.7 * h, cy + 0.5 * h], M = MODELLE; T.schwenk.step(grau(), hb);
  const crop = [hb[0] - 0.2 * h, hb[1] - 0.8 * h, hb[2] + 0.2 * h, hb[3] + 0.08 * h];
  if (i % VERFOLGUNG.SEG_JEDES === 0) liesRahmen(M.pferd, await rechne('pferd', eingabe(M.pferd, getPatch(crop, M.pferd.S, M.pferd.S).data), [1, 3, M.pferd.S, M.pferd.S]));
  liesPunkte(M.reiterin, await rechne('reiterin', getPatch(reiterinAusschnitt(M.reiterin, [cx - 0.2 * h, cy - 0.9 * h, cx + 0.2 * h, cy]), M.reiterin.W, M.reiterin.H).data, [1, 3, M.reiterin.H, M.reiterin.W]));
  if (jetzt() - T.kopf >= 1000 * M.kopf.ALLE_S) { T.kopf = jetzt(); umriss(M.kopf, await rechne('kopf', getPatch(crop, M.kopf.S, M.kopf.S).data, [1, 3, M.kopf.S, M.kopf.S])); }
  if (beine && i % BEINE.JEDES === 0) { const B = M[BEINE.MODELL], b = [cx - 1.1 * h, hb[3] - 1.15 * h, cx + 1.1 * h, hb[3] + 0.1 * h, h], P = getPatch(b.slice(0, 4), B.S, B.S), o = await rechne('beine', P.data, [1, 3, B.S, B.S]); spreizung(umriss(B, o), P, b, B.S); }
}
const leer = () => ({ pferd: [], reiterin: [], kopf: [], beine: [] }), neueMinute = () => ({ n: 0, t0: jetzt(), ms: leer(), verdeckt: false });
function minuteEnde() { const m = T.min, d = (jetzt() - m.t0) / 1000; T.min = neueMinute(); if (m.n && d > 0.5 * MINUTE / 1000) T.minuten.push({ minute: T.minuten.length + 1, phase: PHASEN[T.phase].name, bilder_pro_s: r1(m.n / d), ms: Object.fromEntries(Object.entries(m.ms).map(([k, a]) => [k, a.length ? Math.round(mw(a)) : null])), ...(m.verdeckt ? { seite_verdeckt: true } : {}) }); }
function anzeige() {
  const p = T.phase, e = jetzt() - T.p0, m = Math.min(MIN, Math.floor(e / MINUTE) + 1); $('phase').textContent = PHASEN[p].name; $('minute').textContent = 'Minute ' + (p * MIN + m) + ' von ' + 2 * MIN;
  const d = (jetzt() - T.sekT) / 1000; T.sekT = jetzt(); $('bps').replaceChildren((T.sekN / d).toFixed(1).replace('.', ','), Object.assign(document.createElement('small'), { textContent: 'B/s' })); T.sekN = 0;
  $('ms').replaceChildren(...Object.keys(NAMEN).map(k => { const a = T.sek[k], tr = document.createElement('tr'); if (a.length) T.letzt[k] = Math.round(mw(a)); for (const x of [NAMEN[k], k === 'beine' && !PHASEN[p].beine ? 'aus' : T.letzt[k] == null ? '–' : T.letzt[k] + ' ms']) tr.append(Object.assign(document.createElement('td'), { textContent: x })); return tr; })); T.sek = leer();
  if (document.hidden) T.min.verdeckt = true; if (T.kamera) { const l = T.lage.pruefe(vid); $('quer').hidden = !l.hinweis; if (l.neuStart) kamera().catch(x => T.fehler.push('Kamera neu: ' + (x.message || x))); }
}
async function kamera() { vid.srcObject?.getTracks().forEach(t => t.stop()); vid.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); await vid.play(); }
const wach = async () => { try { if (!sperre || sperre.released) sperre = await navigator.wakeLock?.request('screen'); } catch { } };
document.addEventListener('visibilitychange', () => { if (T && !document.hidden) wach(); });
async function starten(datei) {
  $('start').disabled = true; wach(); try { if (datei) { vid.srcObject = null; vid.src = URL.createObjectURL(datei); vid.loop = true; await vid.play(); } else await kamera(); } catch (e) { $('status').textContent = 'Kamera nicht verfügbar: ' + (e.message || e.name); $('start').disabled = false; return; }
  $('vor').hidden = true; $('ende').hidden = true; $('lauf').hidden = false;
  T = { start: new Date().toISOString(), kamera: !datei, phase: 0, p0: jetzt(), minuten: [], fehler: [], sek: leer(), sekN: 0, sekT: jetzt(), letzt: {}, kopf: -1e9, schwenk: new Schwenk(), lage: new Lage(), min: neueMinute(), stopp: false };
  lauf++; neu = false; rueckruf(); const uhr = setInterval(anzeige, 500 * 2); let i = 0, stehen = 0;
  while (!T.stopp) {
    if (!vid.videoWidth || !await holeBild()) { if (++stehen > 20) { T.fehler.push('kein Kamerabild'); break; } if (stehen === 6) { lauf++; rueckruf(); } await new Promise(r => setTimeout(r, 50)); continue; } stehen = 0;
    try { await bild(i++, PHASEN[T.phase].beine); } catch (e) { T.fehler.push(e.message); break; } T.sekN++; T.min.n++;
    if (jetzt() - T.min.t0 >= MINUTE) minuteEnde();
    if (jetzt() - T.p0 >= MIN * MINUTE) { minuteEnde(); if (T.phase + 1 >= PHASEN.length) break; T.phase++; T.p0 = jetzt(); T.min = neueMinute(); T.sek = leer(); }
    await new Promise(r => setTimeout(r, 0));
  }
  clearInterval(uhr); lauf++; T.groesse = vid.videoWidth + 'x' + vid.videoHeight; vid.srcObject?.getTracks().forEach(t => t.stop()); vid.srcObject = null; vid.removeAttribute('src'); vid.load(); sperre?.release().catch(() => { }); $('quer').hidden = true; fertig();
}
let B = null; function fertig() {
  const m = T.minuten, von = n => m.filter(x => x.phase === n), sch = n => r1(mw(von(n).map(x => x.bilder_pro_s))), an = von('Beine an');
  B = { art: 'geschwindigkeitstest', version: VERSION, start_utc: T.start, abgebrochen: T.stopp, quelle: T.kamera ? 'Kamera' : 'Datei', bild: T.groesse, kerne: THREADS, beine: { modell: MODELLE[BEINE.MODELL].datei.split('/').pop(), jedes_n_bild: BEINE.JEDES }, minute_s: MINUTE / 1000, mittel_beine_an: sch('Beine an'), mittel_beine_aus: sch('Beine aus'), kleinste_minute_beine_an: an.length ? Math.min(...an.map(x => x.bilder_pro_s)) : null, minuten: m, lage: T.lage.bericht(), fehler: T.fehler };
  T = null; const k = x => x == null ? '–' : String(x).replace('.', ','); $('lauf').hidden = true; $('ende').hidden = false;
  $('fazit').textContent = 'Beine an: ' + k(B.mittel_beine_an) + ' B/s (kleinste Minute ' + k(B.kleinste_minute_beine_an) + ', Ziel 8). Beine aus: ' + k(B.mittel_beine_aus) + ' B/s.' + (B.abgebrochen ? ' Abgebrochen.' : '') + (B.fehler.length ? ' Fehler: ' + B.fehler.join('; ') : '');
  const z = (a, t) => { const tr = document.createElement('tr'); for (const x of a) tr.append(Object.assign(document.createElement(t), { textContent: k(x) })); return tr; };
  $('tab').replaceChildren(z(['Minute', 'Phase', 'B/s', ...Object.values(NAMEN).map(n => n + ' ms')], 'th'), ...m.map(x => z([x.minute, x.phase, x.bilder_pro_s, ...Object.keys(NAMEN).map(n => x.ms[n])], 'td'))); $('info').textContent = '';
}
const text = () => JSON.stringify(B, null, 1), name = () => 'geschwindigkeit_' + B.start_utc.slice(0, 16).replace(/[:T]/g, '-') + '.json', alsDatei = () => new File([text()], name(), { type: 'application/json' });
$('start').onclick = () => starten(null); $('datei').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f && !$('start').disabled) starten(f); }; $('stopp').onclick = () => { if (T) T.stopp = true; };
$('nochmal').onclick = () => { $('ende').hidden = true; $('vor').hidden = false; $('start').disabled = false; };
$('kopie').onclick = async () => { try { await navigator.clipboard.writeText(text()); $('info').textContent = 'Kopiert.'; } catch { $('info').textContent = 'Kopieren nicht möglich, bitte herunterladen.'; } };
$('laden').onclick = () => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(alsDatei()), download: name() }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$('teilen').onclick = async () => { const f = alsDatei(); try { if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }); else $('laden').onclick(); } catch (e) { if (e.name !== 'AbortError') $('laden').onclick(); } };
