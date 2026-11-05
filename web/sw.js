// Service worker de Radar (web pública). Se actualiza solo: cada despliegue cambia VERSION, así que el
// navegador instala el nuevo, que entra al momento (skipWaiting + clients.claim) y app.js recarga la página.
// - HTML, JS y CSS: primero la red; la copia guardada solo se usa sin conexión. El JS y el CSS llevan un hash
//   en el nombre (/assets/), así que la caché HTTP de un año los sirve sin volver a descargarlos.
// - /fuentes/: llevan la versión en el nombre y nunca cambian, así que salen de la copia guardada.
// - /api/*: siempre en vivo. Solo /api/estado guarda una copia (como mucho cada 30 s) para abrir sin conexión;
//   esa copia se marca con la cabecera X-Radar-Copia para que la web avise de que no es en vivo.
// scripts/build.mjs pone en VERSION y en BASE los nombres con hash de cada despliegue.
const VERSION = 'radar-dev';
const BASE = ['/', '/estilos.css', '/app.js', '/manifest.webmanifest', '/favicon.ico', '/iconos/marca-52.webp',
  '/iconos/icono-192.png', '/fuentes/inter-v20.woff2', '/fuentes/jetbrains-mono-v24.woff2'];
const ESTADO = '/api/estado';
let ultimaCopia = 0;

self.addEventListener('install', (ev) => {
  // Archivo por archivo: si falta uno, el resto se guarda igual.
  ev.waitUntil(caches.open(VERSION)
    .then((c) => Promise.all(BASE.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => null))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys()
    .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) ev.respondWith(api(req, url));
  else if (url.pathname.startsWith('/fuentes/')) ev.respondWith(fijo(req));
  else ev.respondWith(interfaz(req));
});

async function api(req, url) {
  try {
    const r = await fetch(req);
    if (r.ok && url.pathname === ESTADO && Date.now() - ultimaCopia > 30000) {
      ultimaCopia = Date.now();
      const copia = r.clone();
      caches.open(VERSION).then((c) => c.put(ESTADO, copia)).catch(() => {});
    }
    return r;
  } catch (e) {
    if (url.pathname === ESTADO) {
      const guardada = await caches.match(ESTADO);
      if (guardada) {
        const cabeceras = new Headers(guardada.headers);
        cabeceras.set('X-Radar-Copia', '1');
        return new Response(guardada.body, { status: 200, headers: cabeceras });
      }
    }
    return Response.error();
  }
}

async function fijo(req) {
  const guardada = await caches.match(req);
  if (guardada) return guardada;
  const r = await fetch(req);
  if (r.ok) {
    const copia = r.clone();
    caches.open(VERSION).then((c) => c.put(req, copia)).catch(() => {});
  }
  return r;
}

async function interfaz(req) {
  try {
    // Lo que lleva hash no cambia nunca: basta la caché HTTP. El resto se revalida con el servidor.
    const r = await fetch(req, new URL(req.url).pathname.startsWith('/assets/') ? {} : { cache: 'no-cache' });
    if (r.ok && r.type === 'basic') {
      const copia = r.clone();
      caches.open(VERSION).then((c) => c.put(req, copia)).catch(() => {});
    }
    return r;
  } catch (e) {
    const guardada = await caches.match(req, { ignoreSearch: true });
    if (guardada) return guardada;
    if (req.mode === 'navigate') {
      const inicio = await caches.match('/');
      if (inicio) return inicio;
    }
    return Response.error();
  }
}
