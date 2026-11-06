// Respuestas 200 vacías o con otra forma (N6 de la revisión): una lista de Jupiter `[]`, una página de GeckoTerminal
// sin `data` o un price v3 sin ningún precio cuentan como error, y el memo sirve la última copia buena (como con un
// 503). Antes, un `[]` de las listas se guardaba 120 s como dato bueno y el universo caía de 80 a 2–23 monedas.
// Reloj simulado y fetch falso que responde los fixtures: nada sale de este proceso.
// Uso: node --test pruebas/api/vacias.test.mjs
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

process.env.RADAR_FUENTE = 'red';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { configurarRed } = await import('../../lib/red.js');
const jupiter = await import('../../lib/jupiter.js');
const gt = await import('../../lib/gt.js');
const { fijarReloj } = await import('../../lib/reloj.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { fetchDeFixtures } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarLimites } = await import('../../lib/limites.js');
const { reiniciarEstado } = await import('../../lib/estado.js');

const SOL = 'So11111111111111111111111111111111111111112';
let T = 1793750000;
let falla = null;   // (url) => Response | null
const json = (cuerpo) => new Response(JSON.stringify(cuerpo), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  T = 1793750000;
  fijarReloj({ ahora: () => T, dormir: (ms) => { T += ms / 1000; return Promise.resolve(); } });
  fijarSalida(() => {});
  reiniciarMemo();
  reiniciarLimites();
  reiniciarEstado();
  falla = null;
  const base = fetchDeFixtures({ reloj: () => T });
  configurarRed({ fetch: async (u, o) => (falla && falla(String(u))) || base(u, o) });
});
afterEach(() => {
  configurarRed();
  fijarReloj();
});

const candidatos = async () => {
  const r = await radar.fetch(new Request('http://127.0.0.1:3133/api/radar?ruta=estado'));
  return r.status === 200 ? JSON.parse(await r.text()).candidatos.length : r.status;
};

test('un `[]` de las listas de Jupiter no vacía el universo: vale la copia, como con un 503', async () => {
  const antes = await candidatos();
  assert.ok(antes >= 60, `${antes} candidatos`);
  const listas = /\/tokens\/v2\/(toptrending|toporganicscore|toptraded)\//;
  for (const cuerpo of ['[]', '{}', 'null']) {
    T += 125;
    falla = (u) => (listas.test(u) ? new Response(cuerpo, { status: 200, headers: { 'content-type': 'application/json' } }) : null);
    assert.equal(await candidatos(), antes, `con ${cuerpo}`);
    falla = null;
    T += 15;
    assert.equal(await candidatos(), antes, `con ${cuerpo}, 15 s después`);
  }
  reiniciarLimites();
  falla = (u) => (listas.test(u) ? json([]) : null);
  await assert.rejects(jupiter.lista('toptraded', '6h', 10), /respuesta vacía/, 'sin copia: error, no una lista vacía');
});

test('una página de GeckoTerminal sin `data` (o una de tendencias vacía) no pisa la copia', async () => {
  const [p1] = await gt.tendencias();
  assert.ok(p1 && p1.json.data.length > 0);
  for (const cuerpo of [{}, { data: [] }, { data: null }]) {
    T += 121;
    falla = (u) => (u.includes('/trending_pools?page=1') ? json(cuerpo) : null);
    const [otra] = await gt.tendencias();
    assert.deepEqual(otra, p1, JSON.stringify(cuerpo));
  }
  reiniciarLimites();
  falla = (u) => (u.includes('/pools/') ? json({}) : null);
  await assert.rejects(gt.pool('PooLsinData1111111111111111111111111111111'), /respuesta vacía/);
});

test('price v3 sin ningún precio es un error: la copia (si hay) o 503, nunca una lista vacía', async () => {
  const ids = [SOL];
  const bueno = await jupiter.precios(ids);
  assert.ok(Number(bueno.datos[SOL].usdPrice) > 0);
  T += 6;
  falla = (u) => (u.includes('/price/v3') ? json({}) : null);
  assert.deepEqual(await jupiter.precios(ids), bueno, 'la copia buena');
  reiniciarMemo();
  T += 6;
  await assert.rejects(jupiter.precios(ids), /respuesta vacía/);
  const r = await radar.fetch(new Request(`http://127.0.0.1:3133/api/radar?ruta=precios&ids=${SOL}`));
  assert.equal(r.status, 503);
});
