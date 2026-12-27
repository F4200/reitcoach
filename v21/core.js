// KI-Reitcoach – Kernlogik (läuft im Browser und in Node zum Testen)
export const S = 320;               // Größe der Umriss-Maske für die Kopfhaltung (headGeom)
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

// ---------- v2.1.2: Gang aus Tempo, Beinen und Reiterin. Grenzen festgeschrieben am 27.12.2026 (Auftrag 2d), NICHT nachstellen ----------
export const GANG2 = {
  AN: true,                  // false = alte Regel (GANG_REL, v2.0.14)
  SCHRITT_UNTER: 1.4,        // Pferdehöhen je s: darunter Schritt/Halt ...
  TRAB_AB: 0.9,              // ... außer ab hier mit klarem Trabtakt der Beine
  FENSTER_S: 5, MIN_DA: 0.7, KLAR: 0.4, // letzte 5 s, 70 % davon mit Messung, klar = 40 % der Bewegung im Bereich +-0,3 Hz um die Spitze
  BEIN: [[2.0, 3.2, 'Trab'], [1.4, 1.8, 'Galopp'], [1.1, 1.35, 'Trab']], // Hz, sonst keine Stimme
  REITERIN_GALOPP: [1.4, 1.8], // klar darin = Galopp, klar und sonst = Trab
  HALTEN_S: 5,               // ohne Tempo gilt der letzte Gang so lange, danach unsicher
  LUECKE_S: 1,               // K1: Lücken der Schwenkmessung bis 1 s zwischen den Nachbarwerten füllen
  RAHMEN_MAX_S: 0.7, MIN_TEMPO_S: 2, // Abstand zweier frischer Rahmen höchstens, Messzeit im Fenster mindestens
  MIN_BPS: 3, TAKT_MIN_BPS: 6, // darunter kein Schritt bzw. kein Takt (Beine und Reiterin): "schneller als Schritt" statt Trab/Galopp
};

// v2.0.14: Verfolgung und Bildrate
export const VERFOLGUNG = {
  SEG_JEDES: 3,        // Pferdebox nur jedes n-te Bild neu (dazwischen gehalten), Pose jedes Bild. Messung im Bericht v2.0.14 (2 = genauer, langsamer)
  SEG_MAX_S: 0.55,     // v2.1.2: bei wenigen Bildern je s spätestens nach dieser Zeit neu (sonst kein Tempo)
  MISS_SUCHE: 2,       // 1. Fehlbild: Ausschnitt größer; ab so vielen Fehlbildern hintereinander: ganzes Bild absuchen (v2.0.13: 4)
  RAND_X: 0.15, RAND_OBEN: 0.8, RAND_UNTEN: 0.08, // Ausschnitt um die Pferdebox (Anteil Boxbreite/-höhe)
  RAND_VERLOREN: 0.6,  // nach einem Fehlbild je Seite so viel größer (Schwenk)
  // v2.1: zwischen zwei Rahmen-Bildern wird der Rahmen mitgeführt statt eingefroren
  MITFUEHREN: 'punkte', // 'punkte' = Verschiebung der Reiterin-Punkte (Rumpf), sonst Geschwindigkeit der letzten zwei Rahmen; 'aus' = einfrieren wie v2.0.14
  MITFUEHREN_MAX: 0.25, // höchstens so viel Rahmenbreite je Bild verschieben
};

// ---------- v2.1: Modelle, eine Einstellung je Aufgabe (austauschbar) ----------
// art: wie die Ausgabe gelesen wird (yolox | simcc | rtmins). Pfade relativ zu v21/.
export const MODELLE = {
  pferd: { datei: 'modelle/pferd_yolox_tiny_256.onnx', art: 'yolox', S: 256, MIN: 0.3 },
  reiterin: { datei: 'modelle/reiterin_rtmpose_t_aic.onnx', art: 'simcc', W: 192, H: 256, KC_FAKTOR: 2 }, // Sicherheit x2 = Skala der App (Schwelle 0,4), geprüft im Modellvergleich
  kopf: { datei: 'modelle/kopf_rtmdet_ins_tiny_320.onnx', art: 'rtmins', S: 320, MIN: 0.3, ALLE_S: 1 }, // Umriss für die Kopfhaltung, 1x je Sekunde
  beine: { datei: 'modelle/beine_rtmdet_ins_tiny_256.onnx', art: 'rtmins', S: 256, MIN: 0.3 }, // Auftrag 2c: Umriss für den Beintakt, gleiche Gewichte wie kopf, kleinere Eingabe
};
// v2.1: Reiterin absichern
export const REITERIN = {
  NACHFUEHREN_S: 1.0,   // so lange gilt der Ausschnitt aus den Punkten des letzten guten Bildes
  RAND: [0.12, 0.12, 0.12, 0.1], // Ausschnitt um die sicheren Punkte (links, oben, rechts, unten; Anteil der Punktbreite/-höhe)
  REL: [0.35, -0.396, 0.623, 0.477], // Ausschnitt aus dem Pferderahmen, wenn es keine Punkte gibt (Median 21.12., Modellvergleich)
  HUEFTE_OBEN: -0.3, HUEFTE_UNTEN: 0.5, // Hüfte zwischen diesen Anteilen der Pferdehöhe ab Oberkante des Pferderahmens
  HUEFTE_X: 0.1,        // Hüfte innerhalb des Pferderahmens, Rand so viel Breite
  RUMPF_MIN: 0.12, RUMPF_MAX: 1.1, // Schulter über der Hüfte, Abstand in Pferdehöhen
  GANG_AUCH_UNSICHER: true, // Gang-Signale auch aus Punkten, denen nur Hüfte oder Schulter fehlt (falsch liegende Punkte nie)
};

// Beine des Pferdes (Umriss): Takt für die Gangregel GANG2
export const BEINE = {
  AN: true,             // Schalter "Beine an/aus"
  MODELL: 'beine',      // Eintrag in MODELLE für den Umriss
  JEDES: 1,             // Umriss in jedem n-ten Bild, mindestens 6 je s. Nicht erhöhen: bei 8 B/s und jedem 2. Bild fiel der Trab von 71 auf 21 % (nur 4 Beinbilder je s)
  TEMPO_AB: 0.9,        // Pferdehöhen je s: darunter (Schritt/Halt) nicht messen; ohne Tempo wird gemessen
  FENSTER_S: 5, MIN_DA: 0.7, // Takt aus den letzten 5 s, mindestens 70 % davon mit Messung
};

// ---------- v2.1.2: Stufen für jedes iPhone: allein die laufend gemessene Geschwindigkeit entscheidet, nie das Modell ----------
export const STUFEN = {
  MAX_BPS: 12,          // nie schneller, damit das Handy kühl bleibt
  voll: { name: 'voll', KOPF: 1, SEG_PLUS: 0, BEINE: true },
  sparsam: { name: 'sparsam', KOPF: 3, SEG_PLUS: 1, BEINE: true }, // Kopfhaltung nur alle 3 s, Pferderahmen jedes 4. Bild
  minimal: { name: 'minimal', KOPF: 3, SEG_PLUS: 1, BEINE: false }, // ohne Beine
  FOLGE: ['voll', 'sparsam', 'minimal'],
  FENSTER_S: 10, RUNTER: { voll: 8, sparsam: 6 }, // Mittel über 10 s mit Beinen darunter: eine Stufe tiefer
  RAUF: { sparsam: 9.5, minimal: 10 }, RAUF_NACH_S: 60, // darüber und so lange auf der Stufe: eine Stufe höher (nach Rückfall doppelt so lange warten)
};
export class Stufenwahl {
  constructor(name = 'voll') { this.name = name; this.seit = 0; this.R = []; this.warte = STUFEN.RAUF_NACH_S; this.log = []; this.hoch = false; }
  // 1x je s: Bilder je s dieser Sekunde, liefen die Beine mit? -> Stufe
  sekunde(t, bps, beine) {
    const S = STUFEN, n = this.name, mitBein = S[n].BEINE; if (bps > 0 && (!mitBein || beine)) this.R.push(bps); if (this.R.length > S.FENSTER_S) this.R.shift(); if (this.R.length < S.FENSTER_S) return S[n];
    const m = this.R.reduce((a, b) => a + b, 0) / this.R.length, i = S.FOLGE.indexOf(n), geh = (k, d) => { if (d > 0 && this.hoch && t - this.seit < 120) this.warte = Math.min(960, this.warte * 2); this.hoch = d < 0; this.name = S.FOLGE[k]; this.seit = t; this.R = []; this.log.push({ s: Math.round(t), von: n, nach: this.name, bps: +m.toFixed(1) }); };
    if (m < (S.RUNTER[n] ?? 0)) geh(i + 1, 1); else if (i > 0 && m >= S.RAUF[n] && t - this.seit >= this.warte) geh(i - 1, -1); return S[this.name];
  }
}

// ---------- Hilfen ----------
const sigmoid = x => 1 / (1 + Math.exp(-x));
const median = a => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const std = a => { if (a.length < 2) return null; const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
const deg = r => r * 180 / Math.PI;

// ---------- v2.1: Ausgaben der Modelle lesen (YOLOX, RTMPose SimCC, RTMDet-Ins). Kein YOLO mehr. ----------
// Eingang aller Ausschnitte: RGB 0..1, Kanäle hintereinander. YOLOX will BGR 0..255 (wird hier umgerechnet), RTMPose und RTMDet normieren selbst.
const GITTER = {};
const gitter = (n, st) => GITTER[n + '/' + st] ??= (() => { const a = []; for (const s of st) { const k = Math.ceil(n / s); for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) a.push([x, y, s]); } return a; })();
export function eingabe(m, d) {
  if (m.art !== 'yolox') return d;
  const n = d.length / 3, o = new Float32Array(d.length);
  for (let k = 0; k < 3; k++) { const q = (2 - k) * n, p = k * n; for (let i = 0; i < n; i++) o[p + i] = d[q + i] * 255; }
  return o;
}
const nms = (c, k = 5) => { c.sort((a, b) => b.conf - a.conf); const r = []; for (const x of c) { if (r.some(y => iou(x.box, y.box) > .5)) continue; r.push(x); if (r.length >= k) break; } return r; };
// Rahmen-Modell (yolox | rtmins) -> { pferd: [{box, conf, i}], mensch: [...] }, Koordinaten im Ausschnitt
export function liesRahmen(m, o, min = m.MIN ?? 0.3) {
  const H = [], P = [];
  if (m.art === 'yolox') {
    const a = o.output.data, g = gitter(m.S, [8, 16, 32]);
    for (let i = 0; i < g.length; i++) { const q = i * 85, ob = a[q + 4]; if (ob < min) continue;
      for (const [z, c] of [[H, HORSE], [P, 0]]) { const s = ob * a[q + 5 + c]; if (s > min) { const [gx, gy, st] = g[i], x = (a[q] + gx) * st, y = (a[q + 1] + gy) * st, w = Math.exp(a[q + 2]) * st, h = Math.exp(a[q + 3]) * st; z.push({ conf: s, i, box: [x - w / 2, y - h / 2, x + w / 2, y + h / 2] }); } } }
  } else if (m.art === 'rtmins') {
    const c = o.cls.data, b = o.box.data;
    for (let i = 0; i < c.length / 2; i++) for (const [z, k] of [[H, 0], [P, 1]]) if (c[2 * i + k] > min) z.push({ conf: c[2 * i + k], i, box: [b[4 * i], b[4 * i + 1], b[4 * i + 2], b[4 * i + 3]] });
  }
  return { pferd: nms(H), mensch: nms(P) };
}
// Umriss RTMDet-Ins: dynamische Faltung in 1/8 Auflösung, hochgerechnet auf S x S (für headGeom)
export function maskeIns(m, o, h) {
  const n = m.S / 8, K = o.kern.data.subarray(h.i * 169, h.i * 169 + 169), F = o.mask.data, [gx, gy, st] = gitter(m.S, [8, 16, 32])[h.i];
  const w1 = K.subarray(0, 80), w2 = K.subarray(80, 144), w3 = K.subarray(144, 152), b1 = K.subarray(152, 160), b2 = K.subarray(160, 168), b3 = K[168], low = new Float32Array(n * n), a = new Float32Array(10), c = new Float32Array(8);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const j = y * n + x; a[0] = (gx * st - x * 8) / (st * 8); a[1] = (gy * st - y * 8) / (st * 8); for (let k = 0; k < 8; k++) a[2 + k] = F[k * n * n + j];
    for (let u = 0; u < 8; u++) { let s = b1[u]; for (let k = 0; k < 10; k++) s += w1[u * 10 + k] * a[k]; c[u] = s > 0 ? s : 0; } let z = b3; for (let u = 0; u < 8; u++) { let s = b2[u]; for (let k = 0; k < 8; k++) s += w2[u * 8 + k] * c[k]; if (s > 0) z += w3[u] * s; } low[j] = z; }
  const r = n / S, f = m.S / S, mask = new Uint8Array(S * S), B = h.box.map(v => v / f);
  for (let y = Math.max(0, Math.floor(B[1])); y <= Math.min(S - 1, Math.ceil(B[3])); y++) { const fy = Math.min(n - 1.001, Math.max(0, (y + .5) * r - .5)), iy = fy | 0, dy = fy - iy;
    for (let x = Math.max(0, Math.floor(B[0])); x <= Math.min(S - 1, Math.ceil(B[2])); x++) { const fx = Math.min(n - 1.001, Math.max(0, (x + .5) * r - .5)), ix = fx | 0, dx = fx - ix;
      if (low[iy * n + ix] * (1 - dx) * (1 - dy) + low[iy * n + ix + 1] * dx * (1 - dy) + low[(iy + 1) * n + ix] * (1 - dx) * dy + low[(iy + 1) * n + ix + 1] * dx * dy > 0) mask[y * S + x] = 1; } }
  return mask;
}
// RTMPose SimCC: o.x [17, 2*W], o.y [17, 2*H] -> Punkte im Ausschnitt, Sicherheit auf App-Skala
export function liesPunkte(m, o) {
  const X = o.x.data, Y = o.y.data, nx = 2 * m.W, ny = 2 * m.H, kp = [], kc = [];
  for (let k = 0; k < 17; k++) { let ix = 0, iy = 0; for (let i = 1; i < nx; i++) if (X[k * nx + i] > X[k * nx + ix]) ix = i; for (let i = 1; i < ny; i++) if (Y[k * ny + i] > Y[k * ny + iy]) iy = i;
    kp.push([ix / 2, iy / 2]); kc.push(Math.min(X[k * nx + ix], Y[k * ny + iy]) * m.KC_FAKTOR); }
  return { kp, kc };
}
// Rahmen aus den sicheren Punkten
export function punkteRahmen(kp, kc, min = 0.4) { const g = kp.filter((_, i) => kc[i] > min); if (g.length < 4) return null; const x = g.map(p => p[0]), y = g.map(p => p[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; }
// Ausschnitt für RTMPose: Seitenverhältnis W:H, 25 % Rand (wie im Modellvergleich)
export function reiterinAusschnitt(m, b) { const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, asp = m.W / m.H; let w = b[2] - b[0], h = b[3] - b[1]; if (w > h * asp) h = w / asp; else w = h * asp; w *= 1.25; h *= 1.25; return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]; }
export const ausPferd = h => { const w = h[2] - h[0], H = h[3] - h[1], R = REITERIN.REL; return [h[0] + R[0] * w, h[1] + R[1] * H, h[0] + R[2] * w, h[1] + R[3] * H]; };
// v2.1: Liegen die Punkte plausibel auf dem Pferd? Hüfte im oberen Teil des Pferderahmens, Schulter darüber.
export function reiterinPlausibel(p, hb) {
  if (!p || !hb) return { ok: false, grund: 'keine Punkte' };
  const R = REITERIN, H = hb[3] - hb[1], W = hb[2] - hb[0], k = p.kp, c = p.kc;
  const hi = c[11] >= c[12] ? 11 : 12, si = c[5] >= c[6] ? 5 : 6;
  if (c[hi] <= 0.4) return { ok: false, grund: 'Hüfte unsicher' };
  if (c[si] <= 0.4) return { ok: false, grund: 'Schulter unsicher' };
  const hy = (k[hi][1] - hb[1]) / H;
  if (hy < R.HUEFTE_OBEN || hy > R.HUEFTE_UNTEN) return { ok: false, grund: 'Hüfte nicht im oberen Teil' };
  if (k[hi][0] < hb[0] - R.HUEFTE_X * W || k[hi][0] > hb[2] + R.HUEFTE_X * W) return { ok: false, grund: 'Hüfte neben dem Pferd' };
  const rumpf = (k[hi][1] - k[si][1]) / H;
  if (rumpf < R.RUMPF_MIN || rumpf > R.RUMPF_MAX) return { ok: false, grund: 'Schulter nicht über der Hüfte' };
  return { ok: true, grund: null };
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

// ---------- v2.1: Schwenk, Tempo und Hand ----------
export const SCHWENK = {
  BREITE: 160,         // kleines Graubild für den Hintergrund (Höhe nach Seitenverhältnis)
  KACHEL: 16, N: 12,   // so viele Kacheln mit der meisten Struktur, außerhalb von Pferd und Reiterin
  R_X: 18, R_Y: 6,     // Suchbereich je Bild in Punkten des Graubilds (18 von 160 = 11 % Bildbreite)
  MIN_KACHELN: 4, EINIG_PX: 1.5, MIN_EINIG: 0.5, // gilt nur, wenn mindestens die Hälfte der Kacheln dasselbe sagt
};
export const TEMPO_MESS = {
  FENSTER_S: 3, MIN_S: 1.2, MAX_DT: 0.5, // Tempo aus frischen Pferderahmen der letzten 3 s (mindestens 1,2 s Messzeit, Abstand höchstens 0,5 s)
  F: 0.8125,           // Brennweite in Bildbreiten (geschätzt, wie Modellvergleich Schritt 5: 390 bei 480)
  TIEFE_GEWICHT: 0.5, TIEFE_MAX: 3, // auf die Kamera zu oder weg: Boxgröße halb mitzählen, begrenzt
  SCHRITT_MAX: 1.0,    // Pferdehöhen je Sekunde: darunter Schritt/Halt, darüber Trab/Galopp (Modellvergleich Schritt 5, 10 B/s)
};
export const HAND = {
  FENSTER_S: 3,        // ca. 3 s glätten
  SCHWENK_MIN: 0.04,   // Kamera dreht mindestens so viele Bildbreiten je Sekunde
  QUER_MIN: 0.3,       // Pferd bewegt sich mindestens so viele Pferdehöhen je Sekunde quer
  BLICK_ANTEIL: 0.7,   // so viele Bilder mit gleicher Blickrichtung der Reiterin
  BESTAETIGEN_S: 2,    // neue Hand erst nach 2 gleichen Sekunden (beim Wechsel dazwischen "unsicher")
  HALTEN_S: 5,         // ohne Angabe bleibt die Hand so lange, danach unsicher
  DREH_PAARE: 30,      // so viele Bilder mit Schwenk und Drehsensor, bis der Drehsensor umgerechnet werden kann
};
// Ausgesparter Bereich (Pferd und Reiterin) im Graubild
export function sperrRahmen(b, W, H, g) { const w = b[2] - b[0], h = b[3] - b[1], fx = g.w / W, fy = g.h / H; return [(b[0] - 0.2 * w) * fx, (b[1] - 1.0 * h) * fy, (b[2] + 0.2 * w) * fx, (b[3] + 0.15 * h) * fy]; }
// Verschiebung des Hintergrunds zwischen zwei Bildern: Kacheln mit viel Struktur, grob (halbe Größe) und fein gesucht, Median
export class Schwenk {
  constructor() { this.vor = null; }
  step(g, sperr) {
    const vor = this.vor; this.vor = g; if (!vor || vor.w !== g.w || vor.h !== g.h) return null;
    const C = SCHWENK, K = C.KACHEL, W = g.w, H = g.h, A = vor.d, B = g.d, kand = [];
    for (let y = C.R_Y + 2; y + K + C.R_Y + 2 <= H; y += K / 2) for (let x = C.R_X + 2; x + K + C.R_X + 2 <= W; x += K / 2) {
      if (sperr && x + K > sperr[0] && x < sperr[2] && y + K > sperr[1] && y < sperr[3]) continue;
      let s = 0; for (let j = y; j < y + K; j++) for (let i = x; i < x + K; i++) { const p = j * W + i; s += Math.abs(A[p + 1] - A[p]) + Math.abs(A[p + W] - A[p]); }
      kand.push([s, x, y]);
    }
    kand.sort((a, b) => b[0] - a[0]); const wahl = [];
    for (const k of kand) { if (wahl.length >= C.N) break; if (k[0] < K * K * 2) break; if (wahl.some(w => Math.abs(w[1] - k[1]) < K && Math.abs(w[2] - k[2]) < K)) continue; wahl.push(k); }
    if (wahl.length < C.MIN_KACHELN) return null;
    const sad = (x, y, dx, dy, st) => { let s = 0; for (let j = 0; j < K; j += st) { const a = (y + j) * W + x, b = (y + j + dy) * W + x + dx; for (let i = 0; i < K; i += st) s += Math.abs(A[a + i] - B[b + i]); } return s; };
    const ds = [];
    for (const [, x, y] of wahl) {
      let best = [1e9, 0, 0];
      for (let dy = -C.R_Y; dy <= C.R_Y; dy += 2) for (let dx = -C.R_X; dx <= C.R_X; dx += 2) { const s = sad(x, y, dx, dy, 2); if (s < best[0]) best = [s, dx, dy]; }
      const [, bx, by] = best; best = [1e9, bx, by];
      for (let dy = Math.max(-C.R_Y, by - 1); dy <= Math.min(C.R_Y, by + 1); dy++) for (let dx = Math.max(-C.R_X, bx - 1); dx <= Math.min(C.R_X, bx + 1); dx++) { const s = sad(x, y, dx, dy, 1); if (s < best[0]) best = [s, dx, dy]; }
      ds.push([best[1], best[2]]);
    }
    const mx = median(ds.map(d => d[0])), my = median(ds.map(d => d[1])), einig = ds.filter(d => Math.abs(d[0] - mx) <= C.EINIG_PX && Math.abs(d[1] - my) <= C.EINIG_PX).length / ds.length;
    if (einig < C.MIN_EINIG) return null;
    return { dx: mx, dy: my, q: +einig.toFixed(2), n: ds.length }; // positiv = Hintergrund wandert nach rechts/unten
  }
}
// Tempo (Pferdehöhen je Sekunde, Schwenk herausgerechnet) und Hand aus Schwenk, Drehsensor und Laufrichtung
export class Bewegung {
  constructor() { this.E = []; this.K = []; this.B = []; this.vorFrisch = null; this.pan = 0; this.panOk = true; this.vorT = null; this.dreh = []; this.k = null; this.hand = null; this.kand = null; this.kandN = 0; this.handT = -99; this.roh = []; this.w = null; }
  bild(r, frameW) {
    const t = r.t, dt = this.vorT === null ? null : t - this.vorT; this.vorT = t;
    // Kameradrehung dieses Bildes in Bildpunkten: Hintergrund, sonst Drehsensor (sobald umgerechnet)
    let px = null, q = null;
    if (r.schwenk) { px = r.schwenk.dx; q = 'bild'; if (r.dreh != null && dt > 0 && Math.abs(r.dreh) > 5) { this.dreh.push([px / dt, r.dreh]); if (this.dreh.length > 600) this.dreh.shift(); if (this.dreh.length >= HAND.DREH_PAARE) { let a = 0, b = 0; for (const [x, y] of this.dreh) { a += x * y; b += y * y; } this.k = a / b; } } }
    else if (r.dreh != null && this.k !== null && dt > 0 && dt < 0.5) { px = this.k * r.dreh * dt; q = 'dreh'; }
    r.kamQuelle = q;
    if (px !== null && dt > 0 && dt < 0.5) this.K.push({ t, v: px / frameW / dt });
    if (px === null && dt !== null) this.panOk = false;
    if (px !== null) this.pan += px;
    if (r.segFrisch && r.hb) {
      const v = this.vorFrisch, h = r.hb;
      if (v && t - v.t <= TEMPO_MESS.MAX_DT && this.panOk) {
        const c = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], Hm = ((h[3] - h[1]) + (v.hb[3] - v.hb[1])) / 2;
        this.E.push({ t, dt: t - v.t, dx: (c(h)[0] - c(v.hb)[0] - this.pan) / Hm, z: Math.log((h[3] - h[1]) / (v.hb[3] - v.hb[1])) * TEMPO_MESS.F * frameW / Hm });
      }
      this.vorFrisch = { t, hb: h }; this.pan = 0; this.panOk = true;
    } else if (!r.hb) { this.vorFrisch = null; this.pan = 0; }
    if (r.blickLinks !== null && r.blickLinks !== undefined) this.B.push({ t, l: r.blickLinks });
    const alt = t - Math.max(TEMPO_MESS.FENSTER_S, HAND.FENSTER_S) - 1; for (const a of [this.E, this.K, this.B]) while (a.length && a[0].t <= alt) a.shift();
  }
  // einmal je Sekunde: Tempo und Hand für die letzten 3 s
  sekunde(t) {
    const TM = TEMPO_MESS, HD = HAND, w = { tempo: null, quer: null, tiefe: null, tempo_grund: null, kam: null, hand_kam: null, hand_blick: null, hand_quer: null };
    const e = this.E.filter(x => x.t > t - TM.FENSTER_S), T = e.reduce((s, x) => s + x.dt, 0);
    if (T < TM.MIN_S) w.tempo_grund = 'zu wenig Messung';
    else { const L = e.reduce((s, x) => s + x.dx, 0) / T, R = e.reduce((s, x) => s + x.z, 0) / T, Rb = Math.max(-TM.TIEFE_MAX, Math.min(TM.TIEFE_MAX, R)) * TM.TIEFE_GEWICHT;
      w.quer = +L.toFixed(3); w.tiefe = +R.toFixed(3); w.tempo = +Math.hypot(L, Rb).toFixed(3); if (Math.abs(Rb) > Math.abs(L)) w.tempo_grund = 'auf die Kamera zu oder weg'; }
    w.tempo_stufe = w.tempo === null ? null : w.tempo < TM.SCHRITT_MAX ? 'Schritt/Halt' : 'Trab/Galopp';
    // Hand: Kamera dreht rechtsherum (Hintergrund wandert nach links) = rechte Hand (+1), Laufrichtung: Blick der Reiterin, Bewegung quer
    const k = this.K.filter(x => x.t > t - HD.FENSTER_S); if (k.length >= 3) { const m = k.reduce((s, x) => s + x.v, 0) / k.length; w.kam = +m.toFixed(3); if (Math.abs(m) >= HD.SCHWENK_MIN) w.hand_kam = m < 0 ? 1 : -1; }
    const b = this.B.filter(x => x.t > t - HD.FENSTER_S); if (b.length >= 3) { const a = b.filter(x => x.l).length / b.length; if (a >= HD.BLICK_ANTEIL) w.hand_blick = -1; else if (1 - a >= HD.BLICK_ANTEIL) w.hand_blick = 1; }
    if (w.quer !== null && Math.abs(w.quer) >= HD.QUER_MIN) w.hand_quer = w.quer > 0 ? 1 : -1;
    const st = [w.hand_kam, w.hand_blick, w.hand_quer].filter(x => x !== null);
    let roh = null; if (st.length) roh = st.every(x => x === st[0]) ? st[0] : 0; // 0 = Widerspruch
    w.hand_roh = roh;
    if (roh === 0) { this.kand = null; this.kandN = 0; if (this.hand !== null) this.hand = null; w.hand_grund = 'Widerspruch'; }
    else if (roh !== null) {
      this.handT = t;
      if (roh === this.hand) { this.kand = null; this.kandN = 0; }
      else { if (roh === this.kand) this.kandN++; else { this.kand = roh; this.kandN = 1; } if (this.hand !== null) this.hand = null; if (this.kandN >= HD.BESTAETIGEN_S) { this.hand = roh; this.kand = null; this.kandN = 0; } }
    } else if (this.hand !== null && t - this.handT > HD.HALTEN_S) { this.hand = null; w.hand_grund = 'keine Angabe'; }
    w.hand = this.hand === 1 ? 'rechts' : this.hand === -1 ? 'links' : null; w.dreh_k = this.k === null ? null : +this.k.toFixed(2);
    this.w = w; return w;
  }
}

// ---------- Auftrag 2c: Beintakt aus der Spreizung der Beine ----------
// Ausschnitt nur aus der Vergangenheit, Umriss im untersten Drittel des Pferdes, Breite vom 5. bis 95. Prozent der Beinpunkte (in Pferdehöhen)
export class Beine {
  constructor() { this.F = []; this.S = []; this.py = 0; this.dy = 0; this.n = 0; this.w = null; }
  ausschnitt(t, r) { // jedes Bild aufrufen: führt Schwenk und Pferdehöhe mit -> [x0, y0, x1, y1, Pferdehöhe] oder null
    if (r.schwenk) this.dy = r.schwenk.dy; this.py += r.schwenk ? r.schwenk.dy : this.dy;
    if (r.segFrisch && r.hb) this.F.push({ t, h: r.hb[3] - r.hb[1], u: r.hb[3] - this.py });
    while (this.F.length && this.F[0].t <= t - 2) this.F.shift();
    if (!r.hb || this.F.length < 3) return null; const nah = this.F.filter(x => x.t > t - 0.7); if (!nah.length) return null;
    const H = median(this.F.map(x => x.h)), u = median(nah.map(x => x.u)) + this.py, cx = (r.hb[0] + r.hb[2]) / 2;
    return [cx - 1.1 * H, u - 1.15 * H, cx + 1.1 * H, u + 0.1 * H, H];
  }
  faellig(tempo) { if (!BEINE.AN || (tempo !== null && tempo !== undefined && tempo < BEINE.TEMPO_AB)) { this.n = 0; return false; } return this.n++ % BEINE.JEDES === 0; }
  async messen(t, b, getPatch, run) {
    const M = MODELLE[BEINE.MODELL], Q = getPatch(b.slice(0, 4), M.S, M.S), o = await run('beine', Q.data, [1, 3, M.S, M.S]), mi = M.S / 2, h = liesRahmen(M, o).pferd.find(x => x.box[0] < mi && x.box[2] > mi);
    const x = h ? spreizung(maskeIns(M, o, h), Q, b, M.S) : null; this.S.push({ t, x }); return x;
  }
  sekunde(t) { // Takt der letzten 5 s; unter 6 Beinbildern je s keine Stimme
    const B = BEINE; while (this.S.length && this.S[0].t <= t - B.FENSTER_S - 5.5) this.S.shift(); // 5 s mehr für die Übergänge
    const n = this.S.filter(x => x.t > t - B.FENSTER_S), k = n.length, bps = k > 1 ? Math.round(10 * (k - 1) / (n[k - 1].t - n[0].t)) / 10 : 0, w = { hz: null, klar: null, stimme: null, n: k, bps }; this.w = w;
    const e = beinTakt(n.filter(x => x.x !== null), t, B.FENSTER_S, B.MIN_DA); if (e) { w.hz = +e.hz.toFixed(2); w.klar = +e.klar.toFixed(2); if (bps >= GANG2.TAKT_MIN_BPS && e.klar >= GANG2.KLAR) w.stimme = GANG2.BEIN.find(([a, b]) => e.hz >= a - 1e-9 && e.hz <= b + 1e-9)?.[2] ?? null; } return w;
  }
}
// Umriss (S x S Punkte) im Ausschnitt -> Spreizung der Beine; Raster 0,025 Pferdehöhen, 88 breit, unterste 13 Reihen
export function spreizung(m, Q, b, MS) {
  const f = S / MS, [ax, ay] = Q.toF(0, 0), sx = Q.toF(1, 1)[0] - ax, H = b[4], c = 0.025 * H, y0 = b[3] - 0.1 * H - 13 * c, X = x => Math.round((x - ax) / sx * f), Y = y => Math.round((y - ay) / sx * f), sp = new Int32Array(88); let n = 0;
  for (let j = 0; j < 13; j++) { const u0 = Math.max(0, Y(y0 + j * c)), u1 = Math.min(S, Math.max(u0 + 1, Y(y0 + (j + 1) * c)));
    for (let i = 0; i < 88; i++) { const x0 = Math.max(0, X(b[0] + i * c)), x1 = Math.min(S, Math.max(x0 + 1, X(b[0] + (i + 1) * c))); let q = 0, z = 0; for (let y = u0; y < u1; y++) for (let x = x0; x < x1; x++) { q += m[y * S + x]; z++; } if (z && 2 * q >= z) { sp[i]++; n++; } } }
  if (!n) return null; let s = 0, a = -1, e = -1; for (let i = 0; i < 88; i++) { s += sp[i]; if (a < 0 && s >= 0.05 * n) a = i; if (e < 0 && s >= 0.95 * n) e = i; } return (e - a) * 0.025;
}
// Takt eines Signals [{t, x}] in den letzten F Sekunden: gleichmäßiges Raster, Trend 3. Grades ab, stärkste Spitze 0,7 bis 4,5 Hz, Klarheit = Anteil +-0,3 Hz
export function beinTakt(p, t, F, minDa) { const L = taktSpek(p, t, F, minDa); return L && taktSpitze(L); }
export function taktSpitze(L) { let s = 0, b = 0; L.forEach(([, q], i) => { s += q; if (q > L[b][1]) b = i; }); if (!(s > 0)) return null; const hz = L[b][0]; return { hz, klar: L.reduce((a, [f, q]) => a + (Math.abs(f - hz) <= 0.3 ? q : 0), 0) / s }; }
export function taktSpek(p, t, F, minDa, fs = null) { // -> [[Hz, Leistung]]
  if (p.length < 8) return null; fs ??= Math.min(15, 1 / median(p.slice(1).map((x, i) => x.t - p[i].t))); const N = Math.round(F * fs), u = [], x = []; let j = 0;
  for (let i = 0; i < N; i++) { const g = t - F + (i + 1) / fs; while (j < p.length - 2 && p[j + 1].t < g) j++; const a = p[j], b = p[j + 1]; let v = null; if (g >= a.t && g <= b.t && b.t - a.t <= 2.5 / fs) v = a.x + (b.x - a.x) * (g - a.t) / (b.t - a.t); else if (Math.abs(g - a.t) <= 0.5 / fs) v = a.x; else if (Math.abs(b.t - g) <= 0.5 / fs) v = b.x; if (v !== null) { u.push(i); x.push(v); } }
  if (u.length < minDa * N) return null;
  const y = new Float64Array(N); for (let i = 0, k = 0; i < N; i++) { while (k < u.length - 2 && u[k + 1] < i) k++; const a = u[k], b = u[k + 1]; y[i] = i <= a ? x[k] : i >= b ? x[k + 1] : x[k] + (x[k + 1] - x[k]) * (i - a) / (b - a); }
  // Trend 3. Grades (kleinste Quadrate) abziehen
  const T = i => 2 * i / (N - 1) - 1, A = Array.from({ length: 4 }, () => new Float64Array(5)); for (let i = 0; i < N; i++) { const q = T(i), P = [1, q, q * q, q * q * q]; for (let r = 0; r < 4; r++) { for (let c = 0; c < 4; c++) A[r][c] += P[r] * P[c]; A[r][4] += P[r] * y[i]; } }
  for (let i = 0; i < 4; i++) for (let r = 0; r < 4; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < 5; c++) A[r][c] -= f * A[i][c]; }
  const k = A.map((r, i) => r[4] / r[i]), z = y.map((v, i) => { const q = T(i); return (v - k[0] - q * (k[1] + q * (k[2] + q * k[3]))) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1))); });
  const f1 = Math.min(4.5, fs / 2), L = []; for (let f = 0.7; f <= f1 + 1e-9; f += 0.01) { let re = 0, im = 0; const w = 2 * Math.PI * f / fs; for (let i = 0; i < N; i++) { re += z[i] * Math.cos(w * i); im += z[i] * Math.sin(w * i); } L.push([f, re * re + im * im]); } return L.length ? L : null;
}

// ---------- v2.1.2: Gang nach GANG2 (nur Vergangenheit). bild() je Bild, sekunde() 1x je s ----------
export class Gang2 {
  constructor() { this.B = []; this.gang = null; this.gangT = null; this.w = null; }
  bild(r, frameW) {
    const p = r.rider || (/unsicher$/.test(r.reiterinGrund || '') ? r.riderRoh : null), y = p ? [[11, 12], [5, 6], [0, 1, 2, 3, 4]].map(ks => { let s = 0, c = 0; for (const k of ks) if (p.kc[k] > 0.3) { s += p.kp[k][1] * p.kc[k]; c += p.kc[k]; } return c ? s / c : null; }) : null;
    this.W = frameW; this.B.push({ t: r.t, s: r.schwenk ? [r.schwenk.dx, r.schwenk.dy] : null, hb: r.segFrisch && r.hb ? r.hb : null, y });
    while (this.B.length && this.B[0].t <= r.t - 13) this.B.shift(); // 5 s Fenster, Rest für Übergänge
  }
  // Kamerabewegung aufsummiert (Lücken bis 1 s gefüllt; am Ende der letzte Wert) und frische Rahmen im ruhenden Bild
  spur(t, von) {
    const G = GANG2, B = this.B.filter(b => b.t > von && b.t <= t + 1e-6), s = B.map(b => b.s); let l = -1;
    for (let i = 0; i <= B.length; i++) { if (i < B.length && !s[i]) continue; if (l >= 0 && i - l > 1) { const e = i < B.length ? i : l; if (B[Math.min(i, B.length - 1)].t - B[l].t <= G.LUECKE_S + 1e-6) for (let j = l + 1; j < i; j++) { const f = e === l ? 0 : (B[j].t - B[l].t) / (B[e].t - B[l].t); s[j] = [0, 1].map(k => s[l][k] * (1 - f) + s[e][k] * f); } } l = i; }
    let x = 0, y = 0; const R = []; B.forEach((b, i) => { if (i && s[i]) { x += s[i][0]; y += s[i][1]; } b.py = y; if (b.hb) R.push({ t: b.t, i, h: b.hb[3] - b.hb[1], cx: (b.hb[0] + b.hb[2]) / 2 - x, cy: (b.hb[1] + b.hb[3]) / 2 - y }); });
    const H = R.map((r, i) => { const a = []; for (let j = i; j >= 0 && R[j].t > r.t - 2; j--) a.push(R[j].h); return median(a); }); R.forEach((r, i) => r.H = H[i]); return { B, R };
  }
  // Tempo aus den frischen Rahmen zwischen a und e: Wurzel(quer² + tiefe²) in Pferdehöhen je s
  static tempo(R, a, e, W, minS) {
    let q = 0, z = 0, T = 0; for (let i = 1; i < R.length; i++) { const u = R[i - 1], v = R[i], d = v.t - u.t; if (u.t < a - 0.05 || v.t > e + 1e-6 || d > GANG2.RAHMEN_MAX_S) continue; q += (v.cx - u.cx) / u.H; z += Math.log(v.h / u.h) * TEMPO_MESS.F * W / u.H; T += d; }
    return T < minS ? null : { tempo: Math.hypot(q, z) / T, quer: Math.abs(q) / T, tiefe: z / T };
  }
  reiterin(B, R, t) { // Hüfte, Schulter, Kopf gegen die Mitte des Pferderahmens: mittleres Spektrum
    const G = GANG2, F = B.filter(b => b.t > t - G.FENSTER_S), bps = F.length > 1 ? Math.round(10 * (F.length - 1) / (F[F.length - 1].t - F[0].t)) / 10 : 0, o = { hz: null, klar: null, stimme: null, bps }; if (F.length < 8 || R.length < 2) return o;
    const fs = Math.min(15, bps), P = [[], [], []]; let j = 0;
    for (const b of F) { if (!b.y) continue; while (j < R.length - 2 && R[j + 1].t < b.t) j++; const u = R[j], v = R[j + 1]; if (b.t < u.t - 1e-6 || b.t > v.t + 1e-6 || v.t - u.t > G.RAHMEN_MAX_S) continue; const f = (b.t - u.t) / (v.t - u.t), my = u.cy * (1 - f) + v.cy * f + b.py; b.y.forEach((y, k) => { if (y !== null) P[k].push({ t: b.t, x: (y - my) / u.H }); }); }
    const L = P.map(p => taktSpek(p, t, G.FENSTER_S, G.MIN_DA, fs)).filter(Boolean); if (!L.length) return o;
    const S = L.map(l => l.reduce((s, x) => s + x[1], 0) || 1), e = taktSpitze(L[0].map(([f], i) => [f, L.reduce((s, l, k) => s + l[i][1] / S[k], 0) / L.length])); if (!e) return o;
    o.hz = +e.hz.toFixed(2); o.klar = +e.klar.toFixed(2); if (bps >= G.TAKT_MIN_BPS && e.klar >= G.KLAR) o.stimme = e.hz >= G.REITERIN_GALOPP[0] - 1e-9 && e.hz <= G.REITERIN_GALOPP[1] + 1e-9 ? 'Galopp' : 'Trab'; return o;
  }
  sekunde(t, bein) {
    const G = GANG2, { B, R } = this.spur(t, t - G.FENSTER_S - 2.5), T = Gang2.tempo(R, t - G.FENSTER_S, t, this.W, G.MIN_TEMPO_S), r = this.reiterin(B, R, t);
    const w = { tempo: T && +T.tempo.toFixed(3), quer: T && +T.quer.toFixed(3), tiefe: T && +T.tiefe.toFixed(3), rhz: r.hz, rklar: r.klar, bhz: bein?.hz ?? null, bklar: bein?.klar ?? null, bps: r.bps, warum: null, schneller: false }; this.w = w;
    let g = null; const bs = bein?.stimme ?? null, v = w.tempo;
    if (v === null || r.bps < G.MIN_BPS) { g = this.gang && this.gangT !== null && t - this.gangT <= G.HALTEN_S + 0.5 ? this.gang : null; w.warum = g ? 'gehalten' : r.bps < G.MIN_BPS ? 'Bildrate zu niedrig' : 'kein Tempo'; this.gang = g; return w; }
    if (v < G.SCHRITT_UNTER) { const tr = v >= G.TRAB_AB && bs === 'Trab' && bein.hz >= G.BEIN[0][0] - 1e-9; g = tr ? 'Trab' : 'Schritt'; w.warum = tr ? 'Beine, langsam' : 'Tempo'; }
    else if (bs) { g = bs; w.warum = 'Beine'; }
    else if (r.stimme) { g = r.stimme; w.warum = 'Reiterin'; }
    else if (r.bps >= G.TAKT_MIN_BPS) { g = this.gang === 'Trab' || this.gang === 'Galopp' ? this.gang : 'Trab'; w.warum = 'letzter Gang'; }
    else { w.schneller = true; w.warum = 'schneller als Schritt'; }
    this.gang = g; this.gangT = g ? t : null; return w;
  }
}

// ---------- v2.1.2: Übergänge, nur mitgeschrieben (keine Note, keine Ansage) ----------
export const UEBERGANG = { FENSTER_S: 1, STABIL_S: 1, TAKT_S: 2, TAKT_GRENZE: 2.0, FERTIG_S: 5.5, SCHRITT: 0.1 };
export class Uebergaenge {
  constructor() { this.tau = null; this.schnell = null; this.lauf = 0; this.laufT = 0; this.gang = null; this.offen = []; this.M = []; this.G = []; this.ansageT = null; this.V = []; }
  bild(r) { if (r.hy !== undefined || r.lean !== undefined) this.M.push({ t: r.t, hy: r.hy, lean: r.lean }); while (this.M.length && this.M[0].t < r.t - 14) this.M.shift(); }
  neu(art, t, w) { this.offen.push({ art, t, ansage: this.ansageT !== null && t >= this.ansageT ? +(t - this.ansageT).toFixed(1) : null, ...w }); }
  sekunde(t, gang2, beine) { // -> fertige Übergänge
    const U = UEBERGANG, { R } = gang2.spur(t, t - 13), W = gang2.W; this.G.push({ t, g: gang2.gang }); if (this.G.length > 14) this.G.shift();
    // zurückgelegter Weg, Tempo im 1-s-Fenster um tau
    const P = []; let x = 0, z = 0; R.forEach((v, i) => { const u = R[i - 1], ok = u && v.t - u.t <= GANG2.RAHMEN_MAX_S; if (ok) { x += (v.cx - u.cx) / u.H; z += Math.log(v.h / u.h) * TEMPO_MESS.F * W / u.H; } P.push({ t: v.t, x, z, ok }); });
    const ort = q => { let i = P.findIndex(p => p.t >= q); if (i < 0) return null; if (i === 0) return Math.abs(P[0].t - q) < 0.05 ? P[0] : null; if (!P[i].ok) return null; const a = P[i - 1], b = P[i], f = (q - a.t) / (b.t - a.t); return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }; };
    const v = q => { const a = ort(q - U.FENSTER_S / 2), b = ort(q + U.FENSTER_S / 2); return a && b ? Math.hypot(b.x - a.x, b.z - a.z) / U.FENSTER_S : null; };
    const ende = (P.length ? P[P.length - 1].t : t) - U.FENSTER_S / 2; if (this.tau === null || this.tau < t - 12) this.tau = Math.max(0, t - 6);
    for (; this.tau <= ende; this.tau += U.SCHRITT) { const w = v(this.tau); this.V.push({ t: this.tau, v: w }); if (w === null) { this.lauf = 0; continue; } const s = w >= GANG2.SCHRITT_UNTER; if (s === this.schnell) { this.lauf = 0; continue; } if (!this.lauf) this.laufT = this.tau; if (++this.lauf * U.SCHRITT < U.STABIL_S) continue; if (this.schnell !== null) this.neu(s ? 'Antraben' : 'zum Schritt', this.laufT, { soll: s ? ['Trab', 'Galopp'] : ['Schritt'] }); this.schnell = s; this.lauf = 0; }
    while (this.V.length && this.V[0].t < t - 14) this.V.shift();
    // Wechsel Trab/Galopp: Zeitpunkt = erste Änderung des Beintakts (2-s-Fenster)
    const g = gang2.gang; if (g && this.gang && g !== this.gang && (g === 'Galopp' || (g === 'Trab' && this.gang === 'Galopp'))) {
      const S = beine.S.filter(q => q.x !== null), k = []; for (let q = t - 1; q >= t - 8; q -= 0.2) { const e = beinTakt(S.filter(y => y.t > q - 1.3 && y.t < q + 1.3), q + U.TAKT_S / 2, U.TAKT_S, 0.7); k.push([q, e ? (e.hz < U.TAKT_GRENZE ? 'Galopp' : 'Trab') : null]); }
      let i = k.findIndex(y => y[1] === g), l = i; if (i >= 0) { for (; i < k.length && k[i][1] !== (g === 'Galopp' ? 'Trab' : 'Galopp'); i++) if (k[i][1] === g) l = i; } this.neu(g === 'Galopp' ? 'Angaloppieren' : 'Galopp zu Trab', l >= 0 ? k[l][0] : t - 2.5, { soll: [g], takt: l >= 0 });
    }
    if (g) this.gang = g;
    const fertig = this.offen.filter(o => t - o.t >= U.FERTIG_S); this.offen = this.offen.filter(o => t - o.t < U.FERTIG_S); return fertig.map(o => this.bericht(o, t, beine));
  }
  bericht(o, t, beine) {
    const med = (a, b, k) => { const x = (k === 'v' ? this.V : this.M).filter(q => q.t >= o.t + a && q.t <= o.t + b && q[k] !== undefined && q[k] !== null).map(q => q[k]); return x.length ? +median(x).toFixed(2) : null; }, da = med(-3, -0.7, 'v'), nach = med(1.5, 5, 'v');
    let dauer = null; if (da !== null && nach !== null && Math.abs(nach - da) >= 0.2) { const z = da + 0.9 * (nach - da), q = this.V.find(y => y.t >= o.t - 1 && y.v !== null && (nach > da ? y.v >= z : y.v <= z)); if (q) dauer = +Math.max(0, q.t - (o.t - 0.5)).toFixed(1); }
    const G = this.G.filter(q => q.t > o.t + 1.5), ja = G.filter(q => o.soll.includes(q.g)).length, e = beinTakt(beine.S.filter(q => q.x !== null && q.t > o.t && q.t <= o.t + 3.6), o.t + 3.5, 3, 0.7);
    return { art: o.art, s: +o.t.toFixed(1), sicher: G.length > 0 && ja >= 0.6 * G.length && o.takt !== false, tempo_davor: da, tempo_danach: nach, dauer_s: dauer, takt_gleichmass: e ? +e.klar.toFixed(2) : null, kopfhoehe_davor: med(-3.5, 0, 'hy'), kopfhoehe_danach: med(0.5, 5, 'hy'), oberkoerper_davor: med(-3, 0, 'lean'), oberkoerper_danach: med(0.5, 4, 'lean'), s_seit_ansage: o.ansage };
  }
}

export class Coach {
  constructor(opt = {}) { this.opt = Object.assign({ gapAny: 8, gapCat: 20, gapPraise: 16, maxPerMin: 5, gapCatSlow: 40 }, opt); this.reset(); }
  reset() { this.hist = []; this.sig = []; this.last = {}; this.lastAny = -99; this.lastPraise = -99; this.glatt = new GangGlaettung(); this.gaitRaw = null; this.prevGait = null; this.baseF = []; this.track = null; this.miss = 0; this.gait = null; this.gw = null; this.lastGaitCalc = -99; this.baseG = {}; this.walkSince = undefined; this.walkSaid = false; this.lastWalk = undefined; this._lastG = null; this._kopfBad = false; this._fc = {}; this.said = []; this.relBilder = []; this.gangGrund = null; this.mehrheit = new MehrheitGlaettung(); this.schwenk = new Schwenk(); this.bew = new Bewegung(); this.bw = null; this.lastBew = -99; this.beine = new Beine(); this.gang2 = new Gang2(); this.g2 = null; this.gangAlt = null; this.gangSeit = 0; this.stufe = STUFEN.voll; this.ueb = new Uebergaenge(); }

  // v2.1: getPatch(box, w, h) -> {data: Float32Array RGB 0..1 (3*w*h), toF(x, y) -> Bildpunkt}; box in Bildpunkten oder null = ganzes Bild
  // run(aufgabe, data, [1,3,h,w]) -> Promise<{ausgabename: {data, dims}}>, aufgabe = 'pferd' | 'reiterin' | 'kopf'
  // extra.grau() -> {d: Uint8Array, w, h} kleines Graubild (Schwenk aus dem Hintergrund), extra.dreh = Drehrate um die Senkrechte (Grad/s) oder null
  // Rahmen (pferd) jedes VERFOLGUNG.SEG_JEDES-te Bild, dazwischen mitgeführt; Reiterin jedes Bild, Ausschnitt aus ihren letzten guten Punkten; Kopf 1x je Sekunde.
  async step(t, frameW, frameH, getPatch, run, extra = {}) {
    const r = { t }, V = VERFOLGUNG, M = MODELLE; this.nb = (this.nb || 0) + 1; this.frameW = frameW;
    // Schwenk aus dem Hintergrund (Pferd und Reiterin ausgespart)
    if (extra.grau) { const g = extra.grau(); r.schwenk = this.schwenk.step(g, this.track ? sperrRahmen(this.track, frameW, frameH, g) : null); if (r.schwenk) { r.schwenk.dx *= frameW / g.w; r.schwenk.dy *= frameH / g.h; } }
    if (extra.dreh !== undefined) r.dreh = extra.dreh;
    const box = (P, b) => [...P.toF(b[0], b[1]), ...P.toF(b[2], b[3])];
    const pferdLauf = async c => { const P = getPatch(c, M.pferd.S, M.pferd.S), o = await run('pferd', eingabe(M.pferd, P.data), [1, 3, M.pferd.S, M.pferd.S]), e = liesRahmen(M.pferd, o); return { P, h: e.pferd[0] ? { ...e.pferd[0], box: box(P, e.pferd[0].box) } : null, mensch: e.mensch.map(x => ({ ...x, box: box(P, x.box) })) }; };
    if (!this.track) {
      // Suche: zuerst ganzes Bild, dann überlappende Ausschnitte (kleines/fernes Pferd), je Bild nur ein Lauf
      const s = Math.min(frameW, frameH), L = Math.max(frameW, frameH), tiles = [null];
      for (let o = 0; o + s <= L + 1; o += s / 2) tiles.push(frameW >= frameH ? [o, 0, o + s, s] : [0, o, s, o + s]);
      const tb = tiles[(this._ti || 0) % tiles.length]; this._ti = ((this._ti || 0) + 1) % tiles.length; r.suche = true;
      const e = await pferdLauf(tb);
      if (e.h) { this.track = e.h.box; this.miss = 0; this._ti = 0; this.lastSeg = -99; this.segBoxen = []; }
      this.hist.push(r); return this.after(r);
    }
    const tb = this.track, bw = tb[2] - tb[0], bh = tb[3] - tb[1], g = this.miss ? V.RAND_VERLOREN : 0;
    const crop = [Math.max(0, tb[0] - (V.RAND_X + g) * bw), Math.max(0, tb[1] - (V.RAND_OBEN + g) * bh), Math.min(frameW, tb[2] + (V.RAND_X + g) * bw), Math.min(frameH, tb[3] + (V.RAND_UNTEN + g) * bh)];
    const segJetzt = this.miss > 0 || this.nb - (this.lastSeg ?? -99) >= V.SEG_JEDES + this.stufe.SEG_PLUS || t - (this.lastSegT ?? -99) >= V.SEG_MAX_S;
    let hb = tb, mensch = [];
    if (segJetzt) {
      const e = await pferdLauf(crop);
      if (!e.h) { if (++this.miss >= V.MISS_SUCHE) { this.track = null; this._ti = 0; } this.hist.push(r); return this.after(r); }
      hb = e.h.box; this.track = hb; this.miss = 0; this.lastSeg = this.nb; this.lastSegT = t; r.hconf = e.h.conf; r.segFrisch = true; mensch = e.mensch;
      this.segBoxen = [...(this.segBoxen || []), { t, b: hb }].slice(-2); this.frozen = hb;
    } else r.segFrisch = false;
    // Reiterin: Ausschnitt aus den Punkten des letzten guten Bildes, sonst Mensch-Rahmen aus dem Pferde-Modell, sonst aus dem Pferderahmen
    const RI = REITERIN, lg = this.letzteReiterin && t - this.letzteReiterin.t <= RI.NACHFUEHREN_S ? this.letzteReiterin : null;
    const pm = pickRider(mensch, hb); let qb, quelle;
    // Punkte-Ausschnitt wandert mit dem Pferderahmen mit (Mitte des Rahmens seit dem guten Bild)
    if (pm) { qb = pm.box; quelle = 'mensch'; }
    else if (lg) { const b = lg.box, w = b[2] - b[0], h = b[3] - b[1], dx = (hb[0] + hb[2] - lg.hb[0] - lg.hb[2]) / 2, dy = (hb[1] + hb[3] - lg.hb[1] - lg.hb[3]) / 2; qb = [b[0] - RI.RAND[0] * w + dx, b[1] - RI.RAND[1] * h + dy, b[2] + RI.RAND[2] * w + dx, b[3] + RI.RAND[3] * h + dy]; quelle = 'punkte'; }
    else { qb = ausPferd(hb); quelle = 'pferd'; }
    const PR = getPatch(reiterinAusschnitt(M.reiterin, qb), M.reiterin.W, M.reiterin.H), op = await run('reiterin', PR.data, [1, 3, M.reiterin.H, M.reiterin.W]);
    const pk = liesPunkte(M.reiterin, op); pk.kp = pk.kp.map(q => PR.toF(q[0], q[1])); pk.conf = pk.kc.reduce((a, b) => a + b, 0) / 17; pk.box = punkteRahmen(pk.kp, pk.kc);
    // Rahmen mitführen (nicht eingefroren): Rumpf-Punkte der Reiterin seit dem letzten Bild, sonst Geschwindigkeit der letzten zwei Rahmen
    if (!segJetzt && V.MITFUEHREN !== 'aus') {
      let d = null; const vp = this.vorPunkte;
      if (V.MITFUEHREN === 'punkte' && vp && pk.box) { const ks = [5, 6, 11, 12].filter(k => pk.kc[k] > 0.4 && vp.kc[k] > 0.4); if (ks.length >= 2) { const dx = ks.map(k => pk.kp[k][0] - vp.kp[k][0]), dy = ks.map(k => pk.kp[k][1] - vp.kp[k][1]); d = [median(dx), median(dy)]; r.mitgefuehrt = 'punkte'; } }
      if (!d && this.segBoxen?.length === 2 && this.vorT !== undefined) { const [a, b] = this.segBoxen, dt = b.t - a.t; if (dt > 0 && dt < 0.6) { const f = (t - this.vorT) / dt; d = [((b.b[0] + b.b[2]) - (a.b[0] + a.b[2])) / 2 * f, ((b.b[1] + b.b[3]) - (a.b[1] + a.b[3])) / 2 * f]; r.mitgefuehrt = 'tempo'; } }
      if (d) { const mx = V.MITFUEHREN_MAX * bw; d = d.map(v => Math.max(-mx, Math.min(mx, v))); hb = [tb[0] + d[0], tb[1] + d[1], tb[2] + d[0], tb[3] + d[1]]; this.track = hb; }
    }
    this.vorPunkte = pk.box ? pk : null; this.vorT = t;
    r.hb = hb; r.hbFest = this.frozen || hb; r.reiterinQuelle = quelle;
    const rd = pk.box && pickRider([pk], hb) ? pk : null;
    if (rd) {
      const pl = reiterinPlausibel(rd, hb); r.reiterinSicher = pl.ok; r.reiterinGrund = pl.grund; r.riderRoh = rd;
      if (pl.ok) { r.rider = rd; this.letzteReiterin = { t, box: rd.box, hb }; }
    } else { r.reiterinSicher = false; r.reiterinGrund = pk.box ? 'nicht auf dem Pferd' : 'keine Punkte'; }
    const fl = r.rider ? facingLeft(r.rider) : null; r.blickLinks = fl;
    if (r.rider && fl !== null) Object.assign(r, riderMetrics(r.rider, fl)); // Sitz-Werte nur, wenn die Reiterin sicher ist
    // Kopfhaltung: Umriss 1x je Sekunde (Ausschnitt wie beim Pferderahmen)
    if (fl !== null && t - (this.lastKopf ?? -99) >= M.kopf.ALLE_S * this.stufe.KOPF) {
      this.lastKopf = t; const PK = getPatch(crop, M.kopf.S, M.kopf.S), ok = await run('kopf', PK.data, [1, 3, M.kopf.S, M.kopf.S]), e = liesRahmen(M.kopf, ok); r.kopfLauf = true;
      if (e.pferd[0]) { const gm = headGeom(maskeIns(M.kopf, ok, e.pferd[0]), fl), k = M.kopf.S / S; if (gm) { r.ang = gm.ang; r.hy = gm.hy; r.ny = gm.ny; r.seg = [PK.toF(gm.pa[0] * k, gm.pa[1] * k), PK.toF(gm.pb[0] * k, gm.pb[1] * k)]; } }
    }
    // Beine (nur ab Tempo 0,9)
    const bb = this.beine.ausschnitt(t, r); if (bb && this.beinFaellig()) { r.beine = await this.beine.messen(t, bb, getPatch, run); r.beinLauf = true; }
    this.hist.push(r);
    return this.after(r);
  }

  // Beine messen, wenn das schnelle (3 s) oder das ruhige Tempo (5 s) ab 0,9 liegt oder fehlt
  beinFaellig() { const a = this.bw?.tempo ?? null, b = this.g2?.tempo ?? null; return this.stufe.BEINE && this.beine.faellig(a === null || b === null ? null : Math.max(a, b)); }

  after(r) {
    const t = r.t, o = this.opt;
    this.hist = this.hist.filter(x => x.t > t - 3.5); this.sig = this.sig.filter(x => x.t > t - 4.5);
    const win = this.hist.filter(x => x.t > t - 3);
    const med = k => { const v = win.filter(x => x[k] !== undefined).map(x => x[k]); return v.length >= 3 ? median(v) : null; };
    // v2.1: Kopfhaltung nur 1x je Sekunde gerechnet: Werte der letzten 3,5 s, mindestens 2
    const medKopf = k => { const v = this.hist.filter(x => x.t > t - 3.5 && x[k] !== undefined).map(x => x[k]); return v.length >= 2 ? median(v) : null; };
    const m = {}; for (const k of ['gaze', 'lean', 'hand', 'heel', 'elbow']) m[k] = med(k); for (const k of ['ang', 'hy', 'ny']) m[k] = medKopf(k);
    const hw = win.filter(x => x.hand !== undefined), hv = hw.map(x => x.hand); m.wsd = hv.length >= 5 ? std(hv) : null;
    // schnelles Zupfen: Hand minus gleitender Mittelwert (ca. 1 s) -> langsames Führen zählt nicht
    m.wjit = null;
    if (hw.length >= 6) { const d = hw.map((x, i) => { const nb = hw.filter(y => Math.abs(y.t - x.t) <= 0.6).map(y => y.hand); return x.hand - nb.reduce((s, v) => s + v, 0) / nb.length; }); m.wjit = std(d); }
    const av = win.filter(x => x.ang !== undefined).map(x => x.ang); m.angsd = av.length >= 6 ? std(av) : null;
    m.flick = m.wjit !== null && m.angsd !== null ? (m.wjit > 0.11 && m.angsd > 14 ? 1 : 0) : null;
    r.m = m;
    // v2.0.14: jedes ausgewertete Bild zählt (auch ohne Treffer), Fenster wird bei Verlust nicht zurückgesetzt
    this.relBilder.push({ t, ...relWerte(r.hb, r.rider || (REITERIN.GANG_AUCH_UNSICHER && /unsicher$/.test(r.reiterinGrund || '') ? r.riderRoh : undefined)) }); // v2.1: für den Gang auch Punkte, denen nur Hüfte oder Schulter fehlt // auch mit gehaltener Box (Messung v2.0.14: besser als Box-Signale nur aus frischen Bildern)
    while (this.relBilder.length && this.relBilder[0].t <= t - GANG_REL.FENSTER_S - 1) this.relBilder.shift();
    // Gangart (jede Sekunde neu)
    if (GANG_REL.AN && t - this.lastGaitCalc >= 1) {
      this.lastGaitCalc = t; const e = gangRelativ(this.relBilder, t);
      this.gw = e.w; this.gaitRaw = e.gang; this.gangGrund = e.grund;
      this.gait = this.mehrheit.step(t, this.gaitRaw); this.gangAlt = this.gait;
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
    // v2.1: Tempo und Hand (jedes Bild sammeln, jede Sekunde auswerten)
    this.bew.bild(r, this.frameW || 1); this.gang2.bild(r, this.frameW || 1); this.ueb.bild(r);
    if (t - this.lastBew >= 1) { this.lastBew = t; this.bw = this.bew.sekunde(t); r.bewNeu = true; if (BEINE.AN) this.beine.sekunde(t);
      if (GANG2.AN) { const vor = this.gang2.gang; this.g2 = this.gang2.sekunde(t, BEINE.AN ? this.beine.w : null); if (this.gang2.gang !== vor) this.gangSeit = t; const u = this.ueb.sekunde(t, this.gang2, this.beine); if (u.length) r.uebergaenge = u; } }
    if (GANG2.AN) { this.gait = this.gaitRaw = this.gang2.gang; this.gangGrund = this.g2?.warum ?? null; }
    r.bew = this.bw; r.bein = BEINE.AN ? this.beine.w : null; r.g2 = GANG2.AN ? this.g2 : null; r.gangAlt = this.gangAlt; r.schneller = !!r.g2?.schneller;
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
    if (stable && stable === this.gaitRaw && (!GANG2.AN || t - this.gangSeit >= 3) && stable !== this.prevGait && t - this.lastAny > 3 && t - (this.last.gait ?? -99) > 10) { this.last.gait = t; const first = this.prevGait === null; this.prevGait = stable; if (!first && !L) { const prev = this._lastG; msg = [prev && RANK[stable] < RANK[prev] && stable !== 'Halt' ? pick(DOWN_SAY) : pick(GAIT_SAY[stable]), 'info']; } this._lastG = stable; if (stable === 'Schritt' || stable === 'Halt') { this.walkSince = t; this.walkSaid = false; this.lastWalk = t; } }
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
    this.fixed = plan.feste_ansagen.map(a => ({ ...a })).sort((a, b) => a.t_s - b.t_s); this.fi = 0; // Kopien: "Lektion reagiert" verschiebt Zeiten, der Plan bleibt unverändert
    this.segs = plan.segmente.map(a => ({ ...a })).sort((a, b) => a.start_s - b.start_s);
    for (const s of this.segs) { s.laenge = s.ende_s - s.start_s; s.fest = this.fixed.filter(f => f.t_s >= s.start_s && f.t_s < s.ende_s).map(f => ({ id: f.id, ab: f.t_s - s.start_s })); }
    this.end = plan.dauer_s ?? this.segs[this.segs.length - 1].ende_s;
    this.log = []; this.pausen = []; this.busyUntil = -99; this.lastFixedEnd = -99;
    this.seg = null; this.next = Infinity; this.slot = 0; this.ptr = {};
    this.darf = o.darf || null; this.gesperrt = { hilfe: 0, lob: 0 }; this._gz = null; // darf(art) -> false: Hilfe wartet auf das Paar, Lob fällt aus
  }
  // "Lektion reagiert": ab t alles um dt nach hinten schieben (laufender Abschnitt wird länger)
  dehnen(t, dt) { const c = this.segAt(t); for (const s of this.segs) { if (s === c) s.ende_s += dt; else if (s.start_s > t) { s.start_s += dt; s.ende_s += dt; } } for (let i = this.fi; i < this.fixed.length; i++) this.fixed[i].t_s += dt; this.end += dt; if (isFinite(this.next)) this.next += dt; }
  // laufenden Abschnitt ab t von vorn (nach einer Pause); "frei" läuft einfach weiter. -> Verlängerung in s
  vonVorn(t) {
    const s = this.segAt(t); if (!s || s.typ === 'frei') return 0; const dt = t + s.laenge - s.ende_s, spaeter = this.fixed.slice(this.fi).filter(f => f.t_s >= s.ende_s).map(f => ({ ...f, t_s: f.t_s + dt }));
    for (const x of this.segs) if (x.start_s >= s.ende_s) { x.start_s += dt; x.ende_s += dt; } s.start_s = t; s.ende_s += dt; this.end += dt;
    this.fixed = [...this.fixed.slice(0, this.fi), ...s.fest.map(f => ({ id: f.id, t_s: t + this.lead + f.ab })), ...spaeter]; this.seg = null; return dt;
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

// ---------- v2.1.2: "Lektion reagiert" (Test, Standard aus): nach dem Kommando auf Gang und Hand warten ----------
export const REAKTION = {
  STABIL_S: 4,      // so lange passend erkannt: ab da läuft die Zeit des Blocks
  FRAGE_S: 15,      // so lange sicher anders erkannt: EINE Nachfrage
  WEITER_S: 30,     // danach geht der Plan weiter
  SATZ: { Schritt: 'F08', Trab: { Galopp: 'F13', sonst: 'F06' }, Galopp: 'F12', hand: 'F09' }, // nur vorhandene Tondateien
};
export class Reaktion {
  constructor(lek) { this.lek = lek; this.seg = null; this.soll = {}; this.w = null; this.log = []; this.dehnung = 0; }
  // neuer Block oder (nach der Pause) derselbe von vorn: wartet, wenn sich Gang oder Hand gegenüber vorher ändern
  start(s, t, immer) {
    const G = ['Schritt', 'Trab', 'Galopp'].includes(s.gang) ? s.gang : null, H = ['links', 'rechts'].includes(s.hand) ? s.hand : null, g = G && (immer || G !== this.soll.gang) ? G : null, h = H && (immer || H !== this.soll.hand) ? H : null;
    if (G) this.soll.gang = G; else if (s.typ === 'frei') this.soll = {}; if (H) this.soll.hand = H; this.seg = s; this.w = g || h ? { block: s.id, gang: G, hand: h, t, d: 0, gut: 0, falsch: 0, frage: null } : null;
  }
  // regelmäßig, nur während die Planuhr läuft. dt = Sekunden seit dem letzten Aufruf, ist = { paar, gang, gangSicher, hand } -> Kürzel der Nachfrage oder null
  tick(t, dt, ist) {
    const L = this.lek, s = L.segAt(t + L.lead); if (s && s !== this.seg) this.start(s, t, false); const w = this.w, R = REAKTION; if (!w) return null;
    L.dehnen(t + L.lead, dt); this.dehnung += dt; w.d += dt;
    const passt = ist.paar && (!w.gang || ist.gang === w.gang) && (!w.hand || ist.hand === w.hand), gFalsch = ist.paar && w.gang && ist.gangSicher && ist.gang && ist.gang !== w.gang, hFalsch = ist.paar && w.hand && ist.hand && ist.hand !== w.hand;
    w.gut = passt ? w.gut + dt : 0; w.falsch = gFalsch || hFalsch ? w.falsch + dt : 0; let c = null;
    if (w.gut >= R.STABIL_S) this.ende(t, 'erkannt'); else if (w.d >= R.WEITER_S) this.ende(t, 'weiter nach ' + R.WEITER_S + ' s');
    else if (!w.frage && w.falsch >= R.FRAGE_S) { const S = R.SATZ; c = gFalsch ? (typeof S[w.gang] === 'string' ? S[w.gang] : S[w.gang][ist.gang] || S[w.gang].sonst) : S.hand; w.frage = c; }
    return c;
  }
  ende(t, wie) { const w = this.w; this.log.push({ block: w.block, soll_gang: w.gang, soll_hand: w.hand, s: +w.t.toFixed(1), gewartet_s: +w.d.toFixed(1), ende: wie, nachfrage: w.frage }); this.w = null; }
  nachPause(t) { const d = this.lek.vonVorn(t), s = this.lek.segAt(t); if (this.w) this.ende(t, 'Pause'); if (s) { if (s.typ === 'frei') this.seg = s; else this.start(s, t, true); } return d; }
}
