// Aufnahme in der App: Kamerabild mit Einblendungen + Handy-Mikro + Ansagen, in Teilstücken, gesichert im Browser (IndexedDB).
// Es wird nichts gesendet. Teilen geht nur über den Knopf (Web Share).
export const TEIL_S = 300;                 // Länge eines Teilstücks
const KURZ = 480, FPS = 25;                // kurze Bildseite in Pixeln, Bilder pro Sekunde
const BIT_VIDEO = 1_000_000, BIT_TON = 64_000;
export const MIKRO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

// ---------- Speicher ----------
let dbP = null;
const db = () => dbP ??= new Promise((res, rej) => {
  const r = indexedDB.open('rc_aufnahme', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kopf', { keyPath: 'id' }); r.result.createObjectStore('teile', { keyPath: ['id', 'nr'] }); };
  r.onsuccess = () => res(r.result); r.onerror = () => { dbP = null; rej(r.error); };
});
async function tx(store, mode, f) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(store, mode), q = f(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error || new Error('Speicher-Fehler')); });
}
const bereich = id => IDBKeyRange.bound([id, 0], [id, 1e9]);
export const kopfSpeichern = k => tx('kopf', 'readwrite', s => s.put(k));
export const teileLaden = id => tx('teile', 'readonly', s => s.getAll(bereich(id)));
export async function loeschen(id) { await tx('teile', 'readwrite', s => s.delete(bereich(id))); await tx('kopf', 'readwrite', s => s.delete(id)); }
// Gesicherte Aufnahmen (neueste zuerst); leere Köpfe ohne Teilstück werden aufgeräumt
export async function gefunden(ausser) {
  const out = [];
  for (const k of (await tx('kopf', 'readonly', s => s.getAll())).sort((a, b) => b.id - a.id)) {
    if (k.id === ausser) continue;
    const teile = await teileLaden(k.id);
    if (teile.length) out.push({ kopf: k, teile }); else await loeschen(k.id);
  }
  return out;
}

// ---------- Recorder ----------
const typ = liste => liste.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || '';
const VIDEO_TYP = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];
const TON_TYP = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
const endung = m => m.startsWith('video/mp4') ? 'mp4' : m.startsWith('audio/mp4') ? 'm4a' : 'webm';

export class Aufnahme {
  // vid: Videoelement, actx: AudioContext, mikro: MediaStream|null, einblendung: () => {zeit, ansage, gang, hinweis}, melde: Text -> Anzeige
  constructor({ vid, actx, mikro, mitBild, kennung, kopf, einblendung, melde }) {
    Object.assign(this, { vid, actx, mikro, kennung, einblendung, melde });
    this.art = mitBild ? 'video+ton' : 'nur ton'; this.grund = mitBild ? null : 'keine Kamera';
    this.teile = []; this.sichern = []; this.fehler = []; this.nr = 0; this.lauf = null; this.aktiv = false; this.bilder = 0;
    this.id = Date.now();
    this.kopf = { ...kopf, id: this.id, start_utc: new Date(this.id).toISOString(), kennung, status: 'läuft', geteilt: false, bericht: null };
  }
  async start() {
    if (!window.MediaRecorder) throw new Error('Aufnahme wird von diesem Browser nicht unterstützt');
    // Ton: Ansagen (über mix) + Mikro
    this.mix = this.actx.createMediaStreamDestination();
    const spur = this.mikro?.getAudioTracks()[0];
    if (spur) {
      this.quelle = this.actx.createMediaStreamSource(this.mikro); this.quelle.connect(this.mix);
      spur.addEventListener('ended', () => this.aktiv && this.merke('Mikro beendet')); spur.addEventListener('mute', () => this.aktiv && this.merke('Mikro stumm'));
    }
    this.mikroName = spur ? spur.label || 'unbekannt' : null; this.mikroWerte = spur?.getSettings?.() || null;
    if (this.art !== 'nur ton') {
      try {
        const W = this.vid.videoWidth, H = this.vid.videoHeight, k = KURZ / Math.min(W, H), g = x => Math.round(x * k / 2) * 2;
        this.cv = Object.assign(document.createElement('canvas'), { width: g(W), height: g(H) }); this.cx = this.cv.getContext('2d', { alpha: false });
        this.male(); this.bild = this.cv.captureStream(FPS); this.uhr = setInterval(() => this.male(), 1000 / FPS);
      } catch (e) { this.nurTon('Bild: ' + e.message); }
    }
    this.aktiv = true;
    try { await kopfSpeichern(this.kopf); navigator.storage?.persist?.().catch(() => { }); } catch (e) { this.merke('Sichern nicht möglich: ' + e.message); }
    try { const e = await navigator.storage?.estimate?.(); if (e?.quota && e.quota - e.usage < 5e8) this.merke('Wenig Speicher frei: ' + Math.round((e.quota - e.usage) / 1e6) + ' MB'); } catch { }
    if (this.aktiv) this.neuesTeil();
  }
  merke(text) { this.fehler.push({ utc_ms: Date.now(), text }); this.melde('Aufnahme: ' + text); }
  nurTon(grund) { // Rückfall, wenn Video nicht geht
    if (this.art === 'nur ton') return;
    this.art = 'nur ton'; this.grund = grund; clearInterval(this.uhr); this.bild?.getTracks().forEach(t => t.stop()); this.bild = null; this.merke('nur Ton (' + grund + ')');
  }
  strom() { return new MediaStream([...(this.bild ? this.bild.getVideoTracks() : []), ...this.mix.stream.getAudioTracks()]); }
  neuesTeil() {
    const ton = this.art === 'nur ton', mime = typ(ton ? TON_TYP : VIDEO_TYP), opt = { audioBitsPerSecond: BIT_TON, ...(mime ? { mimeType: mime } : {}), ...(ton ? {} : { videoBitsPerSecond: BIT_VIDEO }) };
    let rec; const t = { nr: ++this.nr, art: this.art, bild0: this.bilder, daten: [] };
    try {
      rec = t.rec = new MediaRecorder(this.strom(), opt);
      rec.ondataavailable = e => { if (e.data?.size) t.daten.push(e.data); };
      t.fertig = new Promise(res => { rec.onstop = res; });
      rec.onerror = e => this.stoerung(t, e.error?.message || 'Recorder-Fehler');
      rec.start(); t.p0 = performance.now(); t.start_ms = Date.now();
    } catch (e) {
      this.nr--;
      if (!ton) { this.nurTon(e.message); return this.neuesTeil(); }
      this.aktiv = false; this.merke('gestoppt (' + e.message + ')'); return;
    }
    this.lauf = t; clearTimeout(this.wechsel); this.wechsel = setTimeout(() => this.weiter(), TEIL_S * 1000);
  }
  // Nächstes Teilstück starten, dann erst das alte schließen: keine Lücke
  weiter() { if (!this.aktiv || !this.lauf) return; const alt = this.lauf; this.neuesTeil(); this.sichern.push(this.abschliessen(alt)); }
  stoerung(t, text) { if (!this.aktiv || this.lauf !== t) return; this.lauf = null; this.sichern.push(this.abschliessen(t)); if (t.art === 'nur ton') this.merke(text); else this.nurTon(text); if (++this.stoerungen > 3) { this.aktiv = false; return; } this.neuesTeil(); }
  stoerungen = 0;
  async abschliessen(t) {
    const ende_ms = Date.now(), dauer = (performance.now() - t.p0) / 1000, bilder = this.bilder - t.bild0;
    try { if (t.rec.state !== 'inactive') t.rec.stop(); } catch { }
    await Promise.race([t.fertig, new Promise(r => setTimeout(r, 8000))]);
    const mime = t.rec.mimeType || t.daten[0]?.type || '', blob = new Blob(t.daten, { type: mime.split(';')[0] }); t.daten = [];
    if (!blob.size) { this.merke('Teil ' + t.nr + ' ist leer'); if (this.aktiv && t.art !== 'nur ton' && this.art !== 'nur ton') { this.nurTon('Teil ohne Daten'); const l = this.lauf; if (l) { this.neuesTeil(); this.sichern.push(this.abschliessen(l)); } } return; }
    const name = 'reitcoach_' + this.kennung + '_' + new Date(this.id).toISOString().slice(0, 16).replace(/[T:]/g, '-') + '_teil' + t.nr + '.' + endung(mime);
    const teil = { id: this.id, nr: t.nr, name, art: t.art, start_utc_ms: t.start_ms, ende_utc_ms: ende_ms, dauer_s: +dauer.toFixed(1), groesse_bytes: blob.size, bitrate_kbit_s: Math.round(blob.size * 8 / dauer / 1000), typ: mime, bilder_pro_s: t.art === 'nur ton' ? null : +(bilder / dauer).toFixed(1), gesichert: true };
    try { await tx('teile', 'readwrite', s => s.put({ ...teil, blob })); }
    catch (e) { teil.gesichert = false; teil.blob = blob; this.merke('Teil ' + t.nr + ' nicht gesichert: ' + (e?.message || e)); }
    this.teile.push(teil); this.teile.sort((a, b) => a.nr - b.nr);
  }
  // Seite im Hintergrund: laufendes Teilstück sichern, danach neu beginnen
  anhalten() { if (!this.aktiv || !this.lauf) return; clearTimeout(this.wechsel); const t = this.lauf; this.lauf = null; this.sichern.push(this.abschliessen(t)); }
  fortsetzen() { if (this.aktiv && !this.lauf) this.neuesTeil(); }
  male() {
    const { cx, cv, vid } = this, W = cv.width, H = cv.height, vw = vid.videoWidth, vh = vid.videoHeight; if (!vw) return;
    const k = Math.min(W / vw, H / vh); cx.fillStyle = '#000'; cx.fillRect(0, 0, W, H); cx.drawImage(vid, (W - vw * k) / 2, (H - vh * k) / 2, vw * k, vh * k);
    const e = this.einblendung(), zeile = (text, y, farbe = '#fff') => { cx.font = '600 18px system-ui,sans-serif'; const b = Math.min(W, cx.measureText(text).width + 16); cx.fillStyle = 'rgba(0,0,0,.55)'; cx.fillRect(0, y, b, 26); cx.fillStyle = farbe; cx.fillText(text, 8, y + 19, W - 16); };
    zeile(e.zeit + ' · ' + e.gang, 0); if (e.hinweis) zeile(e.hinweis, 28, '#ff9a8f'); if (e.ansage) zeile(e.ansage, H - 26, '#e9dcc3');
    this.bilder++;
  }
  async stop() {
    const lief = this.aktiv; this.aktiv = false; clearTimeout(this.wechsel);
    if (lief && this.lauf) { this.sichern.push(this.abschliessen(this.lauf)); this.lauf = null; }
    for (let i = 0; i < this.sichern.length; i++) await this.sichern[i];
    clearInterval(this.uhr); this.bild?.getTracks().forEach(t => t.stop()); this.mikro?.getTracks().forEach(t => t.stop()); try { this.quelle?.disconnect(); } catch { }
  }
  // Zwischenstand bzw. Endstand des Berichts neben dem Video sichern
  async bericht(data, fertig) { this.kopf.bericht = data; if (fertig) this.kopf.status = 'fertig'; try { await kopfSpeichern(this.kopf); } catch { } }
  info() {
    const t = this.teile, sum = t.reduce((s, x) => s + x.groesse_bytes, 0), d = t.reduce((s, x) => s + x.dauer_s, 0);
    return { art: this.art, ...(this.grund ? { rueckfall_grund: this.grund } : {}), start_utc_ms: this.id, mikro_geraet: this.mikroName, mikro_einstellungen: this.mikroWerte, bild: this.cv && this.art !== 'nur ton' ? this.cv.width + 'x' + this.cv.height : null,
      bitrate_soll_kbit_s: ((this.art === 'nur ton' ? 0 : BIT_VIDEO) + BIT_TON) / 1000, bitrate_ist_kbit_s: d ? Math.round(sum * 8 / d / 1000) : null, gesamtgroesse_bytes: sum,
      teilstuecke: t.map(({ id, blob, ...x }) => x), meldungen: this.fehler };
  }
  dateien() { return teileLaden(this.id).catch(() => []).then(g => [...g, ...this.teile.filter(t => !t.gesichert)].sort((a, b) => a.nr - b.nr)); }
}

// ---------- Teilen (nur auf Knopfdruck) ----------
export const alsDatei = t => new File([t.blob], t.name, { type: t.blob.type });
// true = geteilt, false = abgebrochen, sonst Fehler (dann einzeln speichern)
export async function teilen(dateien, json, jsonName) {
  const txt = JSON.stringify(json, null, 1), j = [new File([txt], jsonName, { type: 'application/json' }), new File([txt], jsonName + '.txt', { type: 'text/plain' })];
  const files = j.map(x => [...dateien, x]).find(f => navigator.canShare?.({ files: f }));
  if (!files) throw new Error('Teilen wird hier nicht unterstützt');
  try { await navigator.share({ files, title: 'Reitcoach-Aufnahme' }); return true; } catch (e) { if (e.name === 'AbortError') return false; throw e; }
}
export function speichern(datei) { const u = URL.createObjectURL(datei), l = document.createElement('a'); l.href = u; l.download = datei.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
