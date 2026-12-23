// KI-Reitcoach – Kernlogik (läuft im Browser und in Node zum Testen)
export const S = 320;               // Modell-Eingangsgröße
const HORSE = 17;

// ---------- Schwellen der Gangerkennung (später Teil des Pferdeprofils) ----------
export const GANG = {
  GALOPP_F_MIN: 1.45, GALOPP_F_MAX: 1.7, // Hz: asp_f UND hip_f müssen darin liegen
  GALOPP_ASP_SD: 0.10,                   // Mindest-Schwankung des Box-Seitenverhältnisses (gilt für ca. 4 Bilder/s)
  STABIL_S: 8,                           // so lange muss ein neuer Gang stabil sein
  STABIL_SPRUNG_S: 12,                   // Galopp aus Halt, Schritt oder unsicher und alle anderen Sprünge über einen Gang hinweg
  LUECKEN_MAX: 3,                        // so viele unklare Messungen nacheinander brechen die Stabilität nicht ab
  HALTEN_S: 20,                          // ohne passende Messung bleibt der bisherige Gang so lange, danach "unsicher" (null)
  MIN_PASSEND: 2,                        // so viele der 3 Rohwerte (asp_f, hip_f, head_f) müssen zum Gang passen
  BEREICH: { Schritt: [[0.9, 1.1], [1.35, 2.2]], Trab: [[1.1, 1.45], [2.2, 3.0]], Galopp: [[1.45, 1.7]] }, // Hz
};

// ---------- v2.0.14: Gangregel „relativ zur Box“ (Messbericht 21.12.), Schwellen später Teil des Pferdeprofils ----------
export const GANG_REL = {
  AN: true,                  // false = alte Regel (Gipfel-Frequenzen, wie v2.0.13)
  FENSTER_S: 6,              // Fenster über die letzten 6 s; das Ergebnis gilt für die Fenstermitte (3 s Verzug)
  FS: 15,                    // Hz, gleichmäßige Neuabtastung (lineare Interpolation zwischen den Bildzeiten)
  MITTEL_S: 1.5,             // gleitendes Mittel, zweimal abgezogen (Hochpass)
  F_MIN: 0.7, F_MAX: 3.6, DF: 0.02, // Hz, Leistungsspektrum
  BAND: { pl: [1.1, 1.45], pg: [1.45, 1.8], pt: [2.2, 3.0] }, // halber Trabtakt / Galoppsprung / Trabtakt
  MIN_BPS: 9.5,              // darunter kein Gang („Bildrate zu niedrig“); 9,5 statt 10 wegen Messrauschen der Bildrate
  BPS_15: 12.5,              // ab hier Schwellen für 15 B/s, sonst für 10 B/s
  LUECKE_S: 2,               // Lücken bis 2 s werden überbrückt (interpoliert), längere teilen das Signal (nur der Teil danach zählt)
  MIN_SIGNALE: 2,            // so viele Signale brauchen ein gültiges Spektrum
  GLATT_K: 3, GLATT_M: 2,    // Glättung: neuer Gang, wenn er in GLATT_M der letzten GLATT_K Sekunden roh erkannt wurde (gewählt an 0–599 s)
  HALTEN_S: 20,              // ohne Rohwert bleibt der Gang so lange, danach unsicher
  SCHWELLE: {
    10: { PL_TRAB: 0.4, PT_TRAB: 1.0, PG_MIN: 0.2, ASP_GALOPP: 0.09, ASP_RUHIG: 0.05 },
    15: { PL_TRAB: 0.4, PT_TRAB: 1.5, PG_MIN: 0.2, ASP_GALOPP: 0.10, ASP_RUHIG: 0.05 },
  },
  // v2.0.14 Punkt 9 (offline an beiden Aufnahmen, Schwellen nur auf den Lernhälften gewählt): Galopp braucht den Sprungrhythmus der Box-Höhe
  SPRUNG: {
    AN: true,                // false = ohne Sprungrhythmus (wie oben allein)
    LAG_S: [8, 11],          // Abtastschritte bei 15 Hz = 0,53–0,73 s = ein Galoppsprung
    GALOPP_MIN: -0.2,        // Autokorrelation der Box-Höhe über einen Sprung: darunter kein Galopp (dann Schritt)
    TRAB_ZU_GALOPP: 0.2,     // ab hier wird „Trab“ zu Galopp, wenn die Box-Form zugleich stark schwankt
    TRAB_ZU_GALOPP_ASP: 0.11,
  },
};
const REL_SIG = ['boxh', 'huefte', 'kopf', 'schulter', 'asp'];
const REL_F = (() => { const f = []; for (let i = 0; GANG_REL.F_MIN + i * GANG_REL.DF < GANG_REL.F_MAX - 1e-9; i++) f.push(GANG_REL.F_MIN + i * GANG_REL.DF); return f; })();
// Signale eines Bildes: Box-Höhe (log), Box-Form, Reiter-Punkte als Abstand zur Boxunterkante / Box-Höhe (unabhängig von Schwenk und Lage im Bild)
export function relWerte(hb, rider, boxFrisch = true) {
  const o = {}; if (!hb) return o;
  const H = hb[3] - hb[1], W = hb[2] - hb[0]; if (!(H > 0)) return o;
  if (boxFrisch) { o.boxh = Math.log(H); o.asp = W / H; }
  if (rider) for (const [nm, ks] of [['huefte', [11, 12]], ['kopf', [0]], ['schulter', [5, 6]]]) {
    let j = ks[0]; for (const k of ks) if (rider.kc[k] > rider.kc[j]) j = k;
    if (rider.kc[j] > 0.4) o[nm] = (hb[3] - rider.kp[j][1]) / H;
  }
  return o;
}
// Bandleistung eines Signals: gleichmäßig abtasten, zweimal 1,5-s-Mittel abziehen, Hann, Leistung je Frequenz (Summe 1)
function bandSpek(t, x) {
  const fs = GANG_REL.FS, n = Math.floor((t[t.length - 1] - t[0]) * fs); if (n < 20) return null;
  let u = new Float64Array(n); let j = 0;
  for (let i = 0; i < n; i++) { const tt = t[0] + i / fs; while (j < t.length - 2 && t[j + 1] <= tt) j++; const a = t[j], b = t[j + 1]; u[i] = tt <= a ? x[j] : tt >= b ? x[j + 1] : x[j] + (x[j + 1] - x[j]) * (tt - a) / (b - a); }
  const hw = Math.round(GANG_REL.MITTEL_S / 2 * fs);
  for (let r = 0; r < 2; r++) { const v = new Float64Array(n); for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - hw); k <= Math.min(n - 1, i + hw); k++) { s += u[k]; c++; } v[i] = u[i] - s / c; } u = v; }
  let akg = -1; // Sprungrhythmus: größte Autokorrelation über eine Galoppsprung-Dauer
  for (let L = GANG_REL.SPRUNG.LAG_S[0]; L <= GANG_REL.SPRUNG.LAG_S[1]; L++) { let s = 0, a = 0, b = 0; for (let i = 0; i + L < n; i++) { s += u[i] * u[i + L]; a += u[i] * u[i]; b += u[i + L] * u[i + L]; } akg = Math.max(akg, s / Math.sqrt(a * b + 1e-12)); }
  let m = 0; for (let i = 0; i < n; i++) m += u[i]; m /= n; let sd = 0; for (let i = 0; i < n; i++) sd += (u[i] - m) ** 2; sd = Math.sqrt(sd / n);
  for (let i = 0; i < n; i++) u[i] *= n > 1 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) : 1;
  const p = new Float64Array(REL_F.length); let sum = 0;
  for (let q = 0; q < REL_F.length; q++) { let re = 0, im = 0; const w = 2 * Math.PI * REL_F[q] / fs; for (let i = 0; i < n; i++) { re += u[i] * Math.cos(w * i); im -= u[i] * Math.sin(w * i); } p[q] = re * re + im * im; sum += p[q]; }
  for (let q = 0; q < p.length; q++) p[q] /= sum + 1e-12;
  return { p, sd, akg };
}
// Gang aus dem Fenster: Bilder [{t, boxh, asp, huefte, kopf, schulter}] (alle ausgewerteten Bilder, auch ohne Treffer)
export function gangRelativ(bilder, tEnde) {
  const G = GANG_REL, von = tEnde - G.FENSTER_S, f = bilder.filter(b => b.t > von && b.t <= tEnde);
  const bps = f.length / G.FENSTER_S, w = { rel: true, bps: +bps.toFixed(1) };
  if (bps < G.MIN_BPS) return { gang: null, w, grund: 'Bildrate zu niedrig' };
  const Ps = [];
  for (const k of REL_SIG) {
    let s = f.filter(b => b[k] !== undefined && b[k] !== null && isFinite(b[k]));
    for (let i = s.length - 1; i > 0; i--) if (s[i].t - s[i - 1].t > G.LUECKE_S) { s = s.slice(i); break; } // längere Lücke: nur der Teil danach
    if (s.length < 8) continue; const span = s[s.length - 1].t - s[0].t;
    if (span < G.FENSTER_S * 0.6 || s.length / span < 2.5) continue;
    const r = bandSpek(s.map(b => b.t), s.map(b => b[k])); if (r) { Ps.push(r.p); w['sd_' + k] = r.sd; if (k === 'boxh') w.sprung = r.akg; }
  }
  if (Ps.length < G.MIN_SIGNALE) return { gang: null, w, grund: 'zu wenig Signal' };
  const P = REL_F.map((_, q) => Ps.reduce((s, p) => s + p[q], 0) / Ps.length);
  let iM = 0; for (let q = 1; q < P.length; q++) if (P[q] > P[iM]) iM = q; w.f = +REL_F[iM].toFixed(2);
  // wie im Messskript: Bandanteil bezogen auf Gleichverteilung über 2,9 Hz
  for (const [nm, [a, b]] of Object.entries(G.BAND)) { let s = 0; for (let q = 0; q < P.length; q++) if (REL_F[q] >= a && REL_F[q] <= b) s += P[q]; w[nm] = s / ((b - a) / 2.9); }
  const th = G.SCHWELLE[bps >= G.BPS_15 ? 15 : 10], asp = w.sd_asp ?? NaN; w.schwelle = bps >= G.BPS_15 ? 15 : 10;
  let gang = null; const SP = G.SPRUNG;
  if (w.pl >= th.PL_TRAB && w.pl >= w.pg) gang = 'Trab';
  else if (w.pt >= th.PT_TRAB && w.pt >= w.pg) gang = 'Trab';
  else if (w.pg >= th.PG_MIN) gang = asp >= th.ASP_GALOPP && (!SP.AN || (w.sprung ?? -1) >= SP.GALOPP_MIN) ? 'Galopp' : 'Schritt';
  else if (asp < th.ASP_RUHIG) gang = 'Schritt';
  if (SP.AN && gang === 'Trab' && (w.sprung ?? -1) >= SP.TRAB_ZU_GALOPP && asp >= SP.TRAB_ZU_GALOPP_ASP) gang = 'Galopp';
  return { gang, w, grund: gang ? null : 'unklar' };
}

// Glättung für die neue Regel (die alte GangGlaettung mit 8–12 s Bestätigung kostet hier 15 Punkte, siehe Bericht v2.0.14)
export class MehrheitGlaettung {
  constructor() { this.gang = null; this.h = []; this.letzt = -99; }
  step(t, roh) {
    this.h.push(roh || null); if (this.h.length > GANG_REL.GLATT_K) this.h.shift();
    if (roh) this.letzt = t;
    const n = {}; for (const x of this.h) if (x) n[x] = (n[x] || 0) + 1;
    for (const [g, k] of Object.entries(n)) if (k >= GANG_REL.GLATT_M && g !== this.gang) this.gang = g;
    if (this.gang && t - this.letzt > GANG_REL.HALTEN_S) this.gang = null;
    return this.gang;
  }
}

// v2.0.14: Verfolgung und Bildrate
export const VERFOLGUNG = {
  SEG_JEDES: 3,        // Pferdebox nur jedes n-te Bild neu (dazwischen gehalten), Pose jedes Bild. Messung im Bericht v2.0.14 (2 = genauer, langsamer)
  MISS_SUCHE: 2,       // 1. Fehlbild: Ausschnitt größer; ab so vielen Fehlbildern hintereinander: ganzes Bild absuchen (v2.0.13: 4)
  RAND_X: 0.15, RAND_OBEN: 0.8, RAND_UNTEN: 0.08, // Ausschnitt um die Pferdebox (Anteil Boxbreite/-höhe)
  RAND_VERLOREN: 0.6,  // nach einem Fehlbild je Seite so viel größer (Schwenk)
};

// ---------- Hilfen ----------
const sigmoid = x => 1 / (1 + Math.exp(-x));
const median = a => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const std = a => { if (a.length < 2) return null; const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
const deg = r => r * 180 / Math.PI;

// ---------- Ausgaben der Modelle lesen ----------
// seg: out0 [1,116,N], out1 [1,32,80,80]; patch-Koordinaten (0..S)
export function decodeHorse(out0, out1, N = 2100, minConf = 0.3) {
  let best = -1, bs = minConf;
  for (let i = 0; i < N; i++) { const s = out0[(4 + HORSE) * N + i]; if (s > bs) { bs = s; best = i; } }
  if (best < 0) return null;
  const cx = out0[best], cy = out0[N + best], w = out0[2 * N + best], h = out0[3 * N + best];
  const box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
  const coef = new Float32Array(32); for (let k = 0; k < 32; k++) coef[k] = out0[(84 + k) * N + best];
  // Maske 80x80 -> bilinear auf SxS, nur innerhalb der Box
  const P = 80, low = new Float32Array(P * P);
  for (let k = 0; k < 32; k++) { const c = coef[k], off = k * P * P; for (let j = 0; j < P * P; j++) low[j] += c * out1[off + j]; }
  const mask = new Uint8Array(S * S), r = P / S;
  const x0 = Math.max(0, Math.floor(box[0])), x1 = Math.min(S - 1, Math.ceil(box[2])), y0 = Math.max(0, Math.floor(box[1])), y1 = Math.min(S - 1, Math.ceil(box[3]));
  for (let y = y0; y <= y1; y++) {
    const fy = Math.min(P - 1.001, Math.max(0, (y + 0.5) * r - 0.5)), iy = fy | 0, dy = fy - iy;
    for (let x = x0; x <= x1; x++) {
      const fx = Math.min(P - 1.001, Math.max(0, (x + 0.5) * r - 0.5)), ix = fx | 0, dx = fx - ix;
      const v = low[iy * P + ix] * (1 - dx) * (1 - dy) + low[iy * P + ix + 1] * dx * (1 - dy) + low[(iy + 1) * P + ix] * (1 - dx) * dy + low[(iy + 1) * P + ix + 1] * dx * dy;
      if (v > 0) mask[y * S + x] = 1;   // sigmoid(v)>0.5  <=> v>0
    }
  }
  return { box, conf: bs, mask };
}
// pose: out0 [1,56,N]
export function decodePersons(out0, N = 2100, minConf = 0.35) {
  const c = [];
  for (let i = 0; i < N; i++) { const s = out0[4 * N + i]; if (s > minConf) c.push([s, i]); }
  c.sort((a, b) => b[0] - a[0]);
  const res = [];
  for (const [s, i] of c) {
    const cx = out0[i], cy = out0[N + i], w = out0[2 * N + i], h = out0[3 * N + i];
    const box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    if (res.some(p => iou(p.box, box) > 0.5)) continue;
    const kp = [], kc = [];
    for (let k = 0; k < 17; k++) { kp.push([out0[(5 + 3 * k) * N + i], out0[(6 + 3 * k) * N + i]]); kc.push(out0[(7 + 3 * k) * N + i]); }
    res.push({ box, conf: s, kp, kc }); if (res.length >= 5) break;
  }
  return res;
}
function iou(a, b) { const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])); const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy; return u > 0 ? ix * iy / u : 0; }

export function pickRider(persons, hb) {
  let best = null, ba = 0;
  for (const p of persons) {
    const b = p.box, cx = (b[0] + b[2]) / 2;
    if (hb[0] < cx && cx < hb[2] && b[3] < hb[3] && b[1] < hb[1] + 0.25 * (hb[3] - hb[1])) { const a = (b[2] - b[0]) * (b[3] - b[1]); if (a > ba) { ba = a; best = p; } }
  }
  return best;
}
export function facingLeft(p) {
  const d = []; for (const [a, b] of [[13, 11], [14, 12]]) if (p.kc[a] > 0.4 && p.kc[b] > 0.4) d.push(p.kp[a][0] - p.kp[b][0]);
  return d.length ? (d.reduce((s, v) => s + v, 0) / d.length) < 0 : null;
}

// ---------- Kopfhaltung des Pferdes aus dem Umriss ----------
export function headGeom(mask, fl) {
  const get = fl ? (x, y) => mask[y * S + x] : (x, y) => mask[y * S + (S - 1 - x)];
  let x0 = S, x1 = -1, y0 = S, y1 = -1, n = 0;
  const xf = new Int32Array(S).fill(1e6);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (get(x, y)) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (xf[y] === 1e6) xf[y] = x; }
  if (n < 1500) return null;
  const W = x1 - x0, H = y1 - y0; if (H <= 0 || W / H < 1.15) return null;
  let ear = -1; const xe = x0 + Math.floor(0.3 * W);
  for (let y = 0; y < S && ear < 0; y++) for (let x = x0; x < xe; x++) if (get(x, y)) { ear = y; break; }
  if (ear < 0) return null;
  let run = 1e6, nose = null;
  for (let y = ear; y < y1; y++) { if (xf[y] >= 1e6) continue; if (xf[y] - run > 0.07 * W && y - ear > 0.12 * H) { nose = y - 1; break; } run = Math.min(run, xf[y]); }
  if (nose === null) return null;
  const L = nose - ear; if (L < 0.15 * H || L > 0.75 * H) return null;
  const ya = Math.floor(ear + 0.30 * L), yb = Math.floor(ear + 0.85 * L);
  let sy = 0, sx = 0, syy = 0, sxy = 0, m = 0;
  for (let y = ya; y < yb; y++) { if (xf[y] >= 1e6) continue; sy += y; sx += xf[y]; syy += y * y; sxy += y * xf[y]; m++; }
  if (m < 4) return null;
  const k = (m * sxy - sy * sx) / (m * syy - sy * sy);
  const ang = -deg(Math.atan(k));
  let pa = [xf[ya], ya], pb = [xf[yb - 1], yb - 1];
  if (!fl) { pa = [S - 1 - pa[0], pa[1]]; pb = [S - 1 - pb[0], pb[1]]; }
  return { ang, pa, pb, hy: (y1 - ear) / H, ny: (y1 - nose) / H };
}

// ---------- Sitz der Reiterin ----------
export function riderMetrics(p, fl) {
  const k = p.kp, c = p.kc, s = fl ? -1 : 1;
  const side = (c[5] + c[11] + c[13]) >= (c[6] + c[12] + c[14]) ? 0 : 1;
  const [SH, EL, WR, HP, AN, EAR] = [5, 7, 9, 11, 15, 3].map(i => i + side);
  const o = {};
  if (c[SH] > .5 && c[HP] > .5) {
    const T = Math.hypot(k[SH][0] - k[HP][0], k[SH][1] - k[HP][1]);
    o.lean = deg(Math.atan2(s * (k[SH][0] - k[HP][0]), k[HP][1] - k[SH][1]));
    if (c[WR] > .4) o.hand = (k[HP][1] - k[WR][1]) / T;
    if (c[AN] > .4) o.heel = s * (k[AN][0] - k[HP][0]) / T;
    if (c[0] > .5 && c[EAR] > .5) o.gaze = deg(Math.atan2(k[0][1] - k[EAR][1], Math.max(1e-3, s * (k[0][0] - k[EAR][0]))));
    if (Math.min(c[SH], c[EL], c[WR]) > .5) {
      const a = [k[SH][0] - k[EL][0], k[SH][1] - k[EL][1]], b = [k[WR][0] - k[EL][0], k[WR][1] - k[EL][1]];
      o.elbow = deg(Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / Math.hypot(...a) / Math.hypot(...b)))));
    }
  }
  return o;
}

// ---------- Gangart aus dem Bewegungsrhythmus ----------
function spectrum(t, x, fs = 15) {
  const t0 = t[0], n = Math.floor((t[t.length - 1] - t0) * fs); if (n < 20) return null;
  const u = new Float64Array(n); let j = 0;
  for (let i = 0; i < n; i++) { const tt = t0 + i / fs; while (j < t.length - 2 && t[j + 1] < tt) j++; const a = t[j], b = t[j + 1]; u[i] = b > a ? x[j] + (x[j + 1] - x[j]) * (tt - a) / (b - a) : x[j]; }
  // Hochpass: gleitenden Mittelwert (1,2 s) abziehen -> Kamerazoom/Schwenk raus
  const hw = Math.round(0.6 * fs), v = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - hw); k <= Math.min(n - 1, i + hw); k++) { s += u[k]; c++; } v[i] = u[i] - s / c; }
  let sd = 0; for (let i = 0; i < n; i++) { sd += v[i] * v[i]; u[i] = v[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1))); }
  sd = Math.sqrt(sd / n);
  let bf = 0, bp = -1;
  for (let f = 0.9; f < 3.6; f += 0.02) { let re = 0, im = 0; for (let i = 0; i < n; i++) { const w = 2 * Math.PI * f * i / fs; re += u[i] * Math.cos(w); im -= u[i] * Math.sin(w); } const p = re * re + im * im; if (p > bp) { bp = p; bf = f; } }
  return { f: bf, sd };
}
function solve3(A, b) { const M = A.map((r, i) => [...r, b[i]]); for (let i = 0; i < 3; i++) { let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;[M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < 3; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c < 4; c++) M[r][c] -= f * M[i][c]; } } return M.map((r, i) => r[3] / r[i]); }
export function classifyGait(w) {
  // kalibriert an eigenen Videos (Zirkel + lange Seite), Okt/Nov 2026
  const { head_f: hf = 0, asp_f: af, hip_f: pf, hip_sd: hs, asp_sd: asd } = w;
  const near = (x, y, d) => Math.abs(x - y) < d;
  if (asd < 0.02 && hs < 0.012) return 'Halt';
  if (af >= 2.2 && af <= 3.0 && (near(hf, af / 2, 0.25) || near(pf, af / 2, 0.25) || near(pf, af, 0.3))) return 'Trab';
  if (pf >= 1.1 && pf <= 1.45 && hf >= 1.1 && hf <= 1.45) return 'Trab';           // Leichttraben: Reiter 1x pro Tritt
  const f = [af, pf, hf].filter(x => x >= 1.35 && x <= 2.2);
  const inG = x => x >= GANG.GALOPP_F_MIN && x <= GANG.GALOPP_F_MAX;
  if (f.length >= 2) return inG(af) && inG(pf) && asd > GANG.GALOPP_ASP_SD ? 'Galopp' : 'Schritt';
  return null;
}
// passen genug Rohwerte zum Gang? (Halt hat keinen Rhythmus, dort entscheidet nur die Bewegungsgröße)
export function gangPasst(g, w) {
  if (g === 'Halt' || w.rel) return true; // neue Regel: Bänder sind schon geprüft
  return [w.asp_f, w.hip_f, w.head_f].filter(x => x !== undefined && GANG.BEREICH[g].some(([a, b]) => x >= a && x <= b)).length >= GANG.MIN_PASSEND;
}
// Glättung: aus den Rohgängen den bestätigten Gang machen (null = unsicher)
export class GangGlaettung {
  constructor() { this.gang = null; this.kand = null; this.seit = 0; this.luecken = 0; this.letzt = -99; }
  step(t, roh, w) {
    const g = roh && w && gangPasst(roh, w) ? roh : null;
    if (g && g === this.gang) { this.kand = null; this.letzt = t; }
    else if (g) {
      if (g !== this.kand) { this.kand = g; this.seit = t; }
      this.luecken = 0;
      const sprung = this.gang ? Math.abs(RANK[g] - RANK[this.gang]) > 1 : g === 'Galopp';
      if (t - this.seit >= (sprung ? GANG.STABIL_SPRUNG_S : GANG.STABIL_S)) { this.gang = g; this.kand = null; this.letzt = t; }
    } else if (++this.luecken > GANG.LUECKEN_MAX) this.kand = null;
    if (this.gang && t - this.letzt > GANG.HALTEN_S) this.gang = null;
    return this.gang;
  }
}

// ---------- Ansagen ----------
export const RULES = [
  ['ang', v => v < -16, ['Hand vor, Nase raus.', 'Gib nach, lass sie vorne raus.', 'Zügel etwas länger, Hals lang machen.', 'Hals lang, lass sie sich dehnen.'], 'kopf'],
  ['gaze', v => v > 20, ['Blick hoch!', 'Schau nach vorne, zwischen den Ohren durch.', 'Schau voraus, plan deine Linie.', 'Vorausschauen, nicht aufs Pferd gucken.'], 'blick'],
  ['lean', v => v > 6, ['Oberkörper aufrichten.', 'Mach dich groß, Schulterblätter zurück.', 'Ruhig sitzen bleiben, nicht vorbeugen.'], 'oberkoerper'],
  ['lean', v => v < -8, ['Nicht nach hinten lehnen, senkrecht sitzen.'], 'oberkoerper'],
  ['hand', v => v > 0.16, ['Hände tiefer.', 'Hände ruhig über dem Widerrist tragen.', 'Hand, Ellbogen, Maul: eine Linie.'], 'hand'],
  ['wjit', v => v > 0.11, ['Hände ruhig halten.', 'Hände stehen lassen, nicht mitwackeln.', 'Hand ruhig, das Bein macht die Arbeit.'], 'handruhe'],
  ['flick', v => v > 0.5, ['Zügel gleichmäßig dran lassen, nicht zupfen.'], 'zuegel'],
  ['elbow', v => v > 146, ['Ellbogen anwinkeln, locker an den Körper.', 'Arme nicht strecken, Ellbogen weich.', 'Ellbogen an die Hüfte, ganz locker.'], 'ellbogen'],
  ['heel', v => v > 0.36, ['Absatz unter die Hüfte, Bein zurück.', 'Bein lang, Absatz tief.', 'Bein ruhig dran lassen.'], 'bein'],
];
export const PRAISE = ['Gut so!', 'Prima, so bleiben.', 'Sehr schön, Nase vorne.', 'Genau so, weiter.', 'Klasse, weiter so.', 'Schön, bleib so ruhig.'];
const GAIT_SAY = {
  Schritt: ['Schritt. Zügel lang, locker lassen.', 'Schritt. Lob sie, Zügel hingeben.'],
  Trab: ['Trab. Schön gleichmäßig.', 'Trab. Rhythmus finden, Hand ruhig.'],
  Galopp: ['Galopp. Ruhig mitsitzen.', 'Galopp. Rhythmus halten, vorausschauen.'],
  Halt: ['Halt. Lob sie.'],
};
const DOWN_SAY = ['Gut durchpariert. Hand nachgeben.', 'Schöner Übergang, weich bleiben.'];
const RANK = { Halt: 0, Schritt: 1, Trab: 2, Galopp: 3 };
const TEMPO = {
  Trab: { fast: ['Tempo ruhiger, Rhythmus halten.'], slow: ['Mehr vorwärts, treib sie fleißiger.', 'Mehr Schwung, Bein dran.'] },
  Galopp: { fast: ['Galopp ruhiger, gleichmäßiger Rhythmus.'], slow: ['Mehr Galopp, frischer nach vorne.'] },
};
const pick = a => a[Math.floor(Math.random() * a.length)];

export class Coach {
  constructor(opt = {}) { this.opt = Object.assign({ gapAny: 8, gapCat: 20, gapPraise: 16, maxPerMin: 5, gapCatSlow: 40 }, opt); this.reset(); }
  reset() { this.hist = []; this.sig = []; this.last = {}; this.lastAny = -99; this.lastPraise = -99; this.glatt = new GangGlaettung(); this.gaitRaw = null; this.prevGait = null; this.baseF = []; this.track = null; this.miss = 0; this.gait = null; this.gw = null; this.lastGaitCalc = -99; this.baseG = {}; this.walkSince = undefined; this.walkSaid = false; this.lastWalk = undefined; this._lastG = null; this._kopfBad = false; this._fc = {}; this.said = []; this.relBilder = []; this.gangGrund = null; this.mehrheit = new MehrheitGlaettung(); }

  // getPatch(box) -> {data:Float32Array(3*S*S), sc, ox, oy} ; box in Bildkoordinaten oder null = ganzes Bild
  // run(name, data) -> Promise<{out0,out1}>
  // v2.0.14: Pose jedes Bild im Ausschnitt, Pferdebox (seg) nur jedes VERFOLGUNG.SEG_JEDES-te Bild (dazwischen gehalten),
  // Suche höchstens ein Modelllauf je Bild, verloren -> Ausschnitt größer, dann sofort ganzes Bild.
  async step(t, frameW, frameH, getPatch, run) {
    const r = { t }, V = VERFOLGUNG; this.nb = (this.nb || 0) + 1;
    if (!this.track) {
      // Suche: zuerst ganzes Bild, dann überlappende Ausschnitte (kleines/fernes Pferd), je Bild nur ein Lauf
      const s = Math.min(frameW, frameH), L = Math.max(frameW, frameH), tiles = [null];
      for (let o = 0; o + s <= L + 1; o += s / 2) tiles.push(frameW >= frameH ? [o, 0, o + s, s] : [0, o, s, o + s]);
      const tb = tiles[(this._ti || 0) % tiles.length]; this._ti = ((this._ti || 0) + 1) % tiles.length; r.suche = true;
      const P0 = getPatch(tb); const o = await run('seg', P0.data); const h = decodeHorse(o.out0, o.out1);
      if (!h) { this.hist.push(r); return this.after(r); }
      const off = tb || [0, 0]; this.track = h.box.map((v, i) => off[i % 2] + (v - (i % 2 ? P0.oy : P0.ox)) / P0.sc); this.miss = 0; this._ti = 0; this.lastSeg = -99;
      this.hist.push(r); return this.after(r);
    }
    const tb = this.track, bw = tb[2] - tb[0], bh = tb[3] - tb[1], g = this.miss ? V.RAND_VERLOREN : 0;
    const crop = [Math.max(0, tb[0] - (V.RAND_X + g) * bw), Math.max(0, tb[1] - (V.RAND_OBEN + g) * bh), Math.min(frameW, tb[2] + (V.RAND_X + g) * bw), Math.min(frameH, tb[3] + (V.RAND_UNTEN + g) * bh)];
    const P = getPatch(crop), segJetzt = this.miss > 0 || this.nb - (this.lastSeg ?? -99) >= V.SEG_JEDES;
    const os = segJetzt ? await run('seg', P.data) : null, op = await run('pose', P.data);
    const toF = (x, y) => [crop[0] + (x - P.ox) / P.sc, crop[1] + (y - P.oy) / P.sc];
    let hb, h = null;
    if (segJetzt) {
      h = decodeHorse(os.out0, os.out1);
      if (!h) { if (++this.miss >= V.MISS_SUCHE) { this.track = null; this._ti = 0; } this.hist.push(r); return this.after(r); }
      hb = [...toF(h.box[0], h.box[1]), ...toF(h.box[2], h.box[3])]; this.track = hb; this.miss = 0; this.lastSeg = this.nb; r.hconf = h.conf; r.segFrisch = true;
    } else { hb = tb; r.segFrisch = false; }
    r.hb = hb;
    const persons = decodePersons(op.out0).map(p => ({ ...p, box: [...toF(p.box[0], p.box[1]), ...toF(p.box[2], p.box[3])], kp: p.kp.map(q => toF(q[0], q[1])) }));
    const rd = pickRider(persons, hb); r.rider = rd;
    if (rd) {
      const fl = facingLeft(rd);
      if (fl !== null) {
        Object.assign(r, riderMetrics(rd, fl));
        const gm = h ? headGeom(h.mask, fl) : null;
        if (gm) { r.ang = gm.ang; r.hy = gm.hy; r.ny = gm.ny; r.seg = [toF(...gm.pa), toF(...gm.pb)]; }
      }
      // Rhythmus-Signale der alten Regel (GANG_REL.AN = false)
      const c = rd.kc, k = rd.kp, H = hb[3] - hb[1], W = hb[2] - hb[0];
      if (c[11] > .4 || c[12] > .4) {
        const hip = c[11] >= c[12] ? k[11] : k[12];
        this.sig.push({ t, hip: (hb[3] - hip[1]) / H, head: c[0] > .4 ? (hb[3] - k[0][1]) / H : null, asp: W / H });
      }
    }
    this.hist.push(r);
    return this.after(r);
  }

  after(r) {
    const t = r.t, o = this.opt;
    this.hist = this.hist.filter(x => x.t > t - 3); this.sig = this.sig.filter(x => x.t > t - 4.5);
    const win = this.hist.filter(x => x.t > t - 3);
    const med = k => { const v = win.filter(x => x[k] !== undefined).map(x => x[k]); return v.length >= 3 ? median(v) : null; };
    const m = {}; for (const k of ['ang', 'gaze', 'lean', 'hand', 'heel', 'elbow', 'hy', 'ny']) m[k] = med(k);
    const hw = win.filter(x => x.hand !== undefined), hv = hw.map(x => x.hand); m.wsd = hv.length >= 5 ? std(hv) : null;
    // schnelles Zupfen: Hand minus gleitender Mittelwert (ca. 1 s) -> langsames Führen zählt nicht
    m.wjit = null;
    if (hw.length >= 6) { const d = hw.map((x, i) => { const nb = hw.filter(y => Math.abs(y.t - x.t) <= 0.6).map(y => y.hand); return x.hand - nb.reduce((s, v) => s + v, 0) / nb.length; }); m.wjit = std(d); }
    const av = win.filter(x => x.ang !== undefined).map(x => x.ang); m.angsd = av.length >= 6 ? std(av) : null;
    m.flick = m.wjit !== null && m.angsd !== null ? (m.wjit > 0.11 && m.angsd > 14 ? 1 : 0) : null;
    r.m = m;
    // v2.0.14: jedes ausgewertete Bild zählt (auch ohne Treffer), Fenster wird bei Verlust nicht zurückgesetzt
    this.relBilder.push({ t, ...relWerte(r.hb, r.rider) }); // auch mit gehaltener Box (Messung v2.0.14: besser als Box-Signale nur aus frischen Bildern)
    while (this.relBilder.length && this.relBilder[0].t <= t - GANG_REL.FENSTER_S - 1) this.relBilder.shift();
    // Gangart (jede Sekunde neu)
    if (GANG_REL.AN && t - this.lastGaitCalc >= 1) {
      this.lastGaitCalc = t; const e = gangRelativ(this.relBilder, t);
      this.gw = e.w; this.gaitRaw = e.gang; this.gangGrund = e.grund;
      this.gait = this.mehrheit.step(t, this.gaitRaw);
    } else if (!GANG_REL.AN && t - this.lastGaitCalc >= 1) {
      this.lastGaitCalc = t; this.gw = null; this.gaitRaw = null; const s = this.sig;
      if (s.length >= 10 && s[s.length - 1].t - s[0].t > 3.2 && s.length / (s[s.length - 1].t - s[0].t) >= 2.5) {
        const tt = s.map(x => x.t), w = {};
        const a = spectrum(tt, s.map(x => x.asp)), b = spectrum(tt, s.map(x => x.hip));
        const hs = s.filter(x => x.head !== null), c = hs.length > 12 ? spectrum(hs.map(x => x.t), hs.map(x => x.head)) : null;
        if (a && b) { w.asp_f = a.f; w.asp_sd = a.sd; w.hip_f = b.f; w.hip_sd = b.sd; if (c) w.head_f = c.f; this.gw = w; this.gaitRaw = classifyGait(w); }
      }
      this.gait = this.glatt.step(t, this.gaitRaw, this.gw);
    }
    r.gait = this.gait; r.gaitRaw = this.gaitRaw; r.gangGrund = this.gangGrund;
    // Ansage wählen
    let msg = null;
    if (this.t0 === undefined) this.t0 = t;
    const warm = t - this.t0 < 5;
    // Obergrenze je Minute: gilt für alle Ansagen außer Gangartwechsel
    this.said = (this.said || []).filter(x => x > t - 60);
    // Unterricht, Abschnitt "frei" (o.frei() = true): Korrekturen aller Bereiche und Lob wie im freien Reiten, keine Gang-/Tempo-Ansagen
    const L = !!o.lesson, F = L && !!o.frei?.();
    const capped = this.said.length >= (F ? (o.freiMaxPerMin ?? 5) : (o.maxPerMin ?? 5));
    const stable = this.gait; // schon geglättet: nur bestätigte Wechsel werden angesagt
    // Unterrichtsmodus (o.lesson): nur Korrekturen aus o.cats, nur wenn o.gate() es erlaubt; Gang wird weiter erkannt, aber nicht angesagt
    if (stable && stable === this.gaitRaw && stable !== this.prevGait && t - this.lastAny > 3 && t - (this.last.gait ?? -99) > 10) { this.last.gait = t; const first = this.prevGait === null; this.prevGait = stable; if (!first && !L) { const prev = this._lastG; msg = [prev && RANK[stable] < RANK[prev] && stable !== 'Halt' ? pick(DOWN_SAY) : pick(GAIT_SAY[stable]), 'info']; } this._lastG = stable; if (stable === 'Schritt' || stable === 'Halt') { this.walkSince = t; this.walkSaid = false; this.lastWalk = t; } }
    if (!msg && !L && this.gw && TEMPO[this.gait] && this.gaitRaw === this.gait && t - this.lastGaitCalc < 0.01) {
      const g = this.gait, f = this.gw.asp_f ?? this.gw.f; this.baseG = this.baseG || {}; const B = (this.baseG[g] = (this.baseG[g] || []).concat([f]).slice(-40)); const bf = median(B);
      if (B.length > 15 && !capped && t - (this.last.tempo ?? -99) > o.gapCat && t - this.lastAny > o.gapAny) {
        if (f > bf * 1.08) { msg = [pick(TEMPO[g].fast), 'c']; this.last.tempo = t; }
        else if (f < bf * 0.92) { msg = [pick(TEMPO[g].slow), 'c']; this.last.tempo = t; }
      }
    }
    // Jungpferd: Pausen im Schritt nutzen, nach langer Arbeit an Pause erinnern
    if (this.lastWalk === undefined) this.lastWalk = t;
    if (!msg && !L && !capped && this.gait === 'Schritt' && this.walkSince !== undefined && !this.walkSaid && t - this.walkSince > 25 && t - this.lastAny > o.gapAny) { msg = ['Pause gut nutzen, Zügel ganz hingeben.', 'info']; this.walkSaid = true; }
    if (!msg && !L && !capped && (this.gait === 'Trab' || this.gait === 'Galopp') && t - this.lastWalk > 300 && t - (this.last.pause ?? -99) > 120 && t - this.lastAny > o.gapAny) { msg = ['Denk an eine Schrittpause für sie.', 'info']; this.last.pause = t; }
    let faults = RULES.filter(([k, test]) => m[k] !== null && m[k] !== undefined && test(m[k]));
    // Kopf: Hysterese (Korrektur unter -16 Grad, Entwarnung erst über -13 Grad)
    if (m.ang !== null && m.ang !== undefined) { if (m.ang < -16) this._kopfBad = true; else if (m.ang > -13) this._kopfBad = false; }
    faults = faults.filter(([k]) => k !== 'ang' || this._kopfBad);
    if (this._kopfBad && m.ang !== null && m.ang >= -16 && m.ang <= -13) { const r0 = RULES[0]; if (!faults.includes(r0)) faults.unshift(r0); }
    // Sitz-Themen nur, wenn sie anhalten (mind. 3 Prüfungen = ca. 3 s) -> kein Dauerfeuer
    this._fc = this._fc || {}; const seenCat = new Set(faults.map(f => f[3]));
    for (const cat of ['bein', 'oberkoerper']) this._fc[cat] = seenCat.has(cat) ? (this._fc[cat] || 0) + 1 : 0;
    faults = faults.filter(f => !['bein', 'oberkoerper'].includes(f[3]) || this._fc[f[3]] >= 12);
    if (L && !F && o.cats) faults = faults.filter(f => o.cats.includes(f[3]));
    if (!msg && (!L || (F && (!o.gate || o.gate('lob')))) && !capped && t - this.lastAny > o.gapAny && t - this.lastPraise > o.gapPraise && m.ang !== null && m.ang > -9 && m.ang < 12 && faults.length <= 1 && !faults.some(f => ['kopf', 'zuegel', 'handruhe'].includes(f[3]))) { msg = [pick(PRAISE), 'p']; this.lastPraise = t; }
    if (!msg && !capped && t - this.lastAny > o.gapAny && (!L || !o.gate || o.gate('korrektur'))) {
      const slow = c2 => ['bein', 'oberkoerper'].includes(c2) ? (o.gapCatSlow ?? o.gapCat * 2) : (c2 === 'blick' ? Math.min(o.gapCat, 12) : o.gapCat);
      const due = faults.filter(f => t - (this.last[f[3]] ?? -99) > slow(f[3])).sort((a, b) => (this.last[a[3]] ?? -99) - (this.last[b[3]] ?? -99));
      if (due.length) { const [, , ph, cat] = due[0]; msg = [pick(ph), 'c']; this.last[cat] = t; }
    }
    if (warm) msg = null;
    if (msg) { this.lastAny = t; this.said.push(t); }
    r.msg = msg;
    return r;
  }
}

// ---------- Bildprüfung: sind Pferd und Reiter im Bild? (Lektion und Freies Reiten, ohne DOM) ----------
export const BILD = {
  START_S: 3,       // so lange muss das Paar erkannt sein, bevor es losgeht
  WEG_S: 5,         // länger nicht erkannt -> "weg" (Lektion pausiert)
  WIEDER_S: 2,      // v2.0.13: so viele Sekunden hintereinander wieder erkannt -> weiter (gezählt ab Pausenbeginn)
  MIN_PAUSE_S: 2,   // kürzere Pausen zählen nicht
  ANSAGE_S: 15,     // Mindestabstand der Bild-Ansagen; dazu höchstens eine je Pause
  ANHALTEN_S: 300,  // so lange ohne Bild -> einmal "Lektion angehalten" (Bildschirm), Aufnahme pausiert
  WERT_S: 5,        // Lob nur mit Messwerten aus dieser Zeit
  ALT_S: 2,         // so lange gilt die letzte Auswertung, wenn kein neues Bild fertig wurde
  HALTEN_S: 2,      // v2.0.12: Pferd/Reiter/Paar gelten so lange nach dem letzten Treffer weiter (kein Flackern, "Kein Pferd im Bild" erst danach)
  ANTEIL: 0.5,      // Anteil der Bilder einer Sekunde, in denen Pferd bzw. Reiter erkannt sein muss
};
const WERTE = ['ang', 'gaze', 'lean', 'hand', 'elbow', 'heel'];
// Zeit t = Sekunden seit Beginn (läuft in Pausen weiter). frame() je ausgewertetem Bild, tick() regelmäßig.
// zustand: 'start' (noch nie erkannt), 'da', 'weg'. Im Anzeige-Modus gibt es nur Ampel und Statistik, keine Sperre.
export class Bildpruefung {
  constructor(t = 0, o = {}) {
    this.nurAnzeige = !!o.nurAnzeige; this.t0 = t; this.zustand = 'start'; this.ruhe = false;
    this.sek = Math.floor(t); this.n = this.nP = this.nR = this.nB = 0; this.tPaar = null;
    this.pferd = this.reiter = this.paar = this.steht = false; this.teils = false;
    this.ok = 0; this.letztPaar = t; this.letztBild = -99; this.letztWert = -99; this.letztAnsage = null; this.tP = this.tR = this.tB = null;
    this.sekunden = 0; this.sekPferd = 0; this.sekPaar = 0; this.echtPferd = this.echtPaar = false; this.startBei = null; this.luecken = []; this.offen = null;
    this.angesagt = false; this.ansagen = 0; this.still = 0; // Bild-Ansage in dieser Pause schon gesagt / Anzahl / unterdrückt (Abstand)
  }
  frame(t, r) {
    this.zu(t);
    const p = !!r.hb, b = p && !!r.rider; this.n++; this.letztBild = t; if (p) { this.nP++; this.tP = t; } if (b) { this.nR++; this.nB++; this.tPaar = this.tR = this.tB = t; }
    if (WERTE.some(k => r[k] !== undefined)) this.letztWert = t;
  }
  // abgelaufene Sekunden abschließen
  zu(t) {
    for (const s = Math.floor(t); this.sek < s; this.sek++) {
      // Halten: ein Treffer gilt bis HALTEN_S danach weiter. Gehaltene Sekunden zählen nicht für "wieder da" (ok), setzen es aber auch nicht zurück.
      const halt = x => x !== null && this.sek + 1 - x <= BILD.HALTEN_S;
      // Statistik (v2.0.13): Pferd und Paar gleich gezählt: Sekunde zählt ab der Hälfte ihrer Bilder, ohne Halten. Sekunde ohne fertiges Bild: Wert davor gilt bis ALT_S.
      if (this.steht) this.echtPferd = this.echtPaar = false;
      else if (this.n) { this.echtPferd = this.nP / this.n >= BILD.ANTEIL; this.echtPaar = this.nB / this.n >= BILD.ANTEIL; }
      else if (this.sek + 1 - this.letztBild > BILD.ALT_S) this.echtPferd = this.echtPaar = false;
      if (this.steht) { this.pferd = this.reiter = this.paar = this.teils = false; this.ok = 0; }
      else if (this.n) {
        const q = x => x / this.n >= BILD.ANTEIL, echt = q(this.nB);
        this.pferd = q(this.nP) || halt(this.tP); this.reiter = q(this.nR) || halt(this.tR); this.paar = echt || halt(this.tB); this.teils = !this.paar && this.nP > 0;
        if (echt) { this.ok++; this.letztPaar = this.tPaar; } else if (!this.paar || this.zustand === 'weg') this.ok = 0; // in der Pause: Sekunden hintereinander
      } else if (this.sek + 1 - this.letztBild > BILD.ALT_S) { this.pferd = halt(this.tP); this.reiter = halt(this.tR); this.paar = halt(this.tB); this.teils = false; if (!this.paar) this.ok = 0; }
      this.n = this.nP = this.nR = this.nB = 0;
      if (!this.ruhe) { this.sekunden++; if (this.echtPferd) this.sekPferd++; if (this.echtPaar) this.sekPaar++; }
    }
  }
  // steht: seit wie vielen Sekunden das Kamerabild eingefroren ist (0 = läuft). Liefert { neu: 'da'|'weg'|null, ansage: [Kürzel] }
  tick(t, steht = 0) {
    if (steht && !this.steht) this.letztPaar = Math.min(this.letztPaar, t - steht);
    this.steht = !!steht; if (steht) { this.pferd = this.reiter = this.paar = this.teils = false; this.ok = 0; }
    this.zu(t);
    const e = { neu: null, ansage: [] }; if (this.nurAnzeige || this.ruhe) return e;
    const frei = () => !this.angesagt && (this.letztAnsage === null || t - this.letztAnsage >= BILD.ANSAGE_S), sag = (...k) => { this.letztAnsage = t; this.angesagt = true; this.ansagen++; e.ansage = k; };
    if (this.zustand === 'da') {
      const wiederDa = !steht && this.n && this.nB / this.n >= BILD.ANTEIL; // laufende Sekunde zählt schon mit, sonst pausiert eine 4-s-Lücke
      if (t - this.letztPaar > BILD.WEG_S && !wiederDa) { this.zustand = e.neu = 'weg'; this.offen = { von: this.letztPaar, ab: t, bis: null }; this.luecken.push(this.offen);
        this.ok = 0; this.angesagt = false; } // v2.0.13: alter Stand von ok beendete die Pause sofort wieder (0-s-Pausen)
    } else if (this.zustand === 'start' ? this.ok >= BILD.START_S : this.ok >= BILD.WIEDER_S && t - this.offen.ab >= BILD.MIN_PAUSE_S) {
      if (this.zustand === 'start') this.startBei = t; if (this.offen) { this.offen.bis = t; this.offen = null; if (!this.angesagt) this.still++; } this.angesagt = false;
      this.zustand = e.neu = 'da';
    }
    // Ansage: höchstens eine je Pause. War die letzte vor weniger als ANSAGE_S, kommt sie später, falls das Paar dann noch fehlt.
    if (this.zustand === 'weg' && !this.ok && frei()) { if (steht) sag('B01'); else sag('B01', 'B02'); } // stehendes Bild: "Bitte zurück ins Bild" wäre falsch
    else if (this.zustand === 'start' && !this.ok && t - this.t0 >= BILD.WEG_S && frei()) sag('B01');
    return e;
  }
  // Pause von Hand: keine Ansagen und keine Wechsel; danach beginnt die 5-s-Frist neu
  handPause(an, t) {
    this.zu(t); this.ruhe = an; if (this.offen) { this.offen.bis = t; this.offen = null; }
    if (!an) { this.zustand = 'da'; this.letztPaar = t; this.angesagt = false; }
  }
  darf(art, t) {
    if (this.nurAnzeige) return true;
    if (this.zustand !== 'da' || !this.paar) return false;
    return art !== 'lob' || t - this.letztWert <= BILD.WERT_S;
  }
  ampel() { return this.paar ? 'gruen' : this.pferd || this.reiter || this.teils ? 'gelb' : 'rot'; }
  text() { return 'Pferd ' + (this.pferd ? '✓' : '✗') + ' Reiter ' + (this.reiter ? '✓' : '✗'); }
  prozent(was = 'Paar') { return this.sekunden ? Math.round(100 * this['sek' + was] / this.sekunden) : null; }
}

// ---------- Unterrichtsmodus: Zeitplan einer Lektion (ohne DOM, auch für den Node-Test) ----------
// Zeit t = Plan-Zeit in Sekunden (Pausen nicht mitgezählt). Ansagen beginnen um "lead" Sekunden früher,
// weil die Stimme erst ca. 0,3 s nach Dateistart einsetzt. dur(code) = Länge der Tondatei in Sekunden.
export class Lektion {
  constructor(plan, dur = () => 2.5, o = {}) {
    const R = plan.regeln || {};
    this.plan = plan; this.dur = dur;
    this.lead = o.lead ?? 0.3; this.gap = o.gap ?? 3; this.firstAfter = o.firstAfter ?? 8;
    this.lock = R.sperre_nach_phasenansage_s ?? 6; this.maxMin = R.max_pro_min ?? 8; this.freiMax = R.frei_max_pro_min ?? 5; this.corrMax = R.korrekturen_pro_min_max ?? 3;
    this.fixed = [...plan.feste_ansagen].sort((a, b) => a.t_s - b.t_s); this.fi = 0;
    this.segs = [...plan.segmente].sort((a, b) => a.start_s - b.start_s);
    this.end = plan.dauer_s ?? this.segs[this.segs.length - 1].ende_s;
    this.log = []; this.pausen = []; this.busyUntil = -99; this.lastFixedEnd = -99;
    this.seg = null; this.next = Infinity; this.slot = 0; this.ptr = {};
    this.darf = o.darf || null; this.gesperrt = { hilfe: 0, lob: 0 }; this._gz = null; // darf(art) -> false: Hilfe wartet auf das Paar, Lob fällt aus
  }
  segAt(t) { return this.segs.find(s => t >= s.start_s && t < s.ende_s) || null; }
  // Abschnitt vom Typ "frei": keine Hilfen aus dem Plan, nur Kamera-Korrekturen und Lob, eigene Obergrenze
  frei(t) { return this.segAt(t)?.typ === 'frei'; }
  teil(t) { const s = this.segAt(t); return s ? (s.typ === 'frei' ? 'frei' : 'training') : null; }
  nextFixed() { return this.fixed[this.fi] || null; }
  text(code) { return this.plan.sprechtexte?.[code] || code; }
  // Obergrenze: kein 60-s-Fenster mit mehr als maxMin Ansagen (gespielte + geplante feste + neue)
  capOk(t) {
    const pts = this.log.filter(e => e.kind !== 'pause' && e.t > t - 60).map(e => e.t);
    pts.push(t); for (let i = this.fi; i < this.fixed.length && this.fixed[i].t_s - this.lead < t + 60; i++) pts.push(this.fixed[i].t_s - this.lead);
    pts.sort((a, b) => a - b); const max = this.frei(t) ? this.freiMax : this.maxMin;
    for (let i = 0; i < pts.length; i++) { let n = 0; for (let j = i; j < pts.length && pts[j] < pts[i] + 60; j++) n++; if (n > max) return false; }
    return true;
  }
  // darf jetzt eine Ansage der Länge d kommen (Hilfe, Lob, Korrektur)?
  canPlay(t, d, kind) {
    if (t < this.busyUntil + this.gap) return false;                                   // Abstand zur vorigen
    const nf = this.nextFixed(); if (nf && nf.t_s - this.lead - (t + d) < this.gap) return false; // Abstand zur nächsten festen
    if (t + d > this.end) return false;
    if (kind === 'korrektur' || (kind === 'lob' && this.frei(t))) {
      if (t < this.lastFixedEnd + this.lock) return false;
      if (!this.frei(t) && this.log.filter(e => e.kind === 'korrektur' && e.t > t - 60).length >= this.corrMax) return false;
    }
    return this.capOk(t);
  }
  add(t, code, kind, d, text) { const e = { t, s: t + this.lead, code, kind, dur: d, text: text || this.text(code) }; this.log.push(e); if (kind !== 'pause') this.busyUntil = Math.max(this.busyUntil, t + d); return e; }
  // jede Ansage, die jetzt starten soll (höchstens eine)
  tick(t) {
    const nf = this.nextFixed();
    if (nf && t >= nf.t_s - this.lead) { this.fi++; const d = this.dur(nf.id); this.lastFixedEnd = t + d; return this.add(t, nf.id, 'fest', d); }
    const s = this.segAt(t + this.lead);
    if (s !== this.seg) { this.seg = s; this.slot = 0; this.next = s && s.hilfen_pro_min > 0 && s.pool_hilfen.length ? s.start_s + this.firstAfter - this.lead : Infinity; }
    if (!s || t < this.next) return null;
    const lob = s.pool_lob.length && this.slot % 3 === 2, pool = lob ? s.pool_lob : s.pool_hilfen, key = pool.join();
    const code = pool[(this.ptr[key] || 0) % pool.length], d = this.dur(code);
    if (!this.canPlay(t, d, lob ? 'lob' : 'hilfe') || t + d > s.ende_s) return null;      // warten, bis es passt
    if (this.darf && !this.darf(lob ? 'lob' : 'hilfe')) {
      const z = s.id + '/' + this.slot; if (this._gz !== z) { this._gz = z; this.gesperrt[lob ? 'lob' : 'hilfe']++; } // jede Ansage nur einmal zählen
      if (lob) this.slot++; return null;
    }
    this.ptr[key] = (this.ptr[key] || 0) + 1; this.slot++;
    this.next = Math.max(this.next + 60 / s.hilfen_pro_min, t + d + this.gap);
    return this.add(t, code, lob ? 'lob' : 'hilfe', d);
  }
  // Korrektur aus der Kamera anbieten: true = darf gespielt werden (wird dann eingetragen)
  // kind 'lob' nur im Abschnitt "frei" (Lob aus der Kamera)
  offer(t, text, d, code = null, kind = 'korrektur') { if (kind === 'lob' && !this.frei(t)) return false; if (!this.canPlay(t, d, kind)) return false; this.add(t, code, kind, d, text).quelle = 'kamera'; return true; }
  canCorrect(t, d = 2.5, kind = 'korrektur') { return (kind !== 'lob' || this.frei(t)) && this.canPlay(t, d, kind); }
  pauseStart(t, wall, art = 'hand') { this.pausen.push({ t: +t.toFixed(1), von: wall, bis: null, art }); }
  pauseEnd(t, wall) { const p = this.pausen[this.pausen.length - 1]; if (p && !p.bis) p.bis = wall; this.busyUntil = Math.max(this.busyUntil, t); }
  done(t) { return t >= this.end; }
  info(t) {
    const s = this.segAt(t), nf = this.nextFixed();
    return { seg: s, phase: s?.phase || '–', gang: s?.gang || '–', hand: s?.hand || '', rest: s ? s.ende_s - t : 0, next: nf ? { code: nf.id, text: this.text(nf.id), in: nf.t_s - t } : null, total: this.end - t };
  }
}
