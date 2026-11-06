// Service worker de Radar Pro (§7.2 de spec-radar-pro.md). scripts/build.mjs pone en cada despliegue VERSION
// (qué es), SERIE (cuál es más nueva: la hora del build) y ACTIVOS (los archivos con hash, las fuentes de /fuentes/
// y los iconos). Inter y JetBrains Mono van autoalojadas (D15 de spec-diseno-v3.md): sin conexión, la PWA tiene su
// letra desde la primera visita, y ya no hay caché de Google Fonts.
// - install: guarda BASE archivo por archivo (si falla uno, siguen los demás). No llama a skipWaiting(): el
//   cambio de versión lo decide la página, que manda {tipo: 'SKIP_WAITING'} (§7.3). Así una página abierta no
//   se queda sin sus módulos con hash a media sesión.
//   Excepción: si el SW activo es el de la primera web pública (radar-deploy), que no entiende mensajes, este se
//   activa solo. Esa página recarga sola al cambiar de SW (controllerchange) y abre la versión nueva, una vez.
//   El SW viejo se reconoce porque su caché no tiene la MARCA que deja este.
// - activate: borra las cachés que no son VERSION (también la radar-fuentes-v1 de Google Fonts de antes) y toma el
//   control de las páginas abiertas.
// - message: SKIP_WAITING y VERSION (responde {version, serie} por el MessageChannel).
// - fetch, en este orden (los números de la tabla de §7.2; el 2, Google Fonts, ya no existe): (1) lo que no es GET
//   pasa; (3) otro origen pasa; (4) /version.json siempre de la red; (5) /api/estado de la red con 4 s de límite y,
//   si no, la copia; (6) el resto de /api/ pasa; (7) /assets/, /fuentes/ e /iconos/ de la caché primero (la suya y,
//   si no está, la de otra versión); (8) el resto, de la red con 3 s de límite y, si no, la copia. En (5) y (8) la red
//   sigue por detrás para renovar la copia, pero en (8) un HTML de otra versión no pisa la copia (PWA4: sin conexión,
//   la portada nueva enlazaría módulos con hash que esta caché no tiene y la PWA abriría vacía).
const VERSION = 'radar-dev';
const SERIE = 0;
const ACTIVOS = [];
const MARCA = '/__radar-pro';
const BASE = ['/', '/manifest.webmanifest', '/favicon.ico', ...ACTIVOS];
const ESTADO = '/api/estado';
const LIMITE_HTML_MS = 3000;
const LIMITE_ESTADO_MS = 4000;
const COPIA_CADA_MS = 30000;
// La copia guardada ya está descomprimida, y un ETag la haría pasar por vigente (§5.8 de la v2).
const QUITAR = ['ETag', 'Content-Encoding', 'Content-Length'];
let ultimaCopia = 0;

self.addEventListener('install', (ev) => {
  ev.waitUntil((async () => {
    let heredado;
    try {
      heredado = Boolean(self.registration.active) && !(await caches.match(MARCA));
    } catch {
      heredado = Boolean(self.registration.active);
    }
    try {
      const cache = await caches.open(VERSION);
      await Promise.all(BASE.map((u) => guardarBase(cache, u)));
      await cache.put(MARCA, new Response(String(SERIE)));
      if (!heredado) await heredarCopiaEstado(cache);
    } catch { /* sin caché: la web funciona igual, solo que sin copia para abrir sin conexión */ }
    if (heredado) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys()
    .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .catch(() => null)
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (ev) => {
  const datos = ev.data && typeof ev.data === 'object' ? ev.data : {};
  if (datos.tipo === 'SKIP_WAITING') {
    ev.waitUntil(self.skipWaiting());
  } else if (datos.tipo === 'VERSION') {
    const respuesta = { version: VERSION, serie: SERIE };
    if (ev.ports && ev.ports[0]) ev.ports[0].postMessage(respuesta);
    else if (ev.source && typeof ev.source.postMessage === 'function') ev.source.postMessage({ tipo: 'VERSION', ...respuesta });
  }
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;                                                        // 1
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;                // petición interna del navegador
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;                                         // 3: Jupiter, Binance…
  if (url.pathname === '/version.json') { ev.respondWith(fetch(req, { cache: 'no-store' })); return; }   // 4
  if (url.pathname === ESTADO) { ev.respondWith(estado(ev, req)); return; }                // 5
  if (url.pathname.startsWith('/api/')) return;                                            // 6: nunca se guardan
  if (/^\/(assets|fuentes|iconos)\//.test(url.pathname)) { ev.respondWith(fijo(ev, req)); return; }  // 7
  ev.respondWith(interfaz(ev, req, url));                                                  // 8
});

// ------------------------------------------------------------------ install
async function guardarBase(cache, u) {
  try {
    if (u.startsWith('/assets/') || u.startsWith('/fuentes/')) {
      // Llevan el hash (o la versión de la letra) en el nombre: si una versión anterior ya lo tiene, se copia sin
      // volver a bajarlo.
      const anterior = await caches.match(u, { ignoreVary: true });
      if (anterior) { await cache.put(u, anterior); return; }
      const r = await fetch(u);
      if (r.ok) await cache.put(u, r);
      return;
    }
    const r = await fetch(u, { cache: 'no-cache' });
    if (r.ok && !r.redirected) await cache.put(u, r);
  } catch { /* si falla uno, siguen los demás */ }
}

// La copia de /api/estado pasa a la caché nueva: así, tras actualizar, Radar sigue abriendo sin conexión.
async function heredarCopiaEstado(cache) {
  if (await cache.match(ESTADO)) return;
  const anterior = await caches.match(ESTADO, { ignoreVary: true });
  if (anterior) await cache.put(ESTADO, anterior);
}

// ------------------------------------------------------------------ utilidades
// Espera a la promesa como mucho ms: {respuesta}, {error} o {} si se acabó el tiempo (la promesa sigue).
function carrera(promesa, ms) {
  return new Promise((resolver) => {
    const t = setTimeout(() => resolver({}), ms);
    promesa.then((respuesta) => { clearTimeout(t); resolver({ respuesta }); },
      (error) => { clearTimeout(t); resolver({ error: error || new Error('sin red') }); });
  });
}

// Una promesa para ev.waitUntil() que se resuelve cuando termina lo que se haga por detrás.
function porDetras(ev) {
  let terminar;
  const promesa = new Promise((resolver) => { terminar = resolver; });
  ev.waitUntil(promesa);
  return (trabajo) => terminar(trabajo ? Promise.resolve(trabajo).catch(() => {}) : undefined);
}

async function deLaCopia(clave) {
  try {
    const cache = await caches.open(VERSION);
    return (await cache.match(clave, { ignoreVary: true })) || null;
  } catch {
    return null;
  }
}

// En cualquier caché de Radar (la de otra versión, por ejemplo la de un SW nuevo que espera).
async function deOtraCopia(req) {
  try {
    return (await caches.match(req, { ignoreVary: true })) || null;
  } catch {
    return null;
  }
}

// La versión de una portada (<meta name="radar-version" content="…">), o null si no la lleva.
function versionDe(html) {
  const meta = /<meta\s[^>]*name=["']radar-version["'][^>]*>/i.exec(html);
  const m = meta && /\scontent=["']([^"']*)["']/i.exec(meta[0]);
  return m ? m[1] : null;
}

function sinTransporte(cabeceras) {
  const cab = new Headers(cabeceras);
  for (const k of QUITAR) cab.delete(k);
  return cab;
}

// ------------------------------------------------------------------ 5: /api/estado
// Red primero con 4 s de límite. Si la red tarda más, la copia (y la red sigue por detrás para renovarla); sin
// copia, se espera a la red. Sin red, la copia. Un 200 se guarda como copia, como mucho cada 30 s.
function estado(ev, req) {
  const terminar = porDetras(ev);
  const red = fetch(req).then((r) => {
    if (r.status === 200 && !r.headers.has('X-Radar-Copia') && Date.now() - ultimaCopia >= COPIA_CADA_MS) {
      ultimaCopia = Date.now();
      terminar(guardarCopia(r.clone()));
    } else {
      terminar();
    }
    return r;
  }, (e) => { terminar(); throw e; });
  return (async () => {
    const primero = await carrera(red, LIMITE_ESTADO_MS);
    if (primero.respuesta) return primero.respuesta;
    const copia = await copiaEstado();
    if (copia) return copia;
    if (primero.error) return Response.error();
    try { return await red; } catch { return Response.error(); }
  })();
}

async function guardarCopia(r) {
  try {
    const texto = await r.text();
    if (!texto.includes('"generado"')) return; // un «{}» o un error no pisan una copia buena
    const cache = await caches.open(VERSION);
    await cache.put(ESTADO, new Response(texto, { status: 200, headers: sinTransporte(r.headers) }));
  } catch { /* sin copia: la próxima, dentro de 30 s */ }
}

async function copiaEstado() {
  const guardada = await deLaCopia(ESTADO);
  if (!guardada) return null;
  try {
    const cab = sinTransporte(guardada.headers);
    cab.set('X-Radar-Copia', '1');
    cab.set('Cache-Control', 'no-store');
    return new Response(await guardada.blob(), { status: 200, headers: cab });
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ 7: con hash o que no cambian
async function fijo(ev, req) {
  const guardada = (await deLaCopia(req)) || (await deOtraCopia(req));
  if (guardada) return guardada;
  const r = await fetch(req);
  if (r.ok && r.type === 'basic' && !r.redirected) {
    const copia = r.clone();
    ev.waitUntil(caches.open(VERSION).then((c) => c.put(req, copia)).catch(() => {}));
  }
  return r;
}

// ------------------------------------------------------------------ 8: interfaz (HTML y el resto)
// Red revalidada con 3 s de límite; después, la copia (y la red sigue por detrás para renovarla). Sin copia, se
// espera a la red; sin red, una navegación abre la portada guardada. La consulta (?demo=1…) no cambia el
// archivo, así que se guarda una sola copia por ruta.
function interfaz(ev, req, url) {
  const clave = url.origin + url.pathname;
  const terminar = porDetras(ev);
  const red = fetch(req, { cache: 'no-cache' }).then((r) => {
    if (r.ok && r.type === 'basic' && !r.redirected) {
      terminar(guardarInterfaz(clave, r.clone()));
    } else {
      terminar();
    }
    return r;
  }, (e) => { terminar(); throw e; });
  return (async () => {
    const primero = await carrera(red, LIMITE_HTML_MS);
    if (primero.respuesta) return primero.respuesta;
    const copia = await deLaCopia(clave);
    if (copia) return copia;
    if (!primero.error) {
      try { return await red; } catch { /* sin red: la portada */ }
    }
    if (req.mode === 'navigate') {
      const inicio = await deLaCopia('/');
      if (inicio) return inicio;
    }
    return Response.error();
  })();
}

// La copia de una página de la interfaz. Un HTML de otra versión (la portada de un despliegue posterior que llega
// por detrás) se le da a la página, pero no se guarda: la guarda el SW de su versión al instalarse (PWA4).
async function guardarInterfaz(clave, r) {
  try {
    const cache = await caches.open(VERSION);
    if (!/text\/html/i.test(r.headers.get('Content-Type') || '')) {
      await cache.put(clave, r);
      return;
    }
    const texto = await r.text();
    const version = versionDe(texto);
    if (version !== null && version !== VERSION) return;
    await cache.put(clave, new Response(texto, { status: r.status, statusText: r.statusText, headers: sinTransporte(r.headers) }));
  } catch { /* sin copia: la próxima vez */ }
}
