// Lo que web/fuente.js lee de la API (pendiente de la integración de T3 para T2), en modo fixtures y sin red:
// - pool vacío cuando no se conoce el par (Jupiter da firstPool.id = contrato en la curva de Pump.fun): con p = c,
//   /api/pool y /api/velas darían 404 y un error en la consola al abrir la ficha (P21). En /api/moneda, null;
// - en /api/estado y /api/seguidas, w.m5 y w.h1 de Jupiter (f «jup», t, vc, vv, nc y nv) para la suma de fotos, y
//   fuentes_vivo.ahora;
// - /api/moneda con moneda.pool, ent, w y redes, y seguridad.honeypot;
// - /api/velas con el límite de GeckoTerminal: error {causa, reintento_s} en el bloque y puntos vacíos.
// Uso: node --test pruebas/api/contrato.test.mjs (sin red: RADAR_FUENTE=fixtures).
import assert from 'node:assert/strict';
import { afterEach, before, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { fijarFixture, fixture, limpiarFixtures, FIXTURES } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarEstado } = await import('../../lib/estado.js');
const { reiniciarLimites } = await import('../../lib/limites.js');
const { esMint } = await import('../../web/nucleo/validar.js');

const { MINT_GTA6: GTA6, POOL_GTA6 } = FIXTURES;

async function pedir(consulta) {
  const r = await radar.fetch(new Request(`http://127.0.0.1/api/radar?${consulta}`));
  const texto = await r.text();
  return { r, json: texto ? JSON.parse(texto) : null };
}

before(() => fijarSalida(() => {}));
afterEach(() => {
  limpiarFixtures();
  reiniciarMemo();
  reiniciarEstado();
  reiniciarLimites();
});

/** pool: texto; vacío o un par de verdad, nunca el propio contrato. */
function poolCoherente(c) {
  assert.equal(typeof c.pool, 'string', `${c.simbolo}: pool`);
  assert.notEqual(c.pool, c.contrato, `${c.simbolo}: pool igual al contrato (pool desconocido)`);
  if (c.pool) assert.ok(esMint(c.pool), `${c.simbolo}: pool ${c.pool} no es una dirección`);
}

describe('/api/estado', () => {
  test('pool vacío si no se conoce (nunca igual al contrato); los conocidos se conservan', async () => {
    const { r, json } = await pedir('ruta=estado');
    assert.equal(r.status, 200);
    for (const c of json.candidatos) poolCoherente(c);
    const vacios = json.candidatos.filter((c) => c.pool === '');
    assert.ok(vacios.length >= 1, 'en los fixtures hay monedas de la curva sin par conocido');
    assert.ok(json.candidatos.length - vacios.length >= 20, 'las que tienen par lo conservan');
    const gta6 = json.candidatos.find((c) => c.contrato === GTA6);
    if (gta6) assert.ok(gta6.pool, 'GTA6 tiene par');
  });

  test('w.m5 y w.h1 de Jupiter con t, vc, vv, nc y nv (fotos para la suma), y fuentes_vivo.ahora', async () => {
    const { json } = await pedir('ruta=estado');
    assert.equal(typeof json.fuentes_vivo.ahora, 'number');
    let m5 = 0;
    let h1 = 0;
    for (const c of json.candidatos) {
      for (const [l, b] of Object.entries(c.w)) {
        if (b.f !== 'jup') continue;
        if (l === 'm5') m5++;
        if (l === 'h1') h1++;
        assert.equal(b.a, 'token', `${c.simbolo} ${l}`);
        assert.equal(typeof b.t, 'number', `${c.simbolo} ${l}: t`);
        assert.ok(b.t <= json.publicado, `${c.simbolo} ${l}: t ≤ publicado`);
        for (const k of ['vc', 'vv', 'nc', 'nv']) assert.ok(k in b, `${c.simbolo} ${l}: falta ${k}`);
      }
    }
    assert.ok(m5 >= 40 && h1 >= 40, `m5 ${m5} y h1 ${h1} de Jupiter`);
  });
});

describe('/api/seguidas y /api/moneda', () => {
  test('seguidas: el mismo pool que /api/estado (vacío si no se conoce)', async () => {
    const estado = (await pedir('ruta=estado')).json;
    const sinPar = estado.candidatos.find((c) => c.pool === '');
    const ids = [GTA6, sinPar.contrato].sort();
    const { r, json } = await pedir(`ruta=seguidas&c=${ids.join(',')}`);
    assert.equal(r.status, 200);
    assert.equal(json.candidatos.length, 2);
    for (const c of json.candidatos) poolCoherente(c);
    assert.equal(json.candidatos.find((c) => c.contrato === sinPar.contrato).pool, '');
  });

  test('moneda: pool null si no se conoce; ent, w, redes y seguridad.honeypot', async () => {
    const estado = (await pedir('ruta=estado')).json;
    const sinPar = estado.candidatos.find((c) => c.pool === '');
    const x = await pedir(`ruta=moneda&c=${sinPar.contrato}`);
    assert.equal(x.r.status, 200);
    assert.equal(x.json.moneda.pool, null);
    for (const k of ['ent', 'w', 'redes']) assert.ok(k in x.json.moneda, k);
    assert.ok('honeypot' in x.json.seguridad);
    const conPar = await pedir(`ruta=moneda&c=${GTA6}`);
    assert.equal(conPar.r.status, 200);
    assert.ok(conPar.json.moneda.pool && conPar.json.moneda.pool !== GTA6);
    assert.equal(typeof conPar.json.moneda.ent, 'object');
  });
});

describe('/api/velas', () => {
  test('límite de GeckoTerminal: 200 con error {causa, reintento_s}, sin puntos y caché corta', async () => {
    fijarFixture((u) => u.includes('/ohlcv/'), () => ({ status: 429, json: fixture('gt_429'), headers: {} }));
    const { r, json } = await pedir(`ruta=velas&c=${GTA6}&p=${POOL_GTA6}&r=1m`);
    assert.equal(r.status, 200);
    assert.deepEqual(json.error, { causa: 'límite de GeckoTerminal', reintento_s: 60 });
    assert.deepEqual(json.puntos, []);
    assert.equal(r.headers.get('vercel-cdn-cache-control'), 'max-age=10');
  });
});
