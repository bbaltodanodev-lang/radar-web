// P31 (§11.5 de spec-radar-pro.md): compatibilidad con la primera web pública (/v1/). /api/estado conserva los campos
// v1 que usa su interfaz y /api/moneda?contrato=&pool= responde con los mismos campos que antes (la ficha v1), ahora
// por el limitador de GeckoTerminal y sin el tope de 30 fichas por minuto.
// Uso: node --test pruebas/api/compat.test.mjs (sin red: RADAR_FUENTE=fixtures).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, before, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';

const { default: radar } = await import('../../api/radar.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { fijarFixture, limpiarFixtures, FIXTURES } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarLimites } = await import('../../lib/limites.js');

const { MINT_GTA6: GTA6, POOL_GTA6 } = FIXTURES;

// Lo que lee de cada moneda la interfaz v1 (web/app.js del commit 1317e97, «c.<campo>»), con su tipo.
const CAMPOS_V1 = {
  simbolo: 'str', nombre: 'str', contrato: 'str', red: 'str', pool: 'str', icono: 'str', dex: 'str?', origen: 'str', tema: 'str',
  precio: 'num?', liquidez: 'num?', mcap: 'num?', volumen_h1: 'num?', volumen_24h: 'num?', cambio_m5: 'num?', cambio_h1: 'num?',
  cambio_h6: 'num?', cambio_24h: 'num?', compradores_h1: 'num?', vendedores_h1: 'num?', organico: 'num?', holders: 'num?',
  holders_cambio_h1: 'num?', top_holders_pct: 'num?', mint_libre: 'bool?', freeze_libre: 'bool?', edad_horas: 'num?',
  explota: 'bool', top_pump: 'bool', puntuacion: 'num', senal: 'str', motivos: 'lista', riesgos: 'lista',
};
const tipoOk = (v, t) => (t.endsWith('?') && v === null) || ({
  str: typeof v === 'string', num: typeof v === 'number' && Number.isFinite(v), bool: typeof v === 'boolean', lista: Array.isArray(v),
}[t.replace('?', '')]);

const pedir = async (consulta) => {
  const r = await radar.fetch(new Request(`http://localhost/api/radar?${consulta}`));
  return { r, json: await r.json() };
};

before(() => fijarSalida(() => {}));
afterEach(() => {
  limpiarFixtures();
  reiniciarMemo();
  reiniciarLimites();
});

describe('P31 · /api/estado con los campos de la primera web', () => {
  test('raíz: generado, mercado, fechas, candidatos, coingecko y fuentes', async () => {
    const { r, json } = await pedir('ruta=estado');
    assert.equal(r.status, 200);
    for (const k of ['generado', 'mercado', 'fechas', 'candidatos', 'coingecko', 'fuentes']) assert.ok(k in json, k);
    assert.equal(typeof json.generado, 'number');
    for (const m of json.mercado) for (const k of ['id', 'nombre', 'precio', 'cambio_ventana', 'cambio_24h', 'extra']) assert.ok(k in m, k);
  });

  test('cada candidato trae los campos que lee la v1, con su tipo, y senal de la v1', async () => {
    const { json } = await pedir('ruta=estado');
    for (const c of json.candidatos) {
      for (const [k, t] of Object.entries(CAMPOS_V1)) assert.ok(k in c && tipoOk(c[k], t), `${c.simbolo}.${k} = ${JSON.stringify(c[k])}`);
      assert.ok(['a_favor', 'cuidado', 'en_contra'].includes(c.senal));
      assert.equal(c.red, 'solana', 'la v1 solo abre la ficha de Solana');
    }
  });

  test('si ya existe web/v1/app.js (T4), cada c.<campo> que lee está en los candidatos', async (t) => {
    const ruta = new URL('../../web/v1/app.js', import.meta.url);
    if (!existsSync(ruta)) {
      t.skip('web/v1/app.js todavía no existe (lo copia T4)');
      return;
    }
    const usados = new Set([...readFileSync(ruta, 'utf8').matchAll(/\bc\.([a-z_0-9]+)/g)].map((m) => m[1]));
    const { json } = await pedir('ruta=estado');
    const ajenos = new Set(['url', 'minima', 'length', 'map', 'filter']);  // c de CoinGecko u otras listas
    for (const k of usados) if (!ajenos.has(k)) assert.ok(k in json.candidatos[0], `la v1 lee c.${k}`);
  });
});

describe('P31 · /api/moneda?contrato=&pool= (la ficha v1)', () => {
  test('mismos campos que antes: holders, top10_pct, permisos, honeypot, twitter, web, velas y volatilidad', async () => {
    const { r, json } = await pedir(`ruta=moneda&contrato=${GTA6}&pool=${POOL_GTA6}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('vercel-cdn-cache-control'), 'max-age=120, stale-while-revalidate=600');
    assert.equal(json.contrato, GTA6);
    assert.equal(json.holders, 12417);
    assert.equal(json.top10_pct, 23.2697);
    assert.equal(json.mint_authority, 'no');
    assert.equal(json.freeze_authority, 'no');
    assert.equal(json.honeypot, 'unknown');
    assert.equal(json.twitter, 'GTA_6_COIN');
    assert.deepEqual(json.web, ['https://www.gta6sol.com']);
    assert.ok(Array.isArray(json.velas) && json.velas.length > 0 && json.velas.length <= 24);
    for (const v of json.velas) assert.ok(v.length === 2 && Number.isFinite(v[0]) && v[1] > 0);
    assert.equal(typeof json.volatilidad_h_pct, 'number');
  });

  test('pool vacío (como lo manda la v1 cuando no lo sabe): usa el par más líquido de DexScreener', async () => {
    const { r, json } = await pedir(`ruta=moneda&contrato=${GTA6}&pool=`);
    assert.equal(r.status, 200);
    assert.ok(json.velas.length > 0);
  });

  test('sin GeckoTerminal ni velas: {contrato, sin_datos: true}, como antes (cacheado poco)', async () => {
    fijarFixture((u) => u.includes('geckoterminal'), { status: 500, json: {}, headers: {} });
    const { r, json } = await pedir(`ruta=moneda&contrato=${GTA6}&pool=${POOL_GTA6}`);
    assert.equal(r.status, 200);
    assert.deepEqual(json, { contrato: GTA6, sin_datos: true });
    assert.equal(r.headers.get('vercel-cdn-cache-control'), 'max-age=10');
  });

  test('ya no hay tope de 30 fichas por minuto: 40 fichas seguidas no dan 429', async () => {
    for (let i = 0; i < 40; i++) {
      const { r } = await pedir(`ruta=moneda&contrato=${GTA6}&pool=${POOL_GTA6}`);
      assert.notEqual(r.status, 429);
    }
  });
});
