// web/sw.js (§7.2 de spec-radar-pro.md) en un contexto vm con caches, fetch y self falsos, sin navegador ni red.
// install sin skipWaiting (salvo que el SW activo sea el de la v1), activate, los mensajes SKIP_WAITING y VERSION
// y la tabla de fetch, con los tiempos límite acortados (3 s → 40 ms y 4 s → 50 ms) para no esperar.
// La letra va en /fuentes/ (D15 de spec-diseno-v3.md): se guarda al instalar y Google Fonts ya no tiene caché.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const FUENTE = await readFile(path.join(RAIZ, 'web', 'sw.js'), 'utf8');
const ORIGEN = 'https://radar-memecoins.vercel.app';
const ACTIVO = '/assets/app.abc1234567.js';
const LETRAS = ['/fuentes/inter-v20.woff2', '/fuentes/jetbrains-mono-v24.woff2'];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const abs = (u) => new URL(typeof u === 'string' ? u : u.url, ORIGEN).href;

class CacheFalsa {
  constructor() { this.m = new Map(); }
  async match(req) { const r = this.m.get(abs(req)); return r ? r.clone() : undefined; }
  async put(req, res) {
    this.m.set(abs(req), new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers }));
  }
  async keys() { return [...this.m.keys()]; }
}

function entorno({ activo = false, red = async () => new Response('ok') } = {}) {
  const almacen = new Map();
  const caches = {
    async open(n) { if (!almacen.has(n)) almacen.set(n, new CacheFalsa()); return almacen.get(n); },
    async keys() { return [...almacen.keys()]; },
    async delete(n) { return almacen.delete(n); },
    async match(req) {
      for (const c of almacen.values()) { const r = await c.match(req); if (r) return r; }
      return undefined;
    },
  };
  const oyentes = {};
  const cuenta = { skipWaiting: 0, claim: 0 };
  const pedidas = [];
  const contexto = {
    caches, Response, Request, Headers, URL, setTimeout, clearTimeout, console,
    // Como en el navegador: lo que llega de la red es «basic» (mismo origen) o «cors».
    fetch: async (entrada, init) => {
      const url = abs(entrada);
      pedidas.push({ url, init });
      const r = await red(url, init);
      if (r.type === 'default') Object.defineProperty(r, 'type', { value: new URL(url).origin === ORIGEN ? 'basic' : 'cors' });
      return r;
    },
    self: {
      addEventListener: (tipo, f) => { oyentes[tipo] = f; },
      registration: { active: activo ? { state: 'activated' } : null },
      skipWaiting: async () => { cuenta.skipWaiting++; },
      clients: { claim: async () => { cuenta.claim++; } },
      location: new URL(`${ORIGEN}/sw.js`),
    },
  };
  const codigo = FUENTE
    .replace("const VERSION = 'radar-dev';", "const VERSION = 'radar-nueva';")
    .replace('const SERIE = 0;', 'const SERIE = 1793750000;')
    .replace('const ACTIVOS = [];', `const ACTIVOS = ${JSON.stringify([ACTIVO, ...LETRAS, '/iconos/i.png'])};`)
    .replace('const LIMITE_HTML_MS = 3000;', 'const LIMITE_HTML_MS = 40;')
    .replace('const LIMITE_ESTADO_MS = 4000;', 'const LIMITE_ESTADO_MS = 50;');
  vm.createContext(contexto);
  vm.runInContext(codigo, contexto, { filename: 'sw.js' });

  const disparar = (tipo, datos = {}) => {
    const esperas = [];
    let respuesta = null;
    const ev = { ...datos, waitUntil: (p) => esperas.push(Promise.resolve(p)), respondWith: (p) => { respuesta = Promise.resolve(p); } };
    oyentes[tipo](ev);
    return { esperas, respondio: () => respuesta !== null, respuesta: () => respuesta, fin: () => Promise.all(esperas) };
  };
  const peticion = (ruta, { method = 'GET', mode = 'cors', cache = 'default' } = {}) => ({ url: abs(ruta), method, mode, cache, headers: new Headers() });
  const pedir = (ruta, op) => disparar('fetch', { request: peticion(ruta, op) });
  const guardar = async (nombre, ruta, cuerpo, cabeceras = {}) => (await caches.open(nombre)).put(ruta, new Response(cuerpo, { headers: cabeceras }));
  const enCache = async (nombre, ruta) => almacen.get(nombre)?.match(ruta);
  return { caches, almacen, cuenta, pedidas, disparar, pedir, guardar, enCache, oyentes };
}

const MARCA = '/__radar-pro';

test('los tiempos límite y la cadencia de la copia son los de §7.2', () => {
  assert.match(FUENTE, /const LIMITE_HTML_MS = 3000;/);
  assert.match(FUENTE, /const LIMITE_ESTADO_MS = 4000;/);
  assert.match(FUENTE, /const COPIA_CADA_MS = 30000;/);
  assert.ok(!/fonts\.(googleapis|gstatic)\.com|FUENTES/.test(FUENTE), 'sin la rama ni la caché de Google Fonts (D15)');
  assert.ok(!/skipWaiting\(\)\)\s*\);?\s*\}\);/.test(FUENTE), 'install no termina con skipWaiting como la v1');
});

describe('install', () => {
  test('sin SW activo: guarda BASE y la marca, y no llama a skipWaiting', async () => {
    const e = entorno();
    await e.disparar('install').fin();
    for (const ruta of ['/', '/manifest.webmanifest', '/favicon.ico', ACTIVO, ...LETRAS, '/iconos/i.png', MARCA]) {
      assert.ok(await e.enCache('radar-nueva', ruta), ruta);
    }
    assert.equal(e.cuenta.skipWaiting, 0);
    assert.equal(e.pedidas.find((p) => p.url === `${ORIGEN}/`).init.cache, 'no-cache');
    assert.equal(e.pedidas.find((p) => p.url === `${ORIGEN}${ACTIVO}`).init, undefined, 'lo que lleva hash usa la caché HTTP');
    assert.equal(e.pedidas.find((p) => p.url === `${ORIGEN}${LETRAS[0]}`).init, undefined, 'la letra también');
  });

  test('con el SW de la v1 activo (su caché no tiene la marca): skipWaiting para que la página v1 recargue', async () => {
    const e = entorno({ activo: true });
    await e.guardar('radar-0123456789', '/', 'portada v1');
    await e.guardar('radar-0123456789', '/api/estado', '{"generado":1,"v1":true}');
    await e.disparar('install').fin();
    assert.equal(e.cuenta.skipWaiting, 1);
    assert.equal(await e.enCache('radar-nueva', '/api/estado'), undefined, 'la copia de la v1 no se hereda');
  });

  test('con un SW de Radar Pro activo: espera (lo decide la página), hereda la copia de /api/estado y reutiliza los assets', async () => {
    const e = entorno({ activo: true });
    await e.guardar('radar-vieja', MARCA, '1793740000');
    await e.guardar('radar-vieja', ACTIVO, 'asset ya guardado');
    await e.guardar('radar-vieja', LETRAS[1], 'letra ya guardada');
    await e.guardar('radar-vieja', '/api/estado', '{"generado":5}');
    await e.disparar('install').fin();
    assert.equal(e.cuenta.skipWaiting, 0);
    assert.equal(await (await e.enCache('radar-nueva', ACTIVO)).text(), 'asset ya guardado');
    assert.ok(!e.pedidas.some((p) => p.url === `${ORIGEN}${ACTIVO}`), 'no se vuelve a bajar');
    assert.equal(await (await e.enCache('radar-nueva', LETRAS[1])).text(), 'letra ya guardada');
    assert.ok(!e.pedidas.some((p) => p.url === `${ORIGEN}${LETRAS[1]}`), 'la letra tampoco');
    assert.equal(await (await e.enCache('radar-nueva', '/api/estado')).text(), '{"generado":5}');
  });

  test('si un archivo falla, los demás se guardan igual', async () => {
    const e = entorno({ red: async (url) => (url.endsWith('/favicon.ico') ? Promise.reject(new TypeError('sin red')) : new Response('x')) });
    await e.disparar('install').fin();
    assert.equal(await e.enCache('radar-nueva', '/favicon.ico'), undefined);
    assert.ok(await e.enCache('radar-nueva', '/'));
    assert.ok(await e.enCache('radar-nueva', MARCA));
  });
});

test('activate borra las cachés que no son VERSION (también la de Google Fonts de antes) y toma el control', async () => {
  const e = entorno();
  for (const n of ['radar-nueva', 'radar-vieja', 'radar-fuentes-v1', 'otra']) await e.caches.open(n);
  await e.disparar('activate').fin();
  assert.deepEqual(await e.caches.keys(), ['radar-nueva']);
  assert.equal(e.cuenta.claim, 1);
});

describe('message', () => {
  test('SKIP_WAITING llama a skipWaiting', async () => {
    const e = entorno();
    const r = e.disparar('message', { data: { tipo: 'SKIP_WAITING' } });
    await r.fin();
    assert.equal(e.cuenta.skipWaiting, 1);
  });

  test('VERSION responde {version, serie} por el MessageChannel (o al remitente)', () => {
    const e = entorno();
    let recibido = null;
    e.disparar('message', { data: { tipo: 'VERSION' }, ports: [{ postMessage: (m) => { recibido = m; } }] });
    assert.deepEqual({ ...recibido }, { version: 'radar-nueva', serie: 1793750000 });
    e.disparar('message', { data: { tipo: 'VERSION' }, ports: [], source: { postMessage: (m) => { recibido = m; } } });
    assert.deepEqual({ ...recibido }, { tipo: 'VERSION', version: 'radar-nueva', serie: 1793750000 });
    e.disparar('message', { data: 'basura' }); // no rompe
  });
});

describe('fetch: qué pasa sin tocar', () => {
  test('no GET, otros orígenes, /api/* salvo /api/estado y las peticiones internas del navegador', () => {
    const e = entorno();
    assert.ok(!e.pedir('/api/seguir', { method: 'POST' }).respondio());
    assert.ok(!e.pedir('https://lite-api.jup.ag/price/v3?ids=x').respondio());
    assert.ok(!e.pedir('https://api.binance.com/api/v3/ticker/price').respondio());
    assert.ok(!e.pedir('/api/precios?ids=a,b').respondio());
    assert.ok(!e.pedir('/api/logo?u=x&f=y&i=z').respondio());
    assert.ok(!e.pedir('/x', { cache: 'only-if-cached', mode: 'no-cors' }).respondio());
    // Google Fonts ya no tiene rama propia (D15): es otro origen más.
    assert.ok(!e.pedir('https://fonts.googleapis.com/css2?family=Inter').respondio());
    assert.ok(!e.pedir('https://fonts.gstatic.com/s/inter/v20/a.woff2').respondio());
  });

  test('/version.json siempre de la red, con no-store', async () => {
    const e = entorno({ red: async () => new Response('{"version":"x"}') });
    const r = e.pedir('/version.json');
    assert.ok(r.respondio());
    assert.equal(await (await r.respuesta()).text(), '{"version":"x"}');
    assert.equal(e.pedidas[0].init.cache, 'no-store');
  });
});

describe('fetch: /api/estado', () => {
  const cabRed = { ETag: '"r-1"', 'Content-Encoding': 'gzip', 'Content-Length': '15', 'Content-Type': 'application/json' };

  test('red rápida: la respuesta de la red, y se guarda una copia sin ETag, Content-Encoding ni Content-Length', async () => {
    const e = entorno({ red: async () => new Response('{"generado":7}', { headers: cabRed }) });
    const r = e.pedir('/api/estado');
    const resp = await r.respuesta();
    assert.equal(resp.headers.get('etag'), '"r-1"');
    assert.equal(await resp.text(), '{"generado":7}');
    await r.fin();
    const copia = await e.enCache('radar-nueva', '/api/estado');
    assert.equal(await copia.text(), '{"generado":7}');
    for (const k of ['etag', 'content-encoding', 'content-length']) assert.equal(copia.headers.get(k), null, k);
    assert.equal(copia.headers.get('content-type'), 'application/json');
  });

  test('un 200 sin «generado» no pisa la copia; un 304 pasa tal cual', async () => {
    const e = entorno({ red: async () => new Response('{}') });
    await e.pedir('/api/estado').fin();
    assert.equal(await e.enCache('radar-nueva', '/api/estado'), undefined);
    const e2 = entorno({ red: async () => new Response(null, { status: 304 }) });
    assert.equal((await e2.pedir('/api/estado').respuesta()).status, 304);
  });

  test('sin red: la copia, con X-Radar-Copia: 1 y sin ETag; sin copia, error de red', async () => {
    const e = entorno({ red: async () => { throw new TypeError('sin red'); } });
    await e.guardar('radar-nueva', '/api/estado', '{"generado":3}', { 'Content-Type': 'application/json' });
    const resp = await e.pedir('/api/estado').respuesta();
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('x-radar-copia'), '1');
    assert.equal(resp.headers.get('etag'), null);
    assert.equal(resp.headers.get('cache-control'), 'no-store');
    assert.equal(await resp.text(), '{"generado":3}');
    const vacio = entorno({ red: async () => { throw new TypeError('sin red'); } });
    assert.equal((await vacio.pedir('/api/estado').respuesta()).type, 'error');
  });

  test('red lenta (más del límite): la copia enseguida, y la red sigue por detrás y renueva la copia', async () => {
    const e = entorno({ red: async () => { await espera(150); return new Response('{"generado":9}'); } });
    await e.guardar('radar-nueva', '/api/estado', '{"generado":1}');
    const r = e.pedir('/api/estado');
    const resp = await r.respuesta();
    assert.equal(resp.headers.get('x-radar-copia'), '1');
    assert.equal(await resp.text(), '{"generado":1}');
    await r.fin();
    assert.equal(await (await e.enCache('radar-nueva', '/api/estado')).text(), '{"generado":9}');
  });

  test('red lenta y sin copia: se espera a la red', async () => {
    const e = entorno({ red: async () => { await espera(120); return new Response('{"generado":2}'); } });
    const resp = await e.pedir('/api/estado').respuesta();
    assert.equal(resp.headers.get('x-radar-copia'), null);
    assert.equal(await resp.text(), '{"generado":2}');
  });
});

describe('fetch: interfaz', () => {
  test('red rápida: la respuesta revalidada (no-cache) y una sola copia por ruta, sin la consulta', async () => {
    const e = entorno({ red: async () => new Response('<html>nueva</html>') });
    const r = e.pedir('/?demo=1', { mode: 'navigate' });
    assert.equal(await (await r.respuesta()).text(), '<html>nueva</html>');
    assert.equal(e.pedidas[0].init.cache, 'no-cache');
    await r.fin();
    assert.equal(await (await e.enCache('radar-nueva', '/')).text(), '<html>nueva</html>');
    assert.equal(await e.enCache('radar-nueva', '/?demo=1'), undefined);
  });

  test('red lenta con copia: la copia enseguida y la red la renueva por detrás', async () => {
    const e = entorno({ red: async () => { await espera(120); return new Response('<html>nueva</html>'); } });
    await e.guardar('radar-nueva', '/', '<html>vieja</html>');
    const r = e.pedir('/', { mode: 'navigate' });
    assert.equal(await (await r.respuesta()).text(), '<html>vieja</html>');
    await r.fin();
    assert.equal(await (await e.enCache('radar-nueva', '/')).text(), '<html>nueva</html>');
  });

  test('sin red ni copia: una navegación abre la portada guardada; lo demás falla', async () => {
    const e = entorno({ red: async () => { throw new TypeError('sin red'); } });
    await e.guardar('radar-nueva', '/', '<html>portada</html>');
    assert.equal(await (await e.pedir('/v1/', { mode: 'navigate' }).respuesta()).text(), '<html>portada</html>');
    assert.equal((await e.pedir('/robots.txt').respuesta()).type, 'error');
  });

  test('un 404 se devuelve y no se guarda', async () => {
    const e = entorno({ red: async () => new Response('no existe', { status: 404 }) });
    const r = e.pedir('/no-existe', { mode: 'navigate' });
    assert.equal((await r.respuesta()).status, 404);
    await r.fin();
    assert.equal(await e.enCache('radar-nueva', '/no-existe'), undefined);
  });
});

describe('fetch: la portada de otra versión no pisa la copia (PWA4)', () => {
  const html = (version, texto) => `<!doctype html><html><head><meta name="radar-version" content="${version}" data-serie="1">`
    + `</head><body>${texto}<script type="module" src="/assets/app.${version}.js"></script></body></html>`;
  const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip', 'Content-Length': '99' };

  test('red lenta: sale la copia y la portada nueva que llega por detrás no la pisa', async () => {
    const e = entorno({ red: async () => { await espera(120); return new Response(html('radar-otra', 'nueva'), { headers: HTML }); } });
    await e.guardar('radar-nueva', '/', html('radar-nueva', 'vieja'), { 'Content-Type': 'text/html' });
    const r = e.pedir('/', { mode: 'navigate' });
    assert.match(await (await r.respuesta()).text(), /vieja/);
    await r.fin();
    assert.match(await (await e.enCache('radar-nueva', '/')).text(), /vieja/, 'la copia sigue siendo la de su versión');
    // Sin conexión, la portada guardada sigue enlazando un app.js que esta caché tiene.
    const sin = entorno({ red: async () => { throw new TypeError('sin red'); } });
    for (const [n, c] of e.almacen) sin.almacen.set(n, c);
    assert.match(await (await sin.pedir('/', { mode: 'navigate' }).respuesta()).text(), /app\.radar-nueva\.js/);
  });

  test('red rápida: la portada de otra versión se le da a la página, pero no se guarda', async () => {
    const e = entorno({ red: async () => new Response(html('radar-otra', 'nueva'), { headers: HTML }) });
    const r = e.pedir('/', { mode: 'navigate' });
    assert.match(await (await r.respuesta()).text(), /nueva/);
    await r.fin();
    assert.equal(await e.enCache('radar-nueva', '/'), undefined);
  });

  test('la portada de su versión (o un HTML sin la meta) sí se guarda, sin Content-Encoding ni Content-Length', async () => {
    const e = entorno({ red: async (url) => new Response(url.endsWith('/v1/') ? '<html>v1</html>' : html('radar-nueva', 'buena'), { headers: HTML }) });
    for (const ruta of ['/', '/v1/']) await e.pedir(ruta, { mode: 'navigate' }).fin();
    const copia = await e.enCache('radar-nueva', '/');
    assert.match(await copia.text(), /buena/);
    assert.equal(copia.headers.get('content-type'), 'text/html; charset=utf-8');
    for (const k of ['content-encoding', 'content-length']) assert.equal(copia.headers.get(k), null, k);
    assert.equal(await (await e.enCache('radar-nueva', '/v1/')).text(), '<html>v1</html>');
  });

  test('/assets/ que no está en su caché pero sí en la de otra versión: de esa copia, sin ir a la red', async () => {
    const e = entorno({ red: async () => { throw new TypeError('sin red'); } });
    await e.guardar('radar-otra', '/assets/app.radar-otra.js', 'módulo de la otra versión');
    const r = e.pedir('/assets/app.radar-otra.js');
    assert.equal(await (await r.respuesta()).text(), 'módulo de la otra versión');
    assert.equal(e.pedidas.length, 0);
  });
});

describe('fetch: caché primero', () => {
  test('/assets/, /fuentes/ e /iconos/: de la copia sin ir a la red; si no está, se pide y se guarda', async () => {
    const e = entorno({ red: async () => new Response('de la red') });
    await e.guardar('radar-nueva', ACTIVO, 'guardado');
    await e.guardar('radar-nueva', LETRAS[1], 'letra guardada');
    assert.equal(await (await e.pedir(ACTIVO).respuesta()).text(), 'guardado');
    assert.equal(await (await e.pedir(LETRAS[1]).respuesta()).text(), 'letra guardada');
    assert.equal(e.pedidas.length, 0);
    const r = e.pedir('/fuentes/inter-v20.woff2');
    assert.equal(await (await r.respuesta()).text(), 'de la red');
    await r.fin();
    assert.ok(await e.enCache('radar-nueva', '/fuentes/inter-v20.woff2'));
  });
});
