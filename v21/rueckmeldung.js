// v2.2.0: Rückmeldung nach dem Ritt sprechen. Kopfhörer-Mikro zuerst; kommt dort kein Ton, weiter mit dem iPhone-Mikro.
// Es wird nichts gesendet: Die Tonaufnahme geht nur über "Einheit senden" mit dem Bericht hinaus.
export const RM = { MAX_S: 300, NULL_S: 2, LEISE_S: 8, WEG_S: 10, PEGEL: 0.012 }; // digitale Stille, kein Sprechpegel am Anfang, Ton später weg; Spitzenwert ab dem es als Sprechen gilt
export const INTERN = /iphone|ipad|eingebaut|integriert|built-?in|internal|interne?s? mikro/i, KOPFHOERER = /bluetooth|airpods|beats|jbl|headset|kopfh|hands-?free|buds|bose|sony|wh-|wf-/i;
const TYPEN = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'], mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const ROH = { echoCancellation: false, noiseSuppression: true, autoGainControl: true };

export class Rueckmeldung {
  // el: Kasten in der Seite, gum: getUserMedia mit Buchführung, tonArt: Audio-Sitzung des iPhones, fertig(x): Ergebnis {blob, typ, start_ms, dauer_s, ...}
  constructor({ el, actx, gum, tonArt, fertig }) {
    Object.assign(this, { el, actx, gum, tonArt, fertig, laeuft: false, tot: false });
    el.innerHTML = '<button class="main rm-an">Rückmeldung sprechen</button><div class="rm-lauf" hidden><div class="rm-t"></div><div class="rm-p" role="meter" aria-label="Pegel" aria-valuemin="0" aria-valuemax="100"><i></i></div><button class="main rm-aus">Fertig</button></div><div class="rm-h" role="status"></div><audio controls hidden></audio>';
    const q = s => el.querySelector(s); this.q = q; q('.rm-an').onclick = () => this.start(); q('.rm-aus').onclick = () => this.stopp();
    this.weg = () => { if (document.hidden && this.laeuft) this.stopp('Seite nicht sichtbar'); }; document.addEventListener('visibilitychange', this.weg);
  }
  hinweis(t) { this.q('.rm-h').textContent = t; }
  // Kopfhörer-Mikro suchen: Namen gibt es erst nach der Freigabe, deshalb zuerst das Standard-Mikro öffnen
  async oeffnen(intern) {
    const passt = l => intern ? INTERN.test(l) : KOPFHOERER.test(l); let st = await this.gum({ audio: ROH }); const name = () => st.getAudioTracks()[0]?.label || '';
    if (passt(name())) return st;
    const L = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'), d = L.find(d => passt(d.label));
    if (d) { st.getTracks().forEach(t => t.stop()); try { st = await this.gum({ audio: { ...ROH, deviceId: { exact: d.deviceId } } }); } catch { st = await this.gum({ audio: ROH }); } }
    return st;
  }
  anschliessen(st) {
    this.quelle?.disconnect(); this.st?.getTracks().forEach(t => t.stop()); this.st = st; this.spur = st.getAudioTracks()[0]; this.quelle = this.actx.createMediaStreamSource(st); this.quelle.connect(this.ziel); this.quelle.connect(this.mess);
    this.ab = performance.now(); this.nullAb = null; this.gehoert = false; this.mikro.push(this.spur.label || 'unbekannt');
  }
  async start() {
    if (this.laeuft || this.startet) return; this.startet = true; this.q('.rm-an').disabled = true; this.hinweis('Mikro wird geöffnet …');
    try {
      if (!window.MediaRecorder) throw new Error('Dieser Browser kann nicht aufnehmen');
      this.actx ||= new (window.AudioContext || window.webkitAudioContext)(); this.tonArt('play-and-record'); await Promise.race([this.actx.resume(), new Promise(r => setTimeout(r, 1500))]);
      this.ziel = this.actx.createMediaStreamDestination(); this.mess = this.actx.createAnalyser(); this.mess.fftSize = 2048; this.buf = new Float32Array(2048); this.mikro = []; this.gewechselt = null; this.max = 0;
      const st = await this.oeffnen(false); if (this.tot) { st.getTracks().forEach(t => t.stop()); return; } this.anschliessen(st);
      const typ = TYPEN.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || '', R = this.rec = new MediaRecorder(this.ziel.stream, { audioBitsPerSecond: 64000, ...(typ ? { mimeType: typ } : {}) }), daten = [];
      R.ondataavailable = e => { if (e.data?.size) daten.push(e.data); }; R.onstop = () => this.ende(daten, R.mimeType || typ); R.onerror = () => this.stopp('Aufnahmefehler');
      this.t0 = performance.now(); this.start_ms = Date.now(); R.start(1000); this.laeuft = true; this.wach = await navigator.wakeLock?.request('screen').catch(() => null);
      this.q('.rm-lauf').hidden = false; this.q('.rm-an').hidden = true; this.q('audio').hidden = true;
      this.hinweis(KOPFHOERER.test(this.mikro[0]) ? 'Kopfhörer-Mikro. Bitte sprechen.' : INTERN.test(this.mikro[0]) ? 'Kein Kopfhörer-Mikro gefunden: iPhone-Mikro. Bitte nah am Handy sprechen.' : 'Mikro: ' + this.mikro[0]);
      this.uhr = setInterval(() => this.takt(), 100);
    } catch (e) { this.aufraeumen(); this.hinweis('Mikro geht nicht: ' + (e.name === 'NotAllowedError' ? 'nicht erlaubt (Einstellungen, Safari, Mikrofon)' : e.message || e.name)); }
    finally { this.startet = false; this.q('.rm-an').disabled = false; }
  }
  takt() {
    if (!this.laeuft) return; const w = performance.now(), d = (w - this.t0) / 1000; this.mess.getFloatTimeDomainData(this.buf); let m = 0; for (const v of this.buf) m = Math.max(m, Math.abs(v)); this.max = Math.max(this.max, m);
    const p = m > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 + 20 * Math.log10(m) / 60)))) : 0; this.q('.rm-p i').style.width = p + '%'; this.q('.rm-p').setAttribute('aria-valuenow', p); this.q('.rm-t').textContent = '● ' + mmss(d) + ' von ' + mmss(RM.MAX_S);
    if (d >= RM.MAX_S) return this.stopp('5 Minuten erreicht');
    if (m >= RM.PEGEL) this.gehoert = true; if (m < 1e-4) this.nullAb ??= w; else this.nullAb = null;
    const still = this.nullAb === null ? 0 : (w - this.nullAb) / 1000, tot = this.spur.readyState === 'ended';
    if (tot || still >= (this.gehoert ? RM.WEG_S : RM.NULL_S) || (!this.gehoert && w - this.ab >= RM.LEISE_S * 1000)) this.wechseln(tot ? 'Mikro beendet' : still ? 'kein Ton' : 'kein Sprechen zu hören');
  }
  async wechseln(grund) {
    if (this.wechselt) return; if (this.gewechselt) { if (!this.warnung) { this.warnung = true; this.hinweis('Auch am iPhone-Mikro ist nichts zu hören. Bitte näher ans Handy.'); } return; }
    this.wechselt = true; this.gewechselt = { s: +((performance.now() - this.t0) / 1000).toFixed(1), grund };
    try { const st = await this.oeffnen(true); if (!this.laeuft) st.getTracks().forEach(t => t.stop()); else { this.anschliessen(st); this.hinweis('Kopfhörer-Mikro: ' + grund + '. Jetzt iPhone-Mikro, bitte nah am Handy sprechen und von vorn beginnen.'); } }
    catch (e) { this.hinweis('Kein Ton, und das iPhone-Mikro geht nicht: ' + (e.message || e.name)); } this.wechselt = false;
  }
  stopp(grund) { if (!this.laeuft) return; this.laeuft = false; this.dauer = (performance.now() - this.t0) / 1000; this.grund = grund || null; clearInterval(this.uhr); try { this.rec.stop(); } catch { } }
  async ende(daten, typ) {
    if (this.laeuft) this.stopp('vom iPhone beendet'); const blob = new Blob(daten, { type: (typ || daten[0]?.type || '').split(';')[0] }); this.aufraeumen();
    if (blob.size < 500) { this.hinweis('Es wurde kein Ton aufgenommen. Bitte noch einmal.'); return; }
    const a = this.q('audio'); if (this.url) URL.revokeObjectURL(this.url); a.src = this.url = URL.createObjectURL(blob); a.hidden = false; this.q('.rm-an').textContent = 'Noch einmal sprechen (ersetzt die alte)';
    this.hinweis((this.grund ? this.grund + '. ' : '') + 'Rückmeldung ' + mmss(this.dauer) + ' min aufgenommen' + (this.max < RM.PEGEL ? ', aber fast kein Ton. Bitte anhören.' : '. Sie geht mit "Einheit senden" mit.'));
    await this.fertig({ blob, typ: blob.type, start_ms: this.start_ms, dauer_s: +this.dauer.toFixed(1), mikro: this.mikro, gewechselt: this.gewechselt, pegel_max: +this.max.toFixed(3) });
  }
  aufraeumen() { clearInterval(this.uhr); this.st?.getTracks().forEach(t => t.stop()); try { this.quelle?.disconnect(); } catch { } this.st = this.quelle = null; this.warnung = false; this.wach?.release?.().catch(() => { }); this.wach = null; this.tonArt('playback'); this.q('.rm-lauf').hidden = true; this.q('.rm-an').hidden = false; }
  zu() { this.tot = true; this.stopp('Seite verlassen'); document.removeEventListener('visibilitychange', this.weg); }
}
