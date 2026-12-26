// versione: 7416ff068e2a
// Copia locale completa dell'app. Una versione nuova sostituisce la vecchia solo se è arrivata tutta e
// intatta: un sito spento o una rete scarsa non toccano la copia già salvata.
importScripts('elenco.js');
const PREFISSO = 'confini-', CACHE = PREFISSO + self.ELENCO.versione;
const url = f => new URL(f, self.registration.scope).href;
const TIPI = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png',
  webmanifest: 'application/manifest+json', dat: 'application/octet-stream' };

async function impronta(buf) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function prepara() {
  const cache = await caches.open(CACHE);
  const vecchie = (await caches.keys()).filter(n => n.startsWith(PREFISSO) && n !== CACHE);
  for (const [file, atteso] of Object.entries(self.ELENCO.file)) {
    if (await cache.match(url(file))) continue;
    let buf = null;
    for (const n of vecchie) {
      const r = await (await caches.open(n)).match(url(file)), b = r && await r.arrayBuffer();
      if (b && await impronta(b) === atteso) { buf = b; break; }
    }
    if (!buf) {
      const r = await fetch(url(file), { cache: 'no-store' });
      if (!r.ok) throw Error(`${file}: risposta ${r.status}`);
      buf = await r.arrayBuffer();
      if (await impronta(buf) !== atteso) throw Error(`${file}: contenuto diverso dall'elenco`);
    }
    await cache.put(url(file), new Response(buf, { headers: { 'Content-Type': TIPI[file.split('.').pop()] } }));
  }
  // Per ultimo: la sua presenza indica che la copia è completa.
  await cache.put(url('elenco.js'), new Response('self.ELENCO=' + JSON.stringify(self.ELENCO), { headers: { 'Content-Type': TIPI.js } }));
}

self.addEventListener('install', e => e.waitUntil(prepara()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith(PREFISSO) && n !== CACHE) await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener('message', e => {
  if (e.data === 'attiva') self.skipWaiting();
  if (e.data === 'ripara') e.waitUntil(prepara().then(() => e.ports[0].postMessage('ok'), x => e.ports[0].postMessage(String(x))));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = r.url.split(/[?#]/)[0];
  if (r.method !== 'GET' || !u.startsWith(self.registration.scope)) return;
  const chiave = r.mode === 'navigate' ? url('index.html') : u;
  e.respondWith(caches.open(CACHE).then(c => c.match(chiave)).then(x => x || fetch(r)));
});
