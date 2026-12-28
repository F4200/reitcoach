// Aufnahme in der App: Kamerabild mit Einblendungen + Handy-Mikro + Ansagen, in Teilstücken, gesichert im Browser (IndexedDB).
// Es wird nichts gesendet. Teilen geht nur über den Knopf (Web Share).
export const TEIL_S = 300;                 // Länge eines Teilstücks
// Stufen der Aufnahme: kurze Bildseite, Bilder pro Sekunde (fest), Video-Bitrate. Fällt die Erkennung unter 3 B/s, eine Stufe tiefer.
// v2.0.13: nie unter 10 B/s. Senken ändert nur die Bildrate (gleiche Größe, gleicher Strom, gleiches Teilstück). Die Bitrate gilt ab dem nächsten Teilstück.
export const STUFEN = [{ kurz: 480, fps: 15, bit: 1_000_000 }, { kurz: 480, fps: 10, bit: 800_000 }];
const BIT_TON = 64_000;
const STUMM_S = 3; // so lange Stille, bevor "Mikro stumm" gemeldet wird
const FORMAT_MS = 1000; // so lange muss das Kamerabild gedreht sein, bevor die Aufnahme das Format wechselt
const LEER = { BYTES: 2048, DAUER_S: 1 }; // kleinere/kürzere Teilstücke werden verworfen
// Wächter: in 10 s weniger als 5 Bilder in der Aufnahme (oder nur noch Ton-Daten) -> "Aufnahme hängt", neues Teilstück
export const WACHE = { FENSTER_S: 10, MIN_BILDER: 5, MIN_KBIT_ANTEIL: 0.2, MAX_NEU: 30 };
export const MIKRO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

// ---------- Speicher ----------
let dbP = null;
const db = () => dbP ??= new Promise((res, rej) => {
  const r = indexedDB.open('rc21_aufnahme', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kopf', { keyPath: 'id' }); r.result.createObjectStore('teile', { keyPath: ['id', 'nr'] }); };
  r.onsuccess = () => res(r.result); r.onerror = () => { dbP = null; rej(r.error); };
});
async function tx(store, mode, f) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(store, mode), q = f(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error || new Error('Speicher-Fehler')); });
}
const bereich = id => IDBKeyRange.bound([id, 0], [id, 1e9]);
export const kopfSpeichern = k => tx('kopf', 'readwrite', s => s.put(k));
export const teilSpeichern = t => tx('teile', 'readwrite', s => s.put(t)); // v2.2.0: gesprochene Rückmeldung (nr 900)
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
// Dateinamen: reitcoach_<Einheit>_<Start UTC>_Teil-x-von-n.mp4, Bericht mit gleichem Anfang
export const einheitName = (kennung, id) => 'reitcoach_' + kennung + '_' + new Date(id).toISOString().slice(0, 16).replace(/[T:]/g, '-');
export const benennen = (teile, kennung) => { const n = teile.filter(t => t.art !== 'rueckmeldung').length; let i = 0; return teile.map(t => ({ ...t, name: einheitName(kennung, t.id) + (t.art === 'rueckmeldung' ? '_Rueckmeldung' : '_Teil-' + (++i) + '-von-' + n) + '.' + endung(t.typ) })); };
const endung = m => m.startsWith('video/mp4') ? 'mp4' : m.startsWith('audio/mp4') ? 'm4a' : 'webm';

export class Aufnahme {
  // vid: Videoelement, actx: AudioContext, mikro: MediaStream|null, einblendung: () => {zeit, ansage, gang, hinweis}, melde: Text -> Anzeige
  constructor({ vid, actx, mikro, mitBild, kennung, kopf, einblendung, melde }) {
    Object.assign(this, { vid, actx, mikro, kennung, einblendung, melde });
    this.art = mitBild ? 'video+ton' : 'nur ton'; this.grund = mitBild ? null : 'keine Kamera';
    this.teile = []; this.sichern = []; this.fehler = []; this.nr = 0; this.lauf = null; this.aktiv = false; this.bilder = 0;
    this.stufe = 0; this.gesehen = 0; this.bytes = 0; this.ev = 0; this.jeS = []; this.neustarts = []; this.pausiert = null; this.sliceOk = false;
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
      spur.addEventListener('ended', () => this.aktiv && this.merke('Mikro beendet'));
      // v2.0.12: "Mikro stumm" nur bei echter Stille länger als 3 s (Spur stumm geschaltet oder Pegel digital null), nicht bei kurzen Aussetzern
      spur.addEventListener('mute', () => { this.stummSeit ??= performance.now(); }); spur.addEventListener('unmute', () => { this.stummSeit = null; });
      try { this.pegel = this.actx.createAnalyser(); this.pegel.fftSize = 2048; this.quelle.connect(this.pegel); this.pegelBuf = new Float32Array(this.pegel.fftSize); } catch { this.pegel = null; }
    }
    this.mikroName = spur ? spur.label || 'unbekannt' : null; this.mikroWerte = spur?.getSettings?.() || null;
    if (this.art !== 'nur ton') {
      try {
        // Zeichenfläche hängt (fast unsichtbar) in der Seite; Bilder werden einzeln übergeben (captureStream(0) + requestFrame)
        this.cv = Object.assign(document.createElement('canvas'), { style: 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1' });
        document.body.append(this.cv); this.cx = this.cv.getContext('2d', { alpha: false });
        this.groesse(); this.male(); this.neuerStrom(); this.uhr = setInterval(() => this.male(), 1000 / this.fps);
      } catch (e) { this.nurTon('Bild: ' + e.message); }
    }
    this.aktiv = true; this.sek0 = performance.now(); this.takt = setInterval(() => this.sekunde(), 1000);
    try { await kopfSpeichern(this.kopf); navigator.storage?.persist?.().catch(() => { }); } catch (e) { this.merke('Sichern nicht möglich: ' + e.message); }
    try { const e = await navigator.storage?.estimate?.(); if (e?.quota && e.quota - e.usage < 5e8) this.merke('Wenig Speicher frei: ' + Math.round((e.quota - e.usage) / 1e6) + ' MB'); } catch { }
    if (this.aktiv) this.neuesTeil();
  }
  merke(text) { this.fehler.push({ utc_ms: Date.now(), text }); this.melde('Aufnahme: ' + text); }
  nurTon(grund) { // Rückfall, wenn Video nicht geht
    if (this.art === 'nur ton') return;
    this.art = 'nur ton'; this.grund = grund; clearInterval(this.uhr); this.bild?.getTracks().forEach(t => t.stop()); this.bild = null; this.probeAus(); this.merke('nur Ton (' + grund + ')');
  }
  get fps() { return STUFEN[this.stufe].fps; }
  zielGroesse() { const W = this.vid.videoWidth || 1280, H = this.vid.videoHeight || 720, k = STUFEN[this.stufe].kurz / Math.min(W, H), g = x => Math.round(x * k / 2) * 2; return [g(W), g(H)]; }
  groesse() { [this.cv.width, this.cv.height] = this.zielGroesse(); }
  // v2.0.13: Format folgt der Haltung. Ist das Kamerabild FORMAT_MS lang anders (gedreht), neue Größe, neuer Strom, neues Teilstück (ein Video kann die Größe nicht mittendrin wechseln)
  formatPruefen() {
    const [w, h] = this.zielGroesse(); if (w === this.cv.width && h === this.cv.height) { this.andersSeit = null; return; }
    const jetzt = performance.now(); this.andersSeit ??= jetzt; if (jetzt - this.andersSeit < FORMAT_MS) return;
    this.andersSeit = null; const von = this.cv.width + 'x' + this.cv.height;
    this.bild?.getTracks().forEach(t => t.stop()); this.groesse(); this.neuerStrom(); this.weiter();
    (this.formatListe ||= []).push({ utc_ms: Date.now(), s: Math.round((jetzt - (this.sek0 ?? jetzt)) / 1000), von, auf: w + 'x' + h });
  }
  // Neuer Bildstrom aus der Zeichenfläche + Zähler, wie viele Bilder wirklich aus dem Strom kommen (Probe-Video mit requestVideoFrameCallback)
  neuerStrom() {
    this.bild?.getTracks().forEach(t => t.stop());
    let s = null; try { s = this.cv.captureStream(0); if (!s.getVideoTracks()[0]?.requestFrame) { s.getTracks().forEach(t => t.stop()); s = null; } } catch { s = null; }
    this.einzeln = !!s; this.bild = s || this.cv.captureStream(this.fps);
    this.probeAus(); const v = this.probe = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true, style: 'position:fixed;left:2px;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1' });
    v.setAttribute('playsinline', ''); v.srcObject = this.bild; document.body.append(v); v.play().catch(() => { });
    this.zaehlt = !!v.requestVideoFrameCallback;
    if (this.zaehlt) { const f = () => { if (this.probe !== v) return; this.gesehen++; v.requestVideoFrameCallback(f); }; v.requestVideoFrameCallback(f); }
  }
  probeAus() { if (this.probe) { this.probe.srcObject = null; this.probe.remove(); this.probe = null; } }
  // Je Sekunde: Bilder im Strom, gemalte Bilder, kbit/s; danach Wächter
  sekunde() {
    if (!this.aktiv) return;
    const s = Math.round((performance.now() - this.sek0) / 1000), z = { s, bilder: this.zaehlt ? this.gesehen : null, gemalt: this.bilder, kbit: this.sliceOk ? Math.round(this.bytes * 8 / 1000) : null };
    const v = this.vorher || { bilder: 0, gemalt: 0 }; this.vorher = { bilder: z.bilder ?? 0, gemalt: z.gemalt }; this.bytes = 0;
    const zeile = { s, aufnahme_bps: this.zaehlt ? z.bilder - v.bilder : null, gemalt_bps: z.gemalt - v.gemalt, kbit_s: z.kbit, daten: this.ev, teil: this.lauf?.nr ?? null }; this.ev = 0;
    this.letzte = zeile; this.stille(s); const t = this.lauf;
    if (t && this.art !== 'nur ton') {
      t.sek.push(zeile); t.bilderZ += zeile.aufnahme_bps ?? zeile.gemalt_bps;
      if ((zeile.aufnahme_bps ?? 1) > 0 && (!this.datenRegel(t.sek) || zeile.kbit_s * 1000 > BIT_TON * 1.5)) t.bildBis = (performance.now() - t.p0) / 1000;
    }
    this.wache();
  }
  // Stille > STUMM_S: einmal melden, Ende vermerken (mikro_stumm im Bericht)
  stille(s) {
    if (!this.quelle) return;
    let leise = false; if (this.pegel) { this.pegel.getFloatTimeDomainData(this.pegelBuf); let m = 0; for (const v of this.pegelBuf) m = Math.max(m, Math.abs(v)); leise = m < 1e-4; }
    const w = performance.now(); if (leise) this.leiseSeit ??= w; else this.leiseSeit = null;
    const ab = [this.stummSeit, this.leiseSeit].filter(x => x != null), seit = ab.length ? Math.min(...ab) : null;
    if (seit !== null && w - seit > STUMM_S * 1000) { if (!this.stumm) { this.stumm = { ab_s: Math.max(0, s - Math.round((w - seit) / 1000)), bis_s: null, art: this.stummSeit != null ? 'Spur stumm' : 'Pegel null' }; (this.stummListe ||= []).push(this.stumm); this.merke('Mikro stumm (Stille > ' + STUMM_S + ' s)'); } }
    else if (seit === null && this.stumm) { this.stumm.bis_s = s; this.stumm = null; }
  }
  wache() {
    const t = this.lauf; if (!t || this.art === 'nur ton' || this.pausiert) return;
    const sek = t.sek || [], n = WACHE.FENSTER_S; if (sek.length < n + 2) return; // Teilstück erst ein paar Sekunden alt
    const f = sek.slice(-n), bilder = this.zaehlt ? f.reduce((a, x) => a + x.aufnahme_bps, 0) : null, kb = this.datenRegel(f) ? f.reduce((a, x) => a + x.kbit_s, 0) / n : null;
    const grund = bilder !== null && bilder < WACHE.MIN_BILDER ? bilder + ' Bilder in ' + n + ' s' : kb !== null && kb * 1000 < BIT_TON + WACHE.MIN_KBIT_ANTEIL * STUFEN[this.stufe].bit ? 'nur ' + Math.round(kb) + ' kbit/s' : null;
    if (grund) this.neustart(grund);
  }
  // kbit/s zählt nur, wenn der Recorder wirklich (fast) jede Sekunde Daten liefert (nicht jeder Browser macht das)
  datenRegel(sek) { const x = sek.slice(-10); return x.length >= 5 && x.filter(z => z.daten > 0).length >= 0.8 * x.length; }
  // Aufnahme hängt: neuer Bildstrom und neues Teilstück, im Bericht vermerkt
  neustart(grund) {
    const e = { utc_ms: Date.now(), s: Math.round((performance.now() - this.sek0) / 1000), teil: this.lauf?.nr ?? null, grund }; this.neustarts.push(e);
    this.fehler.push({ utc_ms: e.utc_ms, text: 'hängt (' + grund + '), neu gestartet' }); this.melde('Aufnahme hängt – startet neu');
    if (this.neustarts.length > WACHE.MAX_NEU) { this.nurTon('Aufnahme hängt immer wieder'); }
    else { this.neuerStrom(); }
    if (this.lauf) this.weiter(); else this.neuesTeil();
  }
  // Erkennung zu langsam: eine Stufe weniger Bilder pro Sekunde, ohne neuen Strom und ohne neues Teilstück
  senken(grund) {
    if (this.stufe >= STUFEN.length - 1 || this.art === 'nur ton' || !this.cv) return false;
    this.stufe++; clearInterval(this.uhr); this.uhr = setInterval(() => this.male(), 1000 / this.fps);
    const e = { utc_ms: Date.now(), s: Math.round((performance.now() - this.sek0) / 1000), teil: this.lauf?.nr ?? null, stufe: this.stufe, fps: this.fps, grund };
    (this.gesenktListe ||= []).push(e); this.gesenkt = e;
    this.merke('gesenkt auf ' + this.fps + ' B/s (' + grund + ')'); return true;
  }
  strom() { return new MediaStream([...(this.bild ? this.bild.getVideoTracks() : []), ...this.mix.stream.getAudioTracks()]); }
  neuesTeil() {
    const ton = this.art === 'nur ton', mime = typ(ton ? TON_TYP : VIDEO_TYP), opt = { audioBitsPerSecond: BIT_TON, ...(mime ? { mimeType: mime } : {}), ...(ton ? {} : { videoBitsPerSecond: STUFEN[this.stufe].bit }) };
    let rec; const t = { nr: ++this.nr, art: this.art, bild0: this.bilder, daten: [], sek: [], bilderZ: 0, bildBis: 0, stufe: this.stufe, bild: ton ? null : this.cv.width + 'x' + this.cv.height };
    try {
      rec = t.rec = new MediaRecorder(this.strom(), opt);
      rec.ondataavailable = e => { if (e.data?.size) { t.daten.push(e.data); if (rec.state === 'recording') { this.bytes += e.data.size; this.ev++; this.sliceOk = true; } } };
      t.fertig = new Promise(res => { rec.onstop = res; });
      rec.onerror = e => this.stoerung(t, e.error?.message || 'Recorder-Fehler');
      rec.start(1000); t.p0 = performance.now(); t.start_ms = Date.now(); // Daten je Sekunde: zeigt, ob noch Bild ankommt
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
    if (blob.size && (blob.size < LEER.BYTES || dauer < LEER.DAUER_S)) { (this.verworfen ||= []).push({ nr: t.nr, dauer_s: +dauer.toFixed(1), bytes: blob.size }); this.merke('Teil ' + t.nr + ' leer, verworfen'); return; }
    if (!blob.size) { (this.verworfen ||= []).push({ nr: t.nr, dauer_s: +dauer.toFixed(1), bytes: 0 }); this.merke('Teil ' + t.nr + ' ist leer'); if (this.aktiv && t.art !== 'nur ton' && this.art !== 'nur ton') { this.nurTon('Teil ohne Daten'); const l = this.lauf; if (l) { this.neuesTeil(); this.sichern.push(this.abschliessen(l)); } } return; }
    const teil = { id: this.id, nr: t.nr, art: t.art, ...(t.bild ? { bild: t.bild } : {}), start_utc_ms: t.start_ms, ende_utc_ms: ende_ms, dauer_s: +dauer.toFixed(1), groesse_bytes: blob.size, bitrate_kbit_s: Math.round(blob.size * 8 / dauer / 1000), typ: mime, bilder_pro_s: t.art === 'nur ton' ? null : +(bilder / dauer).toFixed(1), gesichert: true,
      ...(t.art === 'nur ton' ? {} : { bilder: this.zaehlt ? t.bilderZ : bilder, bilder_quelle: this.zaehlt ? 'Bildstrom' : 'gemalt', bild_bis_s: Math.min(Math.round(dauer), Math.round(t.bildBis)), bild_bis_text: 'Bild bis ' + Math.min(Math.round(dauer), Math.round(t.bildBis)) + ' s von ' + Math.round(dauer), stufe: STUFEN[t.stufe].kurz + 'p ' + STUFEN[t.stufe].fps + ' B/s', bilder_je_s: t.sek.map(x => x.aufnahme_bps ?? x.gemalt_bps) }) };
    try { await tx('teile', 'readwrite', s => s.put({ ...teil, blob })); }
    catch (e) { teil.gesichert = false; teil.blob = blob; this.merke('Teil ' + t.nr + ' nicht gesichert: ' + (e?.message || e)); }
    this.teile.push(teil); this.teile.sort((a, b) => a.nr - b.nr);
  }
  // Seite im Hintergrund: laufendes Teilstück sichern, danach neu beginnen
  // grund 'bild': 5 min ohne Bild; dann setzt erst fortsetzen('bild') wieder ein (nicht die Rückkehr in den Vordergrund)
  anhalten(grund) { if (grund) { this.pausiert = grund; this.merke('pausiert (' + grund + ')'); } if (!this.aktiv || !this.lauf) return; clearTimeout(this.wechsel); const t = this.lauf; this.lauf = null; this.sichern.push(this.abschliessen(t)); }
  fortsetzen(grund) { if (grund) { if (this.pausiert !== grund) return; this.pausiert = null; this.merke('fortgesetzt'); } if (this.pausiert) return; if (this.aktiv && !this.lauf) this.neuesTeil(); }
  male() {
    if (this.vid.videoWidth) this.formatPruefen();
    const { cx, cv, vid } = this, W = cv.width, H = cv.height, vw = vid.videoWidth, vh = vid.videoHeight; if (!vw) return;
    const k = Math.max(W / vw, H / vh); cx.drawImage(vid, (W - vw * k) / 2, (H - vh * k) / 2, vw * k, vh * k);
    const e = this.einblendung(), zeile = (text, y, farbe = '#fff') => { cx.font = '600 18px system-ui,sans-serif'; const b = Math.min(W, cx.measureText(text).width + 16); cx.fillStyle = 'rgba(0,0,0,.55)'; cx.fillRect(0, y, b, 26); cx.fillStyle = farbe; cx.fillText(text, 8, y + 19, W - 16); };
    zeile(e.zeit + ' · ' + e.gang, 0); if (e.hinweis) zeile(e.hinweis, 28, '#ff9a8f'); if (e.ansage) zeile(e.ansage, H - 26, '#e9dcc3');
    this.bilder++; if (this.einzeln && !window.__aufnahmeHaengt) this.bild?.getVideoTracks()[0]?.requestFrame(); // __aufnahmeHaengt: nur für den Test am PC
  }
  async stop() {
    const lief = this.aktiv; this.aktiv = false; clearTimeout(this.wechsel);
    if (lief && this.lauf) { this.sichern.push(this.abschliessen(this.lauf)); this.lauf = null; }
    for (let i = 0; i < this.sichern.length; i++) await this.sichern[i];
    clearInterval(this.uhr); clearInterval(this.takt); this.bild?.getTracks().forEach(t => t.stop()); this.probeAus(); this.cv?.remove(); this.mikro?.getTracks().forEach(t => t.stop()); try { this.quelle?.disconnect(); this.pegel?.disconnect(); } catch { } this.mix?.stream.getTracks().forEach(t => t.stop()); try { this.mix?.disconnect(); } catch { } this.freigegeben = true;
  }
  // Zwischenstand bzw. Endstand des Berichts neben dem Video sichern
  async bericht(data, fertig) { this.kopf.bericht = data; if (fertig) this.kopf.status = 'fertig'; try { await kopfSpeichern(this.kopf); } catch { } }
  info() {
    const t = this.teile, sum = t.reduce((s, x) => s + x.groesse_bytes, 0), d = t.reduce((s, x) => s + x.dauer_s, 0);
    return { art: this.art, ...(this.grund ? { rueckfall_grund: this.grund } : {}), start_utc_ms: this.id, mikro_geraet: this.mikroName, mikro_einstellungen: this.mikroWerte, bild: this.cv && this.art !== 'nur ton' ? this.cv.width + 'x' + this.cv.height : null,
      bilder_pro_s_soll: this.art === 'nur ton' ? null : this.fps, bilder_einzeln: !!this.einzeln, bilder_gezaehlt: !!this.zaehlt, daten_je_s: this.sliceOk,
      format_wechsel: this.formatListe || [], neustarts: this.neustarts, ...(this.gesenktListe ? { gesenkt: this.gesenkt, gesenkt_liste: this.gesenktListe } : {}),
      bitrate_soll_kbit_s: ((this.art === 'nur ton' ? 0 : STUFEN[this.stufe].bit) + BIT_TON) / 1000, bitrate_ist_kbit_s: d ? Math.round(sum * 8 / d / 1000) : null, gesamtgroesse_bytes: sum,
      teilstuecke: benennen(t, this.kennung).map(({ id, blob, ...x }) => x), ...(this.verworfen ? { verworfene_teile: this.verworfen } : {}), mikro_stumm: this.stummListe || [], freigegeben: !!this.freigegeben, meldungen: this.fehler };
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
