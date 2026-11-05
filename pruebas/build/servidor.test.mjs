// P13 (parte local) · Cabeceras, rewrites y .vercelignore contra scripts/servidor-local.mjs (§8.2 y §11.5).
// Sin red: el servidor escucha en 127.0.0.1 en un puerto libre. Primero contra el repo real (construido en una
// carpeta temporal), después contra un árbol de ejemplo con funciones falsas.
// La CSP local no lleva «upgrade-insecure-requests» (en http://localhost no hay https al que subir): la exacta de
// §8.2 se comprueba en vercel.json (build.test.mjs) y, en producción, con pruebas/medir/cabeceras.mjs (T6), que aquí
// se ejecuta en modo --local contra el repo real.
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { construir } from '../../scripts/build.mjs';
import { CSP } from '../../scripts/revisar.mjs';
import { crearServidor, leerIgnorados, patronVercel } from '../../scripts/servidor-local.mjs';
import { comprobarCabeceras } from '../medir/cabeceras.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const temporales = [];
const servidores = [];
after(async () => {
  for (const s of servidores) await new Promise((r) => s.close(r));
  await Promise.all(temporales.map((d) => rm(d, { recursive: true, force: true })));
});

async function arrancar(opciones) {
  const s = await crearServidor({ avisar: null, ...opciones });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  servidores.push(s);
  const base = `http://127.0.0.1:${s.address().port}`;
  const pedir = (ruta, init) => fetch(base + ruta, { redirect: 'manual', ...init });
  pedir.base = base;
  return pedir;
}

describe('utilidades', () => {
  test('patronVercel entiende :nombre(…), grupos y texto literal', () => {
    const re = patronVercel('/api/:ruta(estado|precios)');
    assert.equal(re.exec('/api/estado').groups.ruta, 'estado');
    assert.equal(re.exec('/api/logo'), null);
    assert.equal(re.exec('/api/estado/x'), null);
    assert.ok(patronVercel('/(sw.js|version.json)').test('/version.json'));
    assert.ok(patronVercel('/v1/(.*)').test('/v1/'));
    assert.ok(!patronVercel('/manifest.webmanifest').test('/manifestXwebmanifest'), 'el punto fuera de un grupo es literal');
    assert.equal(patronVercel('/u/:id').exec('/u/abc').groups.id, 'abc');
  });

  test('leerIgnorados sigue la sintaxis de .gitignore que usa .vercelignore', () => {
    const ign = leerIgnorados('# comentario\napi/estado.js\n.env*\ndist/\n*.log\n!importante.log\n');
    assert.ok(ign('api/estado.js'));
    assert.ok(!ign('lib/rutas/estado.js'));
    assert.ok(!ign('api/radar.js'));
    assert.ok(ign('.env.local') && ign('sub/.env'));
    assert.ok(ign('dist/index.html'));
    assert.ok(ign('a/b.log') && !ign('importante.log'));
  });
});

describe('repo real', () => {
  let pedir;
  let nombres;
  before(async () => {
    const dist = await mkdtemp(path.join(os.tmpdir(), 'radar-dist-'));
    temporales.push(dist);
    ({ nombres } = await construir({ raiz: RAIZ, salida: dist, avisar: null }));
    pedir = await arrancar({ raiz: RAIZ, dist });
  });

  test('cabeceras de seguridad en la portada', async () => {
    const r = await pedir('/');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-security-policy'), CSP.replace('; upgrade-insecure-requests', ''));
    assert.equal(r.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(r.headers.get('permissions-policy'), /camera=\(\)/);
    assert.match(await r.text(), /<meta name="radar-version" content="radar-[0-9a-f]{10}" data-serie="\d+">/);
  });

  test('/sw.js y /version.json con max-age=0; /assets/* immutable', async () => {
    for (const ruta of ['/sw.js', '/version.json']) {
      const r = await pedir(ruta);
      assert.equal(r.status, 200, ruta);
      assert.equal(r.headers.get('cache-control'), 'public, max-age=0, must-revalidate', ruta);
    }
    const r = await pedir(`/assets/${nombres['app.js']}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(r.headers.get('content-type'), /^text\/javascript/);
  });

  test('/api/* y /v1/* con noindex', async () => {
    for (const ruta of ['/api/logo', '/api/estado', '/v1/']) {
      assert.equal((await pedir(ruta)).headers.get('x-robots-tag'), 'noindex', ruta);
    }
    assert.equal((await pedir('/')).headers.get('x-robots-tag'), null);
  });

  test('/google7a5a7a2012528fae.html responde 200 tal cual', async () => {
    const r = await pedir('/google7a5a7a2012528fae.html');
    assert.equal(r.status, 200);
    assert.equal(await r.text(), await readFile(path.join(RAIZ, 'web', 'google7a5a7a2012528fae.html'), 'utf8'));
  });

  test('/api/logo sin firma responde 403', async () => {
    const r = await pedir('/api/logo?u=https%3A%2F%2Fejemplo.com%2Fa.png&f=mala&i=X');
    assert.equal(r.status, 403);
    assert.equal((await pedir('/api/logo')).status, 403);
  });

  test('con fixtures, los logos firmados de /api/estado salen en SVG sin que el servidor pida nada fuera (F3)', async (t) => {
    if ((process.env.RADAR_FUENTE ?? 'fixtures') !== 'fixtures') return t.skip('solo con RADAR_FUENTE=fixtures');
    let radar = true;
    try { await access(path.join(RAIZ, 'api', 'radar.js')); } catch { radar = false; }
    if (!radar) return t.skip('todavía no hay api/radar.js');
    // El servidor corre en este proceso: cualquier fetch suyo a otro host pasa por aquí y se corta.
    const fetchReal = globalThis.fetch;
    const fuera = [];
    globalThis.fetch = (entrada, init) => {
      const u = new URL(typeof entrada === 'string' ? entrada : entrada.url);
      if (u.hostname !== '127.0.0.1') { fuera.push(u.host); return Promise.reject(new TypeError('sin red en las pruebas')); }
      return fetchReal(entrada, init);
    };
    try {
      const estado = await (await pedir('/api/estado')).json();
      const iconos = estado.candidatos.map((c) => c.icono).filter(Boolean).slice(0, 12);
      assert.ok(iconos.length > 0);
      for (const icono of iconos) {
        const r = await pedir(icono);
        assert.equal(r.status, 200, icono);
        assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8', icono);
        assert.match(await r.text(), /^<svg /);
      }
    } finally {
      globalThis.fetch = fetchReal;
    }
    assert.deepEqual(fuera, []);
  });

  test('P13 en local: pruebas/medir/cabeceras.mjs --local da todas sus comprobaciones bien', async (t) => {
    let radar = true;
    try { await access(path.join(RAIZ, 'api', 'radar.js')); } catch { radar = false; }
    if (!radar) return t.skip('todavía no hay api/radar.js');
    const res = await comprobarCabeceras(pedir.base, { local: true });
    assert.ok(res.length >= 20, `${res.length} comprobaciones`);
    assert.deepEqual(res.filter((r) => !r.ok).map((r) => `${r.que} · ${r.detalle}`), []);
    // Sin --local, la CSP local (sin upgrade-insecure-requests) no vale como la de producción.
    const prod = await comprobarCabeceras(pedir.base);
    assert.deepEqual(prod.filter((r) => !r.ok).map((r) => r.que), ['CSP exacta de §8.2, con upgrade-insecure-requests']);
  });

  test('/api/estado no lo sirve api/estado.js (está en .vercelignore): va por el rewrite a api/radar.js', async () => {
    const r = await pedir('/api/estado');
    let radar = true;
    try { await access(path.join(RAIZ, 'api', 'radar.js')); } catch { radar = false; }
    if (!radar) {
      assert.equal(r.status, 404, 'sin api/radar.js (T2) no hay función que lo sirva');
    } else {
      assert.ok(r.headers.get('x-radar-instancia'), 'lo sirve api/radar.js (§2.2)');
    }
  });

  test('manifest con su tipo y una ruta desconocida con el 404 propio', async () => {
    assert.match((await pedir('/manifest.webmanifest')).headers.get('content-type'), /^application\/manifest\+json/);
    const r = await pedir('/no-existe');
    assert.equal(r.status, 404);
    assert.match(await r.text(), /<html/);
  });
});

describe('árbol de ejemplo', () => {
  let pedir;
  before(async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'radar-servidor-'));
    temporales.push(dir);
    const eco = (nombre) => [
      'export default { async fetch(request) {',
      '  const url = new URL(request.url);',
      "  const cuerpo = request.method === 'POST' ? await request.text() : null;",
      `  return Response.json({ funcion: '${nombre}', ruta: url.pathname, consulta: [...url.searchParams], metodo: request.method,`,
      "    cuerpo, inm: request.headers.get('if-none-match'), fuente: process.env.RADAR_FUENTE ?? null },",
      "    { headers: { 'X-Radar-Instancia': 'prueba1' } });",
      '} };', ''].join('\n');
    const archivos = {
      'vercel.json': await readFile(path.join(RAIZ, 'vercel.json'), 'utf8'),
      '.vercelignore': await readFile(path.join(RAIZ, '.vercelignore'), 'utf8'),
      'api/radar.js': eco('radar'),
      'api/estado.js': eco('estado-v1'),
      'api/push/enviar.js': eco('push'),
      'dist/index.html': '<!doctype html><title>x</title>',
      'dist/404.html': '<!doctype html><title>no existe</title>',
      'dist/v1/index.html': '<!doctype html><title>v1</title>',
      'dist/sw.js': '// sw\n',
      'package.json': '{"type": "module"}',
    };
    for (const [rel, contenido] of Object.entries(archivos)) {
      await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await writeFile(path.join(dir, rel), contenido);
    }
    pedir = await arrancar({ raiz: dir });
  });

  test('el rewrite manda /api/<ruta> a api/radar.js con la consulta original y ruta', async () => {
    const r = await pedir('/api/estado?x=1', { headers: { 'If-None-Match': '"r-1"' } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.funcion, 'radar', 'api/estado.js está en .vercelignore');
    assert.equal(j.ruta, '/api/radar');
    assert.deepEqual(j.consulta, [['ruta', 'estado'], ['x', '1']]);
    assert.equal(j.inm, '"r-1"', 'las cabeceras llegan a la función');
    assert.equal(j.fuente, process.env.RADAR_FUENTE ?? 'fixtures');
    assert.equal(r.headers.get('x-robots-tag'), 'noindex');
    assert.equal(r.headers.get('x-radar-instancia'), 'prueba1');
  });

  test('una ruta repetida llega dos veces (la función responde 400)', async () => {
    const j = await (await pedir('/api/estado?ruta=precios')).json();
    assert.deepEqual(j.consulta.filter(([k]) => k === 'ruta').map(([, v]) => v), ['estado', 'precios']);
  });

  test('POST /api/seguir llega con su cuerpo; /api/push/enviar es su propia función; /api/radar directo también', async () => {
    const s = await (await pedir('/api/seguir', { method: 'POST', body: '{"c":"x","on":true}' })).json();
    assert.equal(s.metodo, 'POST');
    assert.equal(s.cuerpo, '{"c":"x","on":true}');
    assert.equal((await (await pedir('/api/push/enviar', { method: 'POST', body: '{}' })).json()).funcion, 'push');
    assert.equal((await (await pedir('/api/radar?ruta=hora')).json()).funcion, 'radar');
  });

  test('rutas sin función ni archivo: 404; nada fuera de dist/', async () => {
    assert.equal((await pedir('/api/desconocida')).status, 404);
    assert.equal((await pedir('/api/logo')).status, 404, 'este árbol no tiene api/logo.js');
    assert.equal((await pedir('/%2e%2e/package.json')).status, 404);
    assert.equal((await pedir('/..%5cpackage.json')).status, 404);
  });

  test('estáticos: /v1/ y /v1 sirven su index.html; HEAD sin cuerpo; If-None-Match → 304', async () => {
    assert.match(await (await pedir('/v1/')).text(), /v1/);
    assert.match(await (await pedir('/v1')).text(), /v1/);
    const h = await pedir('/sw.js', { method: 'HEAD' });
    assert.equal(h.status, 200);
    assert.equal((await h.arrayBuffer()).byteLength, 0);
    const etag = h.headers.get('etag');
    assert.ok(etag);
    assert.equal((await pedir('/sw.js', { headers: { 'If-None-Match': etag } })).status, 304);
  });
});
