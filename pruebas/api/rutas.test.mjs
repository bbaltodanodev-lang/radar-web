// P5 (§11.5 de spec-radar-pro.md): el contrato de cada ruta a través de api/radar.js, con `ruta` como la pone el
// rewrite de vercel.json: parámetros válidos, no válidos y desconocidos; `ruta` repetida o desconocida → 400;
// códigos; Vercel-CDN-Cache-Control exacto (también el corto, sin stale-while-revalidate, de una respuesta con un
// bloque en error o con «pendiente»); 304 con If-None-Match; HEAD; 403 de /api/seguir; /api/salud con
// pc.configurado y sin la edad del PC; gzip; cabeceras comunes.
// Uso: node --test pruebas/api/rutas.test.mjs (sin red: RADAR_FUENTE=fixtures).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { after, afterEach, before, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.JUP_API_KEY;
delete process.env.UPSTASH_REDIS_REST_URL;

const PRO = JSON.parse(readFileSync(new URL('./esquema-pro.json', import.meta.url), 'utf8'));
const { default: radar } = await import('../../api/radar.js');
const { fijarSalida, reiniciarRegistro } = await import('../../lib/registro.js');
const { fijarFixture, fixture, limpiarFixtures, FIXTURES } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarEstado } = await import('../../lib/estado.js');
const { reiniciarLimites } = await import('../../lib/limites.js');
const { fijarReloj } = await import('../../lib/reloj.js');
const { velasRellenas } = await import('../../lib/ficha.js');

const SOL = 'So11111111111111111111111111111111111111112';
const { MINT_GTA6: GTA6, MINT_TREND: TREND, POOL_GTA6, POOL_TREND } = FIXTURES;
const DESCONOCIDA = 'Desconocida1111111111111111111111111111pump';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const CDN = {
  estado: 'max-age=10, stale-while-revalidate=10, stale-if-error=600',
  precios: 'max-age=5, stale-while-revalidate=5, stale-if-error=60',
  moneda: 'max-age=30, stale-while-revalidate=60, stale-if-error=600',
  moneda_v1: 'max-age=120, stale-while-revalidate=600',
  pool: 'max-age=60, stale-while-revalidate=120, stale-if-error=600',
  velas_1m: 'max-age=60, stale-while-revalidate=120',
  velas_15m: 'max-age=300, stale-while-revalidate=600',
  seguidas: 'max-age=30, stale-while-revalidate=60',
  buscar: 'max-age=60, stale-while-revalidate=300',
  venta: 'max-age=30, stale-while-revalidate=30',
  grandes: 'max-age=10, stale-while-revalidate=20',
  salud: 'max-age=10',
};

function tipoOk(v, tipo) {
  const nulo = tipo.endsWith('?');
  const t = nulo ? tipo.slice(0, -1) : tipo;
  if (v === null) return nulo;
  return { num: () => typeof v === 'number' && Number.isFinite(v), int: () => Number.isInteger(v), str: () => typeof v === 'string',
    bool: () => typeof v === 'boolean', obj: () => typeof v === 'object' && !Array.isArray(v), lista: () => Array.isArray(v),
    lista_str: () => Array.isArray(v) && v.every((x) => typeof x === 'string'),
    lista_num: () => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x)) }[t]();
}
function cumple(obj, nombre, { estricto = false } = {}) {
  const mapa = PRO[nombre];
  assert.ok(obj && typeof obj === 'object', `${nombre}: no es un objeto`);
  for (const [k, tipo] of Object.entries(mapa)) {
    assert.ok(k in obj, `${nombre}.${k}: falta`);
    assert.ok(tipoOk(obj[k], tipo), `${nombre}.${k}: ${JSON.stringify(obj[k])?.slice(0, 80)} no es ${tipo}`);
  }
  if (estricto) for (const k of Object.keys(obj)) assert.ok(k in mapa, `${nombre}.${k}: campo de más`);
}

const url = (consulta) => `http://localhost/api/radar?${consulta}`;
async function pedir(consulta, opciones = {}) {
  const r = await radar.fetch(new Request(url(consulta), opciones));
  const buf = Buffer.from(await r.arrayBuffer());
  const texto = r.headers.get('content-encoding') === 'gzip' ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
  let json = null;
  try {
    json = texto ? JSON.parse(texto) : null;
  } catch {
    json = null;
  }
  return { r, json, texto, h: (k) => r.headers.get(k) };
}

function comunes(x, { cdn = undefined, noStore = false } = {}) {
  assert.equal(x.h('content-type'), 'application/json; charset=utf-8');
  assert.equal(x.h('x-content-type-options'), 'nosniff');
  assert.match(x.h('server-timing'), /^up;dur=\d+, total;dur=\d+$/);
  assert.match(x.h('x-radar-instancia'), /^[A-Za-z0-9]{8}$/);
  assert.equal(x.h('cache-control'), noStore ? 'no-store' : 'public, max-age=0, must-revalidate');
  if (cdn !== undefined) assert.equal(x.h('vercel-cdn-cache-control'), cdn);
}

function limpiar() {
  limpiarFixtures();
  reiniciarMemo();
  reiniciarEstado();
  reiniciarLimites();
}

before(() => {
  fijarSalida(() => {});
  reiniciarRegistro();
});
afterEach(() => {
  limpiar();
  fijarReloj();
});

let estado;
async function universo() {
  if (!estado) estado = (await pedir('ruta=estado')).json;
  return estado;
}

describe('enrutador', () => {
  test('ruta que falta, repetida o desconocida → 400 «parámetro no válido»', async () => {
    for (const q of ['', 'ruta=', 'ruta=nada', 'ruta=estado&ruta=estado', 'ruta=logo', 'ruta=radar', 'x=1']) {
      const x = await pedir(q);
      assert.equal(x.r.status, 400, q);
      assert.deepEqual(x.json, { error: 'parámetro no válido' }, q);
      comunes(x, { cdn: null });
    }
  });

  test('método no permitido → 405 con Allow', async () => {
    const x = await pedir('ruta=estado', { method: 'POST', body: '{}' });
    assert.equal(x.r.status, 405);
    assert.equal(x.h('allow'), 'GET, HEAD');
    assert.equal(x.h('vercel-cdn-cache-control'), null);
  });

  test('una ruta que lanza → 503 «sin datos, reintenta en 20 s» con Retry-After y sin caché', async () => {
    fijarFixture(() => true, () => { throw new Error('fallo de prueba'); });
    const x = await pedir(`ruta=moneda&c=${GTA6}`);
    assert.equal(x.r.status, 503);
    assert.deepEqual(x.json, { error: 'sin datos, reintenta en 20 s' });
    assert.equal(x.h('retry-after'), '20');
    comunes(x, { cdn: null, noStore: true });
  });
});

describe('/api/estado', () => {
  test('200 con su caché exacta, ETag "r-<generado×1000>", 304 con If-None-Match y HEAD sin cuerpo', async () => {
    const x = await pedir('ruta=estado');
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.estado });
    assert.equal(x.h('etag'), `"r-${Math.trunc(x.json.generado * 1000)}"`);
    assert.equal(x.h('vary'), 'Accept-Encoding');
    const y = await pedir('ruta=estado', { headers: { 'If-None-Match': x.h('etag') } });
    assert.equal(y.r.status, 304);
    assert.equal(y.texto, '');
    assert.equal(y.h('etag'), x.h('etag'));
    assert.equal(y.h('vercel-cdn-cache-control'), CDN.estado);
    const z = await pedir('ruta=estado', { headers: { 'If-None-Match': '"r-1"' } });
    assert.equal(z.r.status, 200);
    const cabeza = await pedir('ruta=estado', { method: 'HEAD' });
    assert.equal(cabeza.r.status, 200);
    assert.equal(cabeza.texto, '');
    assert.equal(cabeza.h('vercel-cdn-cache-control'), CDN.estado);
  });

  test('gzip con Accept-Encoding: el mismo JSON, comprimido', async () => {
    const plano = await pedir('ruta=estado');
    const x = await pedir('ruta=estado', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
    assert.equal(x.h('content-encoding'), 'gzip');
    assert.deepEqual(x.json, plano.json);
    const sin = await pedir('ruta=estado', { headers: { 'Accept-Encoding': 'gzip;q=0, br' } });
    assert.equal(sin.h('content-encoding'), null);
  });

  test('parámetros desconocidos → 400', async () => {
    const x = await pedir('ruta=estado&_=123');
    assert.equal(x.r.status, 400);
    assert.deepEqual(x.json, { error: 'parámetro no válido' });
  });

  test('sin universo → 503 sin caché', async () => {
    fijarFixture((u) => /tokens\/v2\/(toptrending|toporganicscore|toptraded)|trending_pools|new_pools|\/dexes\/|latest\/dex\/search/.test(u),
      (u) => ({ status: 200, json: u.includes('latest/dex/search') ? { pairs: [] } : u.includes('geckoterminal') ? { data: [] } : [], headers: {} }));
    const x = await pedir('ruta=estado');
    assert.equal(x.r.status, 503);
    assert.match(x.json.error, /^sin datos, reintenta en \d+ s$/);
    assert.ok(x.h('retry-after'));
    comunes(x, { cdn: null, noStore: true });
  });
});

describe('/api/precios', () => {
  test('canónica (SOL + 49): 200, t_precio contra el bloque de SOL y caché exacta', async () => {
    const e = await universo();
    const ids = [SOL, ...e.candidatos.slice(0, 49).map((c) => c.contrato)].sort();
    const x = await pedir(`ruta=precios&ids=${ids.join(',')}`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.precios });
    cumple(x.json, 'precios', { estricto: true });
    assert.ok(!(SOL in x.json.m), 'SOL va en «sol», no en m');
    assert.ok(Object.keys(x.json.m).length > 10);
    for (const [mint, tupla] of Object.entries(x.json.m)) {
      assert.ok(ids.includes(mint));
      assert.equal(tupla.length, 5);
      assert.ok(tupla[0] > 0);
      assert.ok(tupla[1] <= x.json.t_sol + 1e-9, 't_precio ≤ t_sol (SOL tiene el bloque más alto)');
      assert.equal(tupla[2], 'j');
      assert.equal(tupla[3], null);
      assert.equal(tupla[4], null);
    }
    assert.ok(Number.isInteger(x.json.slot_sol));
    assert.equal(x.json.sol[1], x.json.t_sol);
  });

  test('extras sin SOL: también trae sol (se pide SOL aparte, sin otra llamada)', async () => {
    const x = await pedir(`ruta=precios&ids=${[GTA6, TREND].sort().join(',')}`);
    assert.equal(x.r.status, 200);
    assert.ok(x.json.sol && x.json.sol[0] > 0);
    assert.deepEqual(Object.keys(x.json.m).sort(), [GTA6, TREND].sort());
  });

  test('ids no válidos, sin ordenar, repetidos o > 50 → 400 con su texto', async () => {
    const casos = [
      ['ids=', 'ids no válidos'], ['ids=abc', 'ids no válidos'], [`ids=${[GTA6, TREND].sort().reverse().join(',')}`, 'lista no ordenada'],
      [`ids=${GTA6},${GTA6}`, 'ids no válidos'], ['', 'ids no válidos'],
      [`ids=${Array.from({ length: 51 }, (_, i) => `A${B58[i % 58]}${B58[Math.floor(i / 58)]}${'1'.repeat(40)}`).sort().join(',')}`, 'ids no válidos'],
      [`ids=${GTA6}&x=1`, 'parámetro no válido'], [`ids=${GTA6}&ids=${TREND}`, 'parámetro no válido'],
    ];
    for (const [q, texto] of casos) {
      const x = await pedir(`ruta=precios&${q}`);
      assert.equal(x.r.status, 400, q);
      assert.deepEqual(x.json, { error: texto }, q);
    }
  });

  test('Jupiter con 429 → 503 con Retry-After (no se cachea)', async () => {
    fijarFixture((u) => u.includes('/price/v3'), { status: 429, json: {}, headers: {} });
    const x = await pedir(`ruta=precios&ids=${GTA6}`);
    assert.equal(x.r.status, 503);
    assert.equal(x.h('retry-after'), '10');
    assert.equal(x.h('vercel-cdn-cache-control'), null);
  });
});

describe('/api/moneda', () => {
  test('v2 ?c=: 200 con la forma de §2.6, redes con GeckoTerminal y caché exacta', async () => {
    const x = await pedir(`ruta=moneda&c=${GTA6}`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.moneda });
    cumple(x.json, 'moneda', { estricto: true });
    cumple(x.json.moneda, 'moneda_moneda', { estricto: true });
    cumple(x.json.seguridad, 'moneda_seguridad', { estricto: true });
    cumple(x.json.ops, 'moneda_ops', { estricto: true });
    assert.equal(x.json.v, 2);
    assert.equal(x.json.pro, 1);
    assert.deepEqual(x.json.pendiente, []);
    assert.equal(x.json.velas, null);
    assert.equal(x.json.cot, null);
    assert.equal(x.json.moneda.pool, POOL_GTA6, 'el par más líquido de DexScreener');
    assert.equal(x.json.moneda.ent.contrato, GTA6);
    assert.ok(x.json.moneda.icono === '' || x.json.moneda.icono.startsWith('/api/logo?'));
    assert.ok(x.json.moneda.redes.x_otras.some((o) => o.fuente === 'gt' && o.usuario === 'GTA_6_COIN'), 'la X de GT en x_otras');
    assert.equal(x.json.seguridad.holders, 12417);
    assert.equal(x.json.seguridad.gt_verificado, true);
    assert.equal(x.json.seguridad.honeypot, null, '«unknown» de GT no se toma por «no»');
    assert.ok(Array.isArray(x.json.seguridad.shield));
    for (const b of Object.values(x.json.moneda.w)) assert.ok(b.p !== null || b.motivo !== null);
  });

  test('una moneda que ninguna fuente conoce → 404 «no encontrada» cacheado 60 s', async () => {
    const x = await pedir(`ruta=moneda&c=${DESCONOCIDA}`);
    assert.equal(x.r.status, 404);
    assert.deepEqual(x.json, { error: 'no encontrada' });
    comunes(x, { cdn: 'max-age=60' });
  });

  test('si las dos fuentes fallan → 503 (no se sabe si existe)', async () => {
    fijarFixture((u) => u.includes('/tokens/v2/search') || u.includes('dexscreener'), { status: 429, json: {}, headers: {} });
    const x = await pedir(`ruta=moneda&c=${GTA6}`);
    assert.equal(x.r.status, 503);
  });

  test('bloque en error (límite de GeckoTerminal) → seguridad.error y caché corta sin swr', async () => {
    fijarFixture((u) => u.includes('/info'), () => ({ status: 429, json: fixture('gt_429'), headers: {} }));
    const x = await pedir(`ruta=moneda&c=${TREND}`);
    assert.equal(x.r.status, 200);
    assert.deepEqual(x.json.seguridad.error, { causa: 'límite de GeckoTerminal', reintento_s: 60 });
    comunes(x, { cdn: 'max-age=10' });
  });

  test('pendiente (sin presupuesto para la seguridad) → max-age=5', async () => {
    let t = 1793750000;
    fijarReloj({ ahora: () => t, dormir: async () => {} });
    // search tarda «7 s»: ya no queda presupuesto (6 s) para GT info ni Shield.
    fijarFixture((u) => u.includes('/tokens/v2/search'), (u) => {
      t += 7;
      const ids = new URL(u).searchParams.get('query').split(',');
      return { status: 200, json: ids.map((id) => ({ id, symbol: 'X', usdPrice: 1, priceBlockId: 1 })), headers: {} };
    });
    const x = await pedir(`ruta=moneda&c=${GTA6}`);
    assert.equal(x.r.status, 200);
    assert.deepEqual(x.json.pendiente, ['seguridad']);
    comunes(x, { cdn: 'max-age=5' });
  });

  test('parámetros no válidos → 400', async () => {
    for (const [q, texto] of [['c=abc', 'contrato no válido'], ['', 'contrato no válido'], [`c=${GTA6}&m=100`, 'parámetro no válido'],
      [`c=${GTA6}&c=${TREND}`, 'parámetro no válido']]) {
      const x = await pedir(`ruta=moneda&${q}`);
      assert.equal(x.r.status, 400, q);
      assert.deepEqual(x.json, { error: texto }, q);
    }
  });

  test('v1 ?contrato=&pool=: caché de antes; contrato no válido → 400', async () => {
    const x = await pedir(`ruta=moneda&contrato=${GTA6}&pool=`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.moneda_v1 });
    const y = await pedir('ruta=moneda&contrato=no-vale&pool=');
    assert.equal(y.r.status, 400);
    assert.deepEqual(y.json, { error: 'contrato no válido' });
    const z = await pedir(`ruta=moneda&contrato=${GTA6}&pool=xx`);
    assert.deepEqual(z.json, { error: 'pool no válido' });
  });
});

describe('/api/pool', () => {
  test('trades=0: lapsos del pool (m5…h24) y trades null', async () => {
    const x = await pedir(`ruta=pool&c=${GTA6}&p=${POOL_GTA6}&trades=0`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.pool });
    cumple(x.json, 'pool', { estricto: true });
    assert.equal(x.json.trades, null);
    assert.deepEqual(Object.keys(x.json.w), ['m5', 'm15', 'm30', 'h1', 'h6', 'h24']);
    for (const b of Object.values(x.json.w)) {
      assert.equal(b.f, 'gt');
      assert.equal(b.a, 'pool');
      assert.ok(b.aprox.includes('bil') && b.aprox.includes('net'));
    }
    assert.equal(x.json.reserva_usd, 165917.39);
    assert.equal(x.json.liquidez_bloqueada_pct, 100);
  });

  test('trades=1: el minuto de operaciones (truncado o no) con su forma', async () => {
    const x = await pedir(`ruta=pool&c=${TREND}&p=${POOL_TREND}&trades=1`);
    assert.equal(x.r.status, 200);
    cumple(x.json.trades, 'trades', { estricto: true });
    assert.equal(x.json.trades.n, 300);
    assert.equal(x.json.trades.m1.f, 'gtt');
    assert.ok(x.json.trades.m1.nc > 0);
  });

  test('el pool no es de esa moneda → 400; trades=2 → 400; pool desconocido → 404', async () => {
    let x = await pedir(`ruta=pool&c=${TREND}&p=${POOL_GTA6}`);
    assert.equal(x.r.status, 400);
    assert.deepEqual(x.json, { error: 'el pool no es de esa moneda' });
    x = await pedir(`ruta=pool&c=${GTA6}&p=${POOL_GTA6}&trades=2`);
    assert.deepEqual(x.json, { error: 'parámetro no válido' });
    x = await pedir(`ruta=pool&c=${GTA6}&p=x`);
    assert.deepEqual(x.json, { error: 'pool no válido' });
    x = await pedir(`ruta=pool&c=${GTA6}&p=${DESCONOCIDA}`);
    assert.equal(x.r.status, 404);
  });

  test('límite de GeckoTerminal → error en el bloque y max-age=10', async () => {
    fijarFixture((u) => u.includes('/pools/'), () => ({ status: 429, json: fixture('gt_429'), headers: {} }));
    const x = await pedir(`ruta=pool&c=${GTA6}&p=${POOL_GTA6}&trades=1`);
    assert.equal(x.r.status, 200);
    assert.deepEqual(x.json.error, { causa: 'límite de GeckoTerminal', reintento_s: 60 });
    assert.deepEqual(x.json.trades.error, x.json.error);
    comunes(x, { cdn: 'max-age=10' });
  });
});

describe('/api/velas', () => {
  test('r=1m: ≤ 60 puntos rellenados hasta el paso actual, de la más vieja a la más nueva', async () => {
    const x = await pedir(`ruta=velas&c=${GTA6}&p=${POOL_GTA6}&r=1m`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.velas_1m });
    cumple(x.json, 'velas', { estricto: true });
    assert.equal(x.json.res, '1m');
    assert.equal(x.json.aprox, false);
    assert.equal(x.json.puntos.length, 60);
    for (let i = 1; i < x.json.puntos.length; i++) assert.equal(x.json.puntos[i][0] - x.json.puntos[i - 1][0], 60);
    assert.equal(x.json.puntos.at(-1)[0], Math.floor(x.json.ahora / 60) * 60);
    assert.equal(x.json.puntos.filter((p) => p[5] === 0 && p[1] === p[4]).length >= x.json.rellenadas, true);
  });

  test('r=15m: ≤ 673 puntos y su caché; r=5m → 400', async () => {
    const x = await pedir(`ruta=velas&c=${GTA6}&p=${POOL_GTA6}&r=15m`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.velas_15m });
    assert.equal(x.json.res, '15m');
    assert.ok(x.json.puntos.length > 0 && x.json.puntos.length <= 673);
    const y = await pedir(`ruta=velas&c=${GTA6}&p=${POOL_GTA6}&r=5m`);
    assert.deepEqual(y.json, { error: 'resolución no válida' });
  });

  test('velasRellenas: huecos con el cierre anterior y volumen 0, en orden, y solo los últimos', () => {
    const lista = [[1200, 3, 3, 3, 3, 5], [1020, 1, 2, 1, 2, 7], [960, 1, 1, 1, 1, 1]];
    const { puntos, rellenadas } = velasRellenas({ data: { attributes: { ohlcv_list: lista } } }, 60, 60, 1330);
    assert.deepEqual(puntos.map((p) => p[0]), [960, 1020, 1080, 1140, 1200, 1260, 1320]);
    assert.deepEqual(puntos[2], [1080, 2, 2, 2, 2, 0]);
    assert.deepEqual(puntos[6], [1320, 3, 3, 3, 3, 0]);
    assert.equal(rellenadas, 4);
    const corto = velasRellenas({ data: { attributes: { ohlcv_list: lista } } }, 60, 3, 1330);
    assert.deepEqual(corto.puntos.map((p) => p[0]), [1200, 1260, 1320]);
    assert.equal(corto.rellenadas, 2);
    assert.deepEqual(velasRellenas({}, 60, 60, 0), { puntos: [], rellenadas: 0 });
  });
});

describe('/api/seguidas, /api/buscar y /api/venta', () => {
  test('seguidas: candidatos con la forma del universo; las desconocidas no salen', async () => {
    const ids = [GTA6, TREND, DESCONOCIDA].sort();
    const x = await pedir(`ruta=seguidas&c=${ids.join(',')}`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.seguidas });
    cumple(x.json, 'seguidas', { estricto: true });
    assert.deepEqual(x.json.candidatos.map((c) => c.contrato).sort(), [GTA6, TREND].sort());
    for (const c of x.json.candidatos) {
      assert.equal(c.ent.contrato, c.contrato);
      assert.ok(c.redes && Array.isArray(c.redes.avisos));
      for (const l of Object.keys(c.w)) assert.ok(PRO.enumeraciones['lapso.clave_nube'].includes(l));
      assert.equal(c.origen, 'Siguiendo');
    }
    const y = await pedir(`ruta=seguidas&c=${[GTA6, TREND].sort().reverse().join(',')}`);
    assert.equal(y.r.status, 400);
  });

  test('seguidas: si una fuente falla salen las de la otra, con error y caché corta', async () => {
    fijarFixture((u) => u.includes('dexscreener'), { status: 429, json: {}, headers: {} });
    const x = await pedir(`ruta=seguidas&c=${[GTA6, TREND].sort().join(',')}`);
    assert.equal(x.r.status, 200);
    assert.equal(x.json.candidatos.length, 2);
    assert.deepEqual(x.json.error, { causa: 'límite de DexScreener', reintento_s: 60 });
    comunes(x, { cdn: 'max-age=10' });
  });

  test('buscar: ≤ 20 resultados sin xStocks, iconos de /api/logo; q corta → 400', async () => {
    const x = await pedir('ruta=buscar&q=gta');
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.buscar });
    cumple(x.json, 'buscar', { estricto: true });
    assert.ok(x.json.resultados.length >= 1 && x.json.resultados.length <= 20);
    for (const r of x.json.resultados) {
      cumple(r, 'buscar_resultado', { estricto: true });
      assert.ok(r.icono === '' || r.icono.startsWith('/api/logo?'));
    }
    const stocks = await pedir('ruta=buscar&q=stock');
    assert.equal(stocks.json.resultados.filter((r) => /stock/i.test(r.nombre)).length, 0);
    // Jupiter sin hueco (N2): la búsqueda sale de DexScreener, con la misma forma.
    fijarFixture((u) => u.includes('/tokens/v2/search?query=gta'), { status: 429, json: {}, headers: {} });
    reiniciarMemo();
    const dex = await pedir('ruta=buscar&q=gta');
    assert.equal(dex.r.status, 200);
    comunes(dex, { cdn: CDN.buscar });
    assert.ok(dex.json.resultados.length >= 1);
    for (const r of dex.json.resultados) {
      cumple(r, 'buscar_resultado', { estricto: true });
      assert.ok(r.icono === '' || r.icono.startsWith('/api/logo?'));
      assert.equal(r.verificado, false);
    }
    assert.equal(new Set(dex.json.resultados.map((r) => r.contrato)).size, dex.json.resultados.length, 'un resultado por token');
    fijarFixture((u) => u.includes('latest/dex/search'), { status: 429, json: {}, headers: {} });
    reiniciarMemo();
    const nada = await pedir('ruta=buscar&q=gta');
    assert.equal(nada.r.status, 503, 'si las dos fallan, 503');
    limpiarFixtures();
    for (const q of ['a', '', '%3Cscript%3E', 'x'.repeat(45)]) {
      const y = await pedir(`ruta=buscar&q=${q}`);
      assert.deepEqual(y.json, { error: 'búsqueda no válida' }, q);
    }
  });

  test('venta: compra y venta de respaldo (r, ruta, slot) y caché exacta; m y app no válidos → 400', async () => {
    const x = await pedir(`ruta=venta&c=${TREND}&m=100&app=pumpfun`);
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.venta });
    cumple(x.json, 'venta', { estricto: true });
    assert.equal(x.json.venta_ok, true);
    assert.equal(x.json.r, 0.962);
    assert.ok(x.json.slot > 0);
    for (const [q, texto] of [['m=7&app=pumpfun', 'monto no válido'], ['m=100.0&app=pumpfun', 'monto no válido'],
      ['m=100&app=raydium', 'app no válida'], ['m=100', 'app no válida']]) {
      const y = await pedir(`ruta=venta&c=${TREND}&${q}`);
      assert.deepEqual(y.json, { error: texto }, q);
    }
  });

  test('venta sin ruta de compra → venta_ok null y caché corta', async () => {
    const x = await pedir(`ruta=venta&c=${DESCONOCIDA}&m=100&app=pumpfun`);
    assert.equal(x.r.status, 200);
    assert.equal(x.json.venta_ok, null);
    assert.deepEqual(x.json.error, { causa: 'sin ruta en Pump.fun', reintento_s: 30 });
    comunes(x, { cdn: 'max-age=10' });
  });

  test('venta con 429 de Jupiter → error de límite y caché corta', async () => {
    fijarFixture((u) => u.includes('/swap/v1/quote'), { status: 429, json: {}, headers: {} });
    const x = await pedir(`ruta=venta&c=${TREND}&m=50&app=fomo`);
    assert.equal(x.r.status, 200);
    assert.deepEqual(x.json.error, { causa: 'límite de Jupiter', reintento_s: 10 });
    comunes(x, { cdn: 'max-age=10' });
  });
});

describe('/api/grandes, /api/hora, /api/salud y /api/seguir', () => {
  test('grandes: las 14 con su forma; BTC sin X y con $BTC; iconos de /api/logo', async () => {
    const x = await pedir('ruta=grandes');
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.grandes });
    cumple(x.json, 'grandes', { estricto: true });
    assert.equal(x.json.monedas.length, 14);
    for (const m of x.json.monedas) {
      cumple(m, 'grande', { estricto: true });
      if (m.x) cumple(m.x, 'grande_x', { estricto: true });
      assert.ok(m.icono === '' || m.icono.startsWith('/api/logo?'));
      assert.equal(m.buscar_x, `https://x.com/search?q=%24${m.id}&f=live`);
    }
    const btc = x.json.monedas.find((m) => m.id === 'BTC');
    assert.equal(btc.x, null);
    assert.ok(btc.precio > 0, 'precio de Binance (fixture)');
  });

  test('hora: no-store y sin caché de CDN', async () => {
    const x = await pedir('ruta=hora');
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: null, noStore: true });
    cumple(x.json, 'hora', { estricto: true });
    const y = await pedir('ruta=hora&t=1');
    assert.equal(y.r.status, 400);
  });

  test('salud: funcion radar, la instancia, las fuentes y pc.configurado sin edad ni hora del PC', async () => {
    const x = await pedir('ruta=salud');
    assert.equal(x.r.status, 200);
    comunes(x, { cdn: CDN.salud });
    cumple(x.json, 'salud', { estricto: true });
    assert.equal(x.json.funcion, 'radar');
    assert.deepEqual(x.json.pc, { configurado: false });
    assert.match(x.json.instancia.id, /^[A-Za-z0-9]{8}$/);
    assert.ok(x.json.instancia.por_ruta['/api/salud'] >= 1);
    assert.deepEqual(Object.keys(x.json.fuentes), ['jup', 'dex', 'gt', 'bin', 'cg', 'yahoo']);
    assert.equal(x.json.fuentes.jup.base, 'lite-api');
    assert.equal(x.json.fuentes.jup.aviso, undefined, 'fuera de producción, sin aviso');
    process.env.VERCEL_ENV = 'production';
    try {
      const p = await pedir('ruta=salud');
      assert.match(p.json.fuentes.jup.aviso, /^falta JUP_API_KEY/, 'en producción sin clave, el aviso (N2)');
      process.env.JUP_API_KEY = 'clave-de-prueba';
      const c = await pedir('ruta=salud');
      assert.equal(c.json.fuentes.jup.base, 'api');
      assert.equal(c.json.fuentes.jup.aviso, undefined);
    } finally {
      delete process.env.VERCEL_ENV;
      delete process.env.JUP_API_KEY;
    }
    process.env.UPSTASH_REDIS_REST_URL = 'https://ejemplo.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN_LECTURA = 'falso';
    try {
      const y = await pedir('ruta=salud');
      assert.deepEqual(y.json.pc, { configurado: true });
    } finally {
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN_LECTURA;
    }
  });

  test('seguir: POST → 403 «solo en el monitor local»; GET → 405 con Allow: POST', async () => {
    const x = await pedir('ruta=seguir', { method: 'POST', body: '{"c":"x"}' });
    assert.equal(x.r.status, 403);
    assert.deepEqual(x.json, { error: 'solo en el monitor local' });
    const y = await pedir('ruta=seguir');
    assert.equal(y.r.status, 405);
    assert.equal(y.h('allow'), 'POST');
  });
});

after(() => {
  limpiar();
  fijarReloj();
});
