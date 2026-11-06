// Los campos de cada candidato (lib/universo.js → camposWeb y armarCandidato) y la ficha (lib/ficha.js):
// - S5 de la revisión: un número que llega como texto (transactions.h1.buyers de GeckoTerminal, txns de DexScreener)
//   sale null, nunca el texto (la /v1/ lo ponía sin escapar en la ficha);
// - D9: la `t` de los lapsos de Jupiter en w es la hora del dato (ent.t_act = min(updatedAt, hora de search)), no la
//   de la respuesta;
// - con RADAR_FUENTE=fixtures, las fechas de nacimiento se corren como updatedAt: la edad sale la de cuando se guardó.
// Sin red: fetch falso y fixtures.
// Uso: node --test pruebas/api/campos.test.mjs
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { configurarRed } = await import('../../lib/red.js');
const { leerTendencias } = await import('../../lib/fuentes.js');
const { camposWeb, candidatos, horaJupiter } = await import('../../lib/universo.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarLimites } = await import('../../lib/limites.js');
const { reiniciarEstado } = await import('../../lib/estado.js');
const { responderFixture } = await import('../../lib/fixtures.js');

fijarSalida(() => {});
afterEach(() => {
  configurarRed();
  reiniciarMemo();
  reiniciarLimites();
  reiniciarEstado();
  process.env.RADAR_FUENTE = 'fixtures';
});

const MINT = 'GATOxyPMb4Ts9dEXq1aQvTMuHk2ScZbD7nRuTfLwpump';
const HTML = '<a href="https://estafa.example/reclamar">Reclama tu airdrop</a>';

test('S5: un texto donde va un número sale null (y un número en texto, como número)', async () => {
  process.env.RADAR_FUENTE = 'red';
  const pagina = {
    data: [{ attributes: { address: 'PooL1111111111111111111111111111111111111111', name: 'GATO / SOL', base_token_price_usd: '0.0012',
      reserve_in_usd: '90000', market_cap_usd: '1200000', volume_usd: { h1: '50000', h24: '400000' },
      price_change_percentage: { m5: '1', h1: '20', h6: '30', h24: '40' },
      transactions: { h1: { buys: 300, sells: 200, buyers: HTML, sellers: '9' }, h24: { buyers: 1000, sellers: { x: 1 } } },
      pool_created_at: new Date(Date.now() - 5 * 3600e3).toISOString() },
    relationships: { base_token: { data: { id: `solana_${MINT}` } }, dex: { data: { id: 'pumpswap' } } } }],
    included: [{ id: `solana_${MINT}`, attributes: { symbol: 'GATO', name: 'Gato', image_url: 'https://ipfs.io/ipfs/x' } }],
  };
  configurarRed({ fetch: async () => new Response(JSON.stringify(pagina), { status: 200, headers: { 'content-type': 'application/json' } }) });
  const filas = await leerTendencias();
  const fila = filas.find((x) => x.contrato === MINT);
  assert.equal(fila.compradores_h1, null);
  assert.equal(fila.vendedores_h1, 9);
  assert.equal(fila.vendedores_24h, null);
  const c = candidatos({ tendencias: filas }).map(camposWeb).find((x) => x.contrato === MINT);
  assert.equal(c.compradores_h1, null);
  assert.equal(c.vendedores_h1, 9);

  const raro = camposWeb({ contrato: MINT, simbolo: 'GATO', precio: '<b>1</b>', liquidez: '5000.4', holders: true, traders_h1: [3],
    cambio_h1: 'NaN', edad_horas: '2', puntuacion: 'mucho', compras_vol_h1: { a: 1 } });
  assert.equal(raro.precio, null);
  assert.equal(raro.liquidez, 5000);
  assert.equal(raro.holders, null);
  assert.equal(raro.traders_h1, null);
  assert.equal(raro.cambio_h1, null);
  assert.equal(raro.edad_horas, 2);
  assert.equal(raro.puntuacion, 0);
  assert.equal(raro.nivel, 'debil');
  assert.equal(raro.compras_vol_h1, null);
});

test('S5: en /api/estado ningún campo numérico de los candidatos es texto', async () => {
  const r = await radar.fetch(new Request('http://127.0.0.1:3133/api/radar?ruta=estado'));
  const estado = JSON.parse(await r.text());
  const numericos = ['precio', 'liquidez', 'mcap', 'volumen_h1', 'volumen_24h', 'cambio_m5', 'cambio_h1', 'cambio_h6', 'cambio_24h',
    'compras_vol_h1', 'ventas_vol_h1', 'traders_h1', 'compradores_h1', 'vendedores_h1', 'organico', 'holders', 'holders_cambio_h1',
    'holders_cambio_24h', 'top_holders_pct', 'edad_horas', 'puntuacion'];
  for (const c of estado.candidatos) {
    for (const k of numericos) assert.ok(c[k] === null || (typeof c[k] === 'number' && Number.isFinite(c[k])), `${c.contrato}.${k}: ${c[k]}`);
  }
});

test('D9: la hora de los lapsos de Jupiter en w es la del dato (ent.t_act), en /api/estado y en /api/moneda', async () => {
  const r = await radar.fetch(new Request('http://127.0.0.1:3133/api/radar?ruta=estado'));
  const estado = JSON.parse(await r.text());
  let vistos = 0;
  for (const c of estado.candidatos) {
    const bloques = Object.values(c.w || {}).filter((b) => b && b.f === 'jup');
    if (!bloques.length || !Number.isFinite(c.ent?.t_act)) continue;
    for (const b of bloques) assert.equal(b.t, c.ent.t_act, `${c.contrato}: ${b.t} ≠ ${c.ent.t_act}`);
    assert.ok(c.ent.t_act < estado.generado, 'el dato es anterior a la respuesta');
    vistos++;
  }
  assert.ok(vistos >= 40, `${vistos} candidatos con lapsos de Jupiter`);

  const c = estado.candidatos.find((x) => Object.values(x.w || {}).some((b) => b && b.f === 'jup') && Number.isFinite(x.ent?.t_act));
  const m = JSON.parse(await (await radar.fetch(new Request(`http://127.0.0.1:3133/api/radar?ruta=moneda&c=${c.contrato}`))).text());
  const deJup = Object.values(m.moneda.w || {}).filter((b) => b && b.f === 'jup');
  assert.ok(deJup.length > 0);
  for (const b of deJup) assert.equal(b.t, m.moneda.ent.t_act);
});

test('horaJupiter: el mínimo de updatedAt y la hora de search; null sin ninguna', () => {
  assert.equal(horaJupiter({ actualizado_en: 100, t_stats: 115 }), 100);
  assert.equal(horaJupiter({ actualizado_en: 130, t_stats: 115 }), 115);
  assert.equal(horaJupiter({ actualizado_en: null, t_stats: 115 }), 115);
  assert.equal(horaJupiter({}), null);
  assert.equal(horaJupiter(null), null);
});

test('fixtures: la edad de cada moneda es la de cuando se guardó (createdAt, firstPool y pairCreatedAt corridos)', async () => {
  const r = await radar.fetch(new Request('http://127.0.0.1:3133/api/radar?ruta=estado'));
  const estado = JSON.parse(await r.text());
  const edad = (nombre) => estado.candidatos.find((c) => c.nombre === nombre)?.edad_horas;
  assert.ok(edad('Stonkies') < 0.5, `Stonkies: ${edad('Stonkies')} h`);
  assert.ok(edad('Mini Pekka') < 1.2, `Mini Pekka: ${edad('Mini Pekka')} h`);
  assert.ok(edad('A Meme Dog') > 1.5 && edad('A Meme Dog') < 2.2, `A Meme Dog: ${edad('A Meme Dog')} h`);

  // Una hora después, todo nace una hora después: la edad no cambia.
  const t = Date.now() / 1000;
  const listas = [t, t + 3600].map((x) => responderFixture('https://lite-api.jup.ag/tokens/v2/toptrending/1h?limit=100', x).json);
  const [a, b] = listas.map((l) => l.find((x) => x.createdAt && x.firstPool?.createdAt));
  assert.equal(Date.parse(b.createdAt) - Date.parse(a.createdAt), 3600e3);
  assert.equal(Date.parse(b.firstPool.createdAt) - Date.parse(a.firstPool.createdAt), 3600e3);
  const id = a.id;
  const pares = [t, t + 3600].map((x) => responderFixture(`https://api.dexscreener.com/tokens/v1/solana/${id}`, x).json);
  if (pares[0].length) assert.equal(pares[1][0].pairCreatedAt - pares[0][0].pairCreatedAt, 3600e3);
  const precios = [t, t + 3600].map((x) => responderFixture(`https://lite-api.jup.ag/price/v3?ids=${id}`, x).json[id]);
  assert.equal(Date.parse(precios[1].createdAt) - Date.parse(precios[0].createdAt), 3600e3);
});
