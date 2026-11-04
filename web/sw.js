// Service worker de Radar.
// - Interfaz: siempre de la red y revalidada (cache: 'no-cache'), así nunca se queda una versión vieja;
//   la copia guardada solo se usa sin conexión.
// - /api/*: siempre en vivo. Solo /api/estado guarda una copia (como mucho cada 30 s) para abrir sin conexión;
//   esa copia se marca con la cabecera X-Radar-Copia para que el panel avise de que no es en vivo.
const VERSION = 'radar-v3';
const BASE = ['/', '/estilos.css', '/app.js', '/manifest.webmanifest',
  '/iconos/icono-192.png', '/iconos/icono-512.png', '/iconos/radar.svg', '/iconos/favicon-32.png'];
const ESTADO = '/api/estado';
let ultimaCopia = 0;

self.addEventListener('install', (ev) => {
  // Archivo por archivo: si falta uno (por ejemplo, un ícono que se está cambiando), el resto se guarda igual.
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
  ev.respondWith(url.pathname.startsWith('/api/') ? api(req, url) : interfaz(req));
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

async function interfaz(req) {
  try {
    const r = await fetch(req, { cache: 'no-cache' });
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
