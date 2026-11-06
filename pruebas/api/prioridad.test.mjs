// /api/precios y la prioridad de Jupiter (§2.5 y §5.4 de spec-radar-pro.md; S1 y N5 de la revisión): la P0 es solo
// de la lista canónica del último estado de la instancia. Una lista inventada (SOL + 6 al azar, o 6 sin SOL) daba P0
// y, con 4 a la vez, dejaba sin hueco a search del universo (P1) y a Shield (P2). Ahora da 400 sin llamar a nadie.
// El estado se construye con los fixtures; las listas, en modo «red» con el limitador de verdad y un fetch falso que
// responde los fixtures: nada sale de este proceso.
// Uso: node --test pruebas/api/prioridad.test.mjs
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { afterEach, before, beforeEach, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { configurarRed } = await import('../../lib/red.js');
const jupiter = await import('../../lib/jupiter.js');
const { limitador, reiniciarLimites } = await import('../../lib/limites.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { CANONICA, canonicaDe, recordarCanonica, reiniciarEstado, tipoListaPrecios } = await import('../../lib/estado.js');
const { planPrecios } = await import('../../lib/rutas/precios.js');
const { fetchDeFixtures } = await import('../../lib/fixtures.js');
const { fijarSalida, reiniciarRegistro } = await import('../../lib/registro.js');

const SOL = 'So11111111111111111111111111111111111111112';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
let semilla = 7;
const azar = () => {
  semilla = (semilla * 1103515245 + 12345) % 2147483648;
  return semilla / 2147483648;
};
const inventado = () => Array.from({ length: 44 }, () => B58[Math.floor(azar() * 58)]).join('');
const inventados = (n) => Array.from({ length: n }, inventado);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function pedir(consulta) {
  const r = await radar.fetch(new Request(`http://127.0.0.1:3133/api/radar?${consulta}`));
  const buf = Buffer.from(await r.arrayBuffer());
  const texto = (r.headers.get('content-encoding') === 'gzip' ? gunzipSync(buf) : buf).toString('utf8');
  return { status: r.status, json: texto ? JSON.parse(texto) : null };
}
const precios = (ids) => pedir(`ruta=precios&ids=${[...ids].sort().join(',')}`);

let llamadas = [];
let prioridades = [];
// Modo «red» con el limitador de verdad (recién creado) y un fetch falso que tarda 30 ms en responder los fixtures.
function modoRed() {
  process.env.RADAR_FUENTE = 'red';
  reiniciarLimites();
  reiniciarMemo();
  llamadas = [];
  prioridades = [];
  const lim = limitador('jup');
  const pedirOriginal = lim.pedir.bind(lim);
  lim.pedir = (prioridad, espera_ms) => {
    prioridades.push(prioridad);
    return pedirOriginal(prioridad, espera_ms);
  };
  const deFixtures = fetchDeFixtures();
  configurarRed({ fetch: async (url) => {
    llamadas.push(new URL(url));
    await espera(30);
    return deFixtures(url);
  } });
}
const llamadasPrecio = () => llamadas.filter((u) => u.pathname === '/price/v3');

// Un estado de verdad (fixtures) para que la instancia conozca su canónica.
let contratos = [];
async function conEstado() {
  process.env.RADAR_FUENTE = 'fixtures';
  const e = await pedir('ruta=estado');
  assert.equal(e.status, 200);
  contratos = e.json.candidatos.map((c) => c.contrato);
  assert.ok(contratos.length > 62, `${contratos.length} candidatos`);
  modoRed();
}

before(() => {
  fijarSalida(() => {});
  reiniciarRegistro();
});
beforeEach(() => {
  reiniciarEstado();
  reiniciarMemo();
  reiniciarLimites();
  process.env.RADAR_FUENTE = 'fixtures';
});
afterEach(() => {
  configurarRed();
  process.env.RADAR_FUENTE = 'fixtures';
});

describe('listas inventadas (el caso del guion de la revisión)', () => {
  test('SOL + 6 al azar o 6 sin SOL, 4 a la vez: 400 «ids no válidos» sin llamar a Jupiter, y search del universo entra', async () => {
    await conEstado();
    for (const armar of [() => [SOL, ...inventados(6)], () => inventados(6), () => [SOL, ...inventados(49)]]) {
      const ataque = Array.from({ length: 4 }, () => precios(armar()));
      const universo = jupiter.search([SOL, ...contratos.slice(0, 20)], { prioridad: jupiter.PRIORIDAD_JUP.universo });
      for (const r of await Promise.all(ataque)) {
        assert.equal(r.status, 400);
        assert.deepEqual(r.json, { error: 'ids no válidos' });
      }
      assert.ok((await universo).tokens.length > 0, 'search del universo (P1) tuvo hueco');
      assert.equal(llamadasPrecio().length, 0, 'ninguna lista inventada llega a Jupiter');
      modoRed();
    }
  });

  test('4 listas de extras (5 al azar, P4) a la vez: dejan el hueco de la reserva y search del universo entra', async () => {
    await conEstado();
    const ataque = Array.from({ length: 4 }, () => precios(inventados(5)));
    await espera(5);
    const universo = jupiter.search([SOL, ...contratos.slice(0, 20)], { prioridad: jupiter.PRIORIDAD_JUP.universo });
    const st = (await Promise.all(ataque)).map((r) => r.status).sort();
    assert.ok((await universo).tokens.length > 0, 'search del universo (P1) tuvo hueco');
    assert.deepEqual(st, [200, 200, 200, 503], 'la reserva de P4 deja 1 de 4 huecos libre');
    assert.deepEqual([...new Set(prioridades)].sort(), [1, 4]);
  });
});

describe('qué lista lleva qué prioridad', () => {
  test('la canónica del último estado: P0 y una llamada; las extras (≤ 5): P4 con SOL añadido', async () => {
    await conEstado();
    const canon = canonicaDe(contratos);
    const r = await precios(canon);
    assert.equal(r.status, 200);
    assert.ok(Object.keys(r.json.m).length > 10);
    assert.ok(r.json.sol && r.json.sol[0] > 0);
    assert.deepEqual(prioridades, [0]);
    assert.deepEqual(llamadasPrecio().map((u) => u.searchParams.get('ids')), [canon.join(',')]);

    const extras = [contratos[60], contratos[61]].sort();
    const x = await precios(extras);
    assert.equal(x.status, 200);
    assert.deepEqual(prioridades, [0, 4]);
    assert.equal(llamadasPrecio()[1].searchParams.get('ids'), [...extras, SOL].sort().join(','));
    // Una lista de ≤ 5 con SOL ya no es «la canónica»: P4.
    await precios([SOL, contratos[62]]);
    assert.deepEqual(prioridades, [0, 4, 4]);
  });

  test('la canónica de un estado anterior o una lista de ids conocidos: con la llamada de la canónica actual (P0, una sola)', async () => {
    await conEstado();
    const ahora = Date.now() / 1000;
    const viejos = [...contratos];
    [viejos[48], viejos[52]] = [viejos[52], viejos[48]];
    recordarCanonica(viejos, ahora - 60);
    recordarCanonica(contratos, ahora);
    const actual = canonicaDe(contratos), vieja = canonicaDe(viejos);
    assert.notDeepEqual(actual, vieja);
    assert.equal(tipoListaPrecios(vieja).tipo, 'conocida');

    const a = await precios(actual);
    const v = await precios(vieja);
    const conocida = await precios([SOL, ...contratos.slice(30, 40)]);
    for (const r of [a, v, conocida]) assert.equal(r.status, 200);
    assert.equal(llamadasPrecio().length, 1, 'las tres salen de la misma llamada (memo de 5 s)');
    assert.equal(llamadasPrecio()[0].searchParams.get('ids'), actual.join(','));
    assert.deepEqual(prioridades, [0]);
    // Lo que ya no está en la canónica actual no sale; lo demás, igual que en ella.
    assert.ok(!(contratos[52] in v.json.m));
    for (const [id, tupla] of Object.entries(v.json.m)) assert.deepEqual(tupla, a.json.m[id]);
    for (const id of Object.keys(conocida.json.m)) assert.ok(contratos.slice(30, 40).includes(id));
  });

  test('sin estado reciente en la instancia: más de 5 con SOL va con P4 (su propia llamada); sin SOL, 400', async () => {
    modoRed();
    const lista = [SOL, ...inventados(8)];
    const r = await precios(lista);
    assert.equal(r.status, 200);
    assert.deepEqual(prioridades, [4]);
    assert.equal(llamadasPrecio()[0].searchParams.get('ids'), [...lista].sort().join(','));
    const sinSol = await precios(inventados(8));
    assert.equal(sinSol.status, 400);
    assert.equal(llamadasPrecio().length, 1);
  });

  test('tipoListaPrecios y planPrecios: la canónica caduca a los CANONICA.vida_s', () => {
    const t = 1793750000;
    const universo = inventados(80);
    recordarCanonica(universo, t);
    const canon = canonicaDe(universo);
    assert.equal(canon.length, 50);
    assert.equal(tipoListaPrecios(canon, t + 10).tipo, 'canonica');
    assert.equal(planPrecios(canon, t + 10).prioridad, jupiter.PRIORIDAD_JUP.precios);
    assert.equal(tipoListaPrecios([SOL, ...universo.slice(60, 70)].sort(), t + 10).tipo, 'conocida');
    assert.equal(tipoListaPrecios([SOL, ...inventados(6)].sort(), t + 10).tipo, 'desconocida');
    assert.equal(planPrecios([SOL, ...inventados(6)].sort(), t + 10), null);
    assert.equal(tipoListaPrecios(canon, t + CANONICA.vida_s + 1).tipo, 'sin_estado');
    assert.equal(planPrecios(canon, t + CANONICA.vida_s + 1).prioridad, jupiter.PRIORIDAD_JUP.extras);
  });
});
