// /api/logo (D17, §8.7 de spec-radar-pro.md) sin red: con RADAR_FUENTE=fixtures responde las iniciales en SVG sin
// pedir el original (F3 de la integración: npm run dev salía a ipfs.io, arweave.net, pbs.twimg.com…); con red, pide el
// original firmado y lo devuelve en WebP de 48 px. Revisión: una sola URL válida por logo, con «i» firmada (S2), y
// ninguna petición a la red interna, ni por el nombre ni por una redirección (S3).
// El fetch y el DNS son falsos en todas las pruebas: nada sale de este proceso, ni una consulta de DNS.
// Uso: node --test pruebas/api/logo.test.mjs
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import sharp from 'sharp';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.VERCEL;        // fuera de Vercel, lib/logos.js firma con la clave de prueba
delete process.env.LOGO_SECRETO;

const { default: logo } = await import('../../api/logo.js');
const { configurarDescarga, consultaLogo, hostSeguro, iniciales, ipPublica, urlLogo } = await import('../../lib/logos.js');

const ORIGINAL = 'https://ipfs.io/ipfs/logo-de-prueba.png';
const pedir = (ruta, init) => logo.fetch(new Request(new URL(ruta, 'http://127.0.0.1:3133'), init));

// DNS falso: los nombres de «interno» resuelven a la red privada; el resto, a una IP pública de documentación…
// que aquí cuenta como pública (93.184.216.34).
const DNS = { 'interno.ejemplo.com': ['10.0.0.5'], 'metadatos.ejemplo.com': ['169.254.169.254'], 'doble.ejemplo.com': ['93.184.216.34', '127.0.0.1'],
  'seis.ejemplo.com': ['::ffff:127.0.0.1'] };
let consultas = [];
const resolver = async (host) => {
  consultas.push(host);
  return (DNS[host] || ['93.184.216.34']).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
};

const fetchReal = globalThis.fetch;
let llamadas = [];
let red = async () => { throw new TypeError('sin red en las pruebas'); };
beforeEach(() => {
  llamadas = [];
  consultas = [];
  red = async () => { throw new TypeError('sin red en las pruebas'); };
  globalThis.fetch = async (entrada, init) => {
    const url = typeof entrada === 'string' ? entrada : entrada.url;
    llamadas.push({ url, redirect: init?.redirect });
    return red(url, init);
  };
  configurarDescarga({ resolver });
});
afterEach(() => { process.env.RADAR_FUENTE = 'fixtures'; });
after(() => {
  globalThis.fetch = fetchReal;
  configurarDescarga();
});

const png = (lado = 64) => sharp({ create: { width: lado, height: lado, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
const imagen = (cuerpo) => new Response(cuerpo, { headers: { 'Content-Type': 'image/png' } });
const salto = (destino, status = 302) => new Response(null, { status, headers: { Location: destino } });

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
    const otra = `/api/logo?u=${encodeURIComponent('https://ipfs.io/ipfs/otro.png')}&f=${buena.searchParams.get('f')}&i=GT`;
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
      assert.match(icono, /&i=[^&]+$/, `${icono}: siempre con iniciales`);
      const x = await pedir(icono);
      assert.equal(x.status, 200, icono);
      assert.equal(x.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    }
    assert.deepEqual(llamadas, [], 'ni /api/estado ni /api/logo llaman a fetch con fixtures');
    assert.deepEqual(consultas, [], 'ni consultan el DNS');
  });
});

describe('una sola URL por logo (S2)', () => {
  test('parámetros de más, repetidos, en otro orden o con otra codificación: 400 sin pedir nada', async () => {
    process.env.RADAR_FUENTE = '';
    red = async () => imagen(await png());
    const ruta = urlLogo(ORIGINAL, 'GTA6');
    const q = new URL(ruta, 'http://x').searchParams;
    const [u, f, i] = [q.get('u'), q.get('f'), q.get('i')];
    for (const variante of [`${ruta}&z=1`, `${ruta}&z=2`, `${ruta}&cualquiera=3`, `${ruta}&i=GT`, `${ruta}&f=${f}`, `${ruta}&u=x`,
      `/api/logo?f=${f}&u=${encodeURIComponent(u)}&i=${i}`, `/api/logo?u=${u}&f=${f}&i=${i}`,
      `/api/logo?u=${encodeURIComponent(u).replace('%3A', '%3a')}&f=${f}&i=${i}`, `${ruta.replace('&i=GT', '&i=G%54')}`]) {
      const r = await pedir(variante);
      assert.equal(r.status, 400, variante);
      assert.equal(r.headers.get('vercel-cdn-cache-control'), null, variante);
    }
    assert.deepEqual(llamadas, [], 'ninguna variante descarga el original');
    assert.deepEqual(consultas, []);
  });

  test('«i» va firmada: otras iniciales, sin iniciales o la firma de antes (solo u) dan 403', async () => {
    process.env.RADAR_FUENTE = '';
    const ruta = urlLogo(ORIGINAL, 'GTA6');
    for (const variante of [ruta.replace('&i=GT', '&i=ZZ'), ruta.replace('&i=GT', '')]) {
      assert.equal((await pedir(variante)).status, 403, variante);
    }
    assert.deepEqual(llamadas, []);
  });

  test('el navegador no cambia la URL: un original con !\'()* se pide igual', async () => {
    const raro = "https://ipfs.io/ipfs/logo (1)!'*.png";
    const ruta = urlLogo(raro, 'AB');
    assert.ok(!/[!'()* ]/.test(ruta), ruta);
    assert.equal(new URL(ruta, 'http://127.0.0.1').href, `http://127.0.0.1${ruta}`);
    assert.equal((await pedir(ruta)).status, 200);
  });

  test('sin símbolo con letras, las iniciales del contrato (las del monograma de la web); sin ninguna, 404', async () => {
    const contrato = 'XTabcd1234567890123456789012345678901pump';
    assert.equal(iniciales('?'), '');
    assert.equal(iniciales('$wif'), 'WI');
    assert.equal(iniciales('ñandú'), 'ÑA');
    assert.match(urlLogo(ORIGINAL, '?', contrato), /&i=XT$/);
    const r = await pedir(urlLogo(ORIGINAL, '?', contrato));
    assert.ok((await r.text()).includes('>XT</text>'));
    const sin = urlLogo(ORIGINAL, '?', '');
    assert.ok(!sin.includes('&i='));
    const x = await pedir(sin);
    assert.equal(x.status, 404);
    assert.equal(x.headers.get('vercel-cdn-cache-control'), 'max-age=3600');
    const n = await pedir(urlLogo(ORIGINAL, 'ñandú'));
    assert.ok((await n.text()).includes('>ÑA</text>'));
  });

  test('urlLogo no firma lo que /api/logo no pediría (http, IP, puertos, nombres internos)', () => {
    for (const malo of ['http://ipfs.io/a.png', 'https://127.0.0.1/a.png', 'https://localhost./a.png', 'https://ipfs.io:8443/a.png']) {
      assert.equal(urlLogo(malo, 'AB'), '', malo);
    }
    assert.equal(consultaLogo(ORIGINAL, 'GT'), urlLogo(ORIGINAL, 'GTA6').slice('/api/logo?'.length));
  });
});

describe('a dónde se pide el original (S3)', () => {
  test('hostSeguro: fuera IPs, puertos, usuario y nombres internos, también con un punto final', () => {
    for (const malo of ['https://localhost./a.png', 'https://127.0.0.1.nip.io/a.png', 'https://metadata.google.internal./a',
      'https://foo.internal/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://0x7f000001/a', 'https://2130706433/a',
      'http://ejemplo.com/a.png', 'https://ejemplo.com:8443/a.png', 'https://yo:clave@ejemplo.com/a.png', 'https://a.sslip.io/x',
      'https://localtest.me/x', 'https://router.lan/x', 'https://nas.home.arpa/x', 'https://impresora.local/x', 'https://sinpunto/x', 'nada']) {
      assert.equal(hostSeguro(malo), '', malo);
    }
    assert.equal(hostSeguro('https://IPFS.io./ipfs/x.png'), 'ipfs.io');
    assert.equal(hostSeguro('https://cdn.ejemplo.com:443/x.png'), 'cdn.ejemplo.com');
  });

  test('ipPublica: fuera la propia máquina, las redes privadas, la de metadatos, CGNAT y sus formas en IPv6', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.5.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
      '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nada', '']) {
      assert.equal(ipPublica(ip), false, ip);
    }
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) assert.equal(ipPublica(ip), true, ip);
  });

  test('una redirección a 127.0.0.1 (o a http, a un nombre interno o a un host que resuelve a la red privada) no se sigue', async () => {
    process.env.RADAR_FUENTE = '';
    for (const destino of ['http://127.0.0.1:3140/interno?secreto=1', 'https://127.0.0.1/interno', 'https://localhost./interno',
      'https://interno.ejemplo.com/logo.png', 'https://metadatos.ejemplo.com/latest/meta-data/', 'https://doble.ejemplo.com/a.png',
      'https://seis.ejemplo.com/a.png']) {
      llamadas = [];
      red = async (url) => (url === ORIGINAL ? salto(destino) : imagen(await png()));
      const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
      assert.equal(r.status, 200, destino);
      assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8', `${destino}: las iniciales`);
      const seguidas = llamadas.map((l) => l.url).filter((u) => u !== ORIGINAL);
      assert.deepEqual(seguidas.filter((u) => !/^https:\/\/ipfs\.io\//.test(u)), [], `${destino}: no se pide`);
      assert.ok(llamadas.every((l) => l.redirect === 'manual'), 'el fetch no sigue solo las redirecciones');
    }
  });

  test('un original que resuelve a una IP privada ni se pide', async () => {
    process.env.RADAR_FUENTE = '';
    const r = await pedir(urlLogo('https://interno.ejemplo.com/logo.png', 'AB'));
    assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    assert.deepEqual(llamadas, []);
    assert.deepEqual(consultas, ['interno.ejemplo.com']);
  });

  test('una redirección a otro host público sí se sigue (como mucho 3 saltos)', async () => {
    process.env.RADAR_FUENTE = '';
    const cuerpo = await png();
    red = async (url) => (url === ORIGINAL ? salto('https://cdn.ejemplo.com/logo.png', 301) : imagen(cuerpo));
    const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(r.headers.get('content-type'), 'image/webp');
    assert.deepEqual(llamadas.map((l) => l.url), [ORIGINAL, 'https://cdn.ejemplo.com/logo.png']);
    assert.deepEqual(consultas, ['ipfs.io', 'cdn.ejemplo.com']);

    llamadas = [];
    let n = 0;
    red = async () => salto(`https://cdn${++n}.ejemplo.com/logo.png`);
    const x = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(x.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    assert.equal(llamadas.length, 4, 'el original y 3 saltos');
  });
});

describe('con red (RADAR_FUENTE vacía, como en producción)', () => {
  test('pide el original firmado y lo devuelve en WebP de 48 px', async () => {
    process.env.RADAR_FUENTE = '';
    const cuerpo = await png();
    red = async (url) => {
      const resp = imagen(cuerpo);
      Object.defineProperty(resp, 'url', { value: url });
      return resp;
    };
    const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/webp');
    const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 48);
    assert.deepEqual(llamadas.map((l) => l.url), [ORIGINAL]);
  });

  test('si el original no carga, las iniciales en SVG', async () => {
    process.env.RADAR_FUENTE = '';
    const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    assert.deepEqual(llamadas.map((l) => l.url), [ORIGINAL]);
  });

  test('una imagen de más de 4096 × 4096 px no se abre: las iniciales', async () => {
    process.env.RADAR_FUENTE = '';
    const grande = await png(4200);
    red = async () => imagen(grande);
    const r = await pedir(urlLogo(ORIGINAL, 'GTA6'));
    assert.equal(r.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  });
});
