// /api/logo (D17, §8.7 de spec-radar-pro.md) sin red: con RADAR_FUENTE=fixtures responde las iniciales en SVG sin
// pedir el original (F3 de la integración: npm run dev salía a ipfs.io, arweave.net, pbs.twimg.com…); con red, pide el
// original firmado y lo devuelve en WebP de 48 px. El fetch es falso en todas las pruebas: nada sale de este proceso.
// Uso: node --test pruebas/api/logo.test.mjs
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import sharp from 'sharp';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.VERCEL;        // fuera de Vercel, lib/logos.js firma con la clave de prueba
delete process.env.LOGO_SECRETO;

const { default: logo } = await import('../../api/logo.js');
const { urlLogo } = await import('../../lib/logos.js');

const ORIGINAL = 'https://ipfs.io/ipfs/logo-de-prueba.png';
const pedir = (ruta, init) => logo.fetch(new Request(new URL(ruta, 'http://127.0.0.1:3133'), init));

const fetchReal = globalThis.fetch;
let llamadas = [];
let red = async () => { throw new TypeError('sin red en las pruebas'); };
beforeEach(() => {
  llamadas = [];
  red = async () => { throw new TypeError('sin red en las pruebas'); };
  globalThis.fetch = async (entrada, init) => {
    const url = typeof entrada === 'string' ? entrada : entrada.url;
    llamadas.push(url);
    return red(url, init);
  };
});
afterEach(() => { process.env.RADAR_FUENTE = 'fixtures'; });
after(() => { globalThis.fetch = fetchReal; });

describe('con RADAR_FUENTE=fixtures', () => {
  test('un logo firmado responde las iniciales en SVG y no pide nada a la red', async () => {
    const ruta = urlLogo(ORIGINAL, 'GTA6');
    assert.match(ruta, /^\/api\/logo\?u=.+&f=.+&i=GT$/);
    const r = await pedir(ruta);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    assert.equal(r.headers.get('vercel-cdn-cache-control'), 'max-age=3600');
    const svg = await r.text();
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(svg.includes('>GT</text>'));
    assert.deepEqual(llamadas, []);
  });

  test('sin firma (o con otra) sigue dando 403, también sin red', async () => {
    const buena = new URL(urlLogo(ORIGINAL, 'GTA6'), 'http://x');
    assert.equal((await pedir(`/api/logo?u=${encodeURIComponent(ORIGINAL)}&f=mala&i=GT`)).status, 403);
    assert.equal((await pedir('/api/logo')).status, 403);
    const otra = `/api/logo?u=${encodeURIComponent('https://ipfs.io/ipfs/otro.png')}&f=${buena.searchParams.get('f')}`;
    assert.equal((await pedir(otra)).status, 403);
    assert.equal((await pedir(urlLogo(ORIGINAL, 'GTA6'), { method: 'POST' })).status, 405);
    assert.deepEqual(llamadas, []);
  });

  test('los iconos de /api/estado (firmados en local) se sirven todos sin salir a la red', async () => {
    const { default: radar } = await import('../../api/radar.js');
    const { fijarSalida } = await import('../../lib/registro.js');
    fijarSalida(() => {});
    const r = await radar.fetch(new Request('http://127.0.0.1:3133/api/radar?ruta=estado', { headers: { 'Accept-Encoding': 'gzip' } }));
    const buf = Buffer.from(await r.arrayBuffer());
    const estado = JSON.parse((r.headers.get('content-encoding') === 'gzip' ? gunzipSync(buf) : buf).toString('utf8'));
    const iconos = estado.candidatos.map((c) => c.icono).filter(Boolean);
    assert.ok(iconos.length >= 40, `${iconos.length} iconos`);
    for (const icono of iconos) {
      assert.ok(icono.startsWith('/api/logo?'), icono);
      const x = await pedir(icono);
      assert.equal(x.status, 200, icono);
      assert.equal(x.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    }
    assert.deepEqual(llamadas, [], 'ni /api/estado ni /api/logo llaman a fetch con fixtures');
  });
});

describe('con red (RADAR_FUENTE vacía, como en producción)', () => {
  test('pide el original firmado y lo devuelve en WebP de 48 px', async () => {
    process.env.RADAR_FUENTE = '';
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
    red = async (url) => {
      const resp = new Response(png, { headers: { 'Content-Type': 'image/png' } });
      Object.defineProperty(resp, 'url', { value: url });
      return resp;
    };
    const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/webp');
    const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 48);
    assert.deepEqual(llamadas, [ORIGINAL]);
  });

  test('si el original no carga, las iniciales en SVG', async () => {
    process.env.RADAR_FUENTE = '';
    const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    assert.deepEqual(llamadas, [ORIGINAL]);
  });
});
