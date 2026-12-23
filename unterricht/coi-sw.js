// v2.0.14: Service Worker nur für unterricht/. Er setzt die Header COOP/COEP, die GitHub Pages nicht setzen kann.
// Damit ist die Seite "cross-origin isolated" und die Erkennung darf mehrere Rechenkerne nutzen (Bildrate).
// Es wird nichts zwischengespeichert: jede Anfrage geht wie bisher ins Netz. Abschalten: Seite mit ?threads=0 öffnen.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.cache === 'only-if-cached' && r.mode !== 'same-origin') return;
  e.respondWith(fetch(r).then(res => {
    if (res.status === 0 || res.type === 'opaque' || res.type === 'opaqueredirect') return res;
    const h = new Headers(res.headers);
    h.set('Cross-Origin-Embedder-Policy', 'require-corp');
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    if (!h.has('Cross-Origin-Resource-Policy')) h.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  }));
});
