// Auftrag 2c Punkt 9: Kommt das Kamerabild quer an? Am 21.12. lieferte die Kamera 720x1280 mit der Halle als Streifen zwischen schwarzen Balken.
export const LAGE_TEXT = 'Handy quer halten';
const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), x = c.getContext('2d', { willReadFrequently: true });
export const seiteQuer = () => { const a = screen.orientation?.type; return a ? a.startsWith('landscape') : typeof window.orientation === 'number' ? Math.abs(window.orientation) === 90 : innerWidth > innerHeight; };
// Anteil schwarzer Zeilen oben und unten (Balken); erst ab 10 % oben UND unten
function balken(v) { x.drawImage(v, 0, 0, 32, 32); const d = x.getImageData(0, 0, 32, 32).data, dunkel = y => { for (let i = 0; i < 32; i++) { const p = (y * 32 + i) * 4; if (d[p] + d[p + 1] + d[p + 2] > 24) return false; } return true; }; let o = 0, u = 0; while (o < 32 && dunkel(o)) o++; if (o === 32) return 0; while (dunkel(31 - u)) u++; return o >= 3 && u >= 3 ? (o + u) / 32 : 0; }
// alle 0,5 s aufrufen. neuStart: das Handy ist quer, das Bild aber hochkant -> Kamera einmal neu öffnen. hinweis: Bild ist seit 1,5 s hochkant
export class Lage {
  constructor() { this.seit = null; this.neu = 0; this.liste = []; this.vor = ''; this.hinweis = false; }
  pruefe(v) {
    const W = v.videoWidth, H = v.videoHeight, w = performance.now(); if (!W) return { hinweis: this.hinweis, neuStart: false };
    const hoch = H > W, b = hoch ? +balken(v).toFixed(2) : 0, quer = seiteQuer(), k = W + 'x' + H + (quer ? ' Seite quer' : ' Seite hochkant') + (b ? ' Balken' : '');
    if (k !== this.vor) { this.vor = k; if (this.liste.length < 50) this.liste.push({ utc_ms: Date.now(), breite: W, hoehe: H, seite: quer ? 'quer' : 'hochkant', balken: b }); }
    if (!hoch) { this.seit = null; this.hinweis = false; return { hinweis: false, neuStart: false }; }
    this.seit ??= w; const lang = w - this.seit > 1500; this.hinweis = lang; let neuStart = false;
    if (lang && (quer || b) && this.neu < 1) { this.neu++; neuStart = true; } return { hinweis: lang, neuStart };
  }
  bericht() { return { wechsel: this.liste, neu_geoeffnet: this.neu, hochkant_am_ende: this.hinweis }; }
}
