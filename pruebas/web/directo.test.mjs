// P8 · Cupo y modos (§1.4, §5.2 y §5.3 de spec-radar-pro.md): web/directo.js y su uso en web/fuente.js.
// Sin red: fetch falso, tiempo simulado y localStorage falso.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Almacen } from '../../web/almacen.js';
import {
  BASES, CupoJupiter, Directo, ErrorJupiter, ESPERAS_MIN, FALLOS_RED_RESPALDO, PRIORIDADES, Verificador, montoEstandar,
  ordenIds, urlCompra,
} from '../../web/directo.js';
import {
  AlmacenamientoFalso, Escenario, Reloj, SOL, T0, arrancar, avanzarTocando, candidatosEjemplo, crearMotor, mintValido,
  responder,
} from './simulador.test.mjs';

const GATO = mintValido('GATOxyPMb4Ts9dEXq1aQvTMuHk2ScZbD7nRuTfLwpump');
const B58 = ['123456789', 'ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz'].join('');
const mint = (i) => `Mint${B58[Math.floor(i / 58) % 58]}${B58[i % 58]}abcdefghijkmnopqrstuvwxyzABCDEFGH`;

function cupoCon(t0 = T0) {
  const local = new AlmacenamientoFalso();
  const almacen = new Almacen({ local, idb: null });
  let t = t0;
  const cupo = new CupoJupiter({ almacen, ahora: () => t });
  return { cupo, almacen, local, poner: (x) => { t = x; }, ahora: () => t };
}
const resp = (status, restantes = null, reset = null) => {
  const h = {};
  if (restantes !== null) h['x-ratelimit-remaining'] = String(restantes);
  if (reset !== null) h['x-ratelimit-reset'] = String(reset);
  return responder(status, status === 200 ? {} : { error: 'x' }, h);
};

test('P8: tres respuestas seguidas con restantes ≤ 1 pasan a respaldo (5 min la primera vez)', () => {
  const { cupo, local } = cupoCon();
  cupo.registrar(resp(200, 1, T0 + 10), T0);
  cupo.registrar(resp(200, 0, T0 + 10), T0 + 1);
  assert.equal(cupo.modo, 'directo');
  cupo.registrar(resp(200, 2, T0 + 10), T0 + 2);             // una buena en medio vuelve a contar desde cero
  cupo.registrar(resp(200, 1, T0 + 10), T0 + 3);
  cupo.registrar(resp(200, 1, T0 + 10), T0 + 4);
  assert.equal(cupo.modo, 'directo');
  cupo.registrar(resp(200, 0, T0 + 10), T0 + 5);
  assert.equal(cupo.modo, 'respaldo');
  assert.equal(cupo.hasta, T0 + 5 + 5 * 60);
  const guardado = JSON.parse(local.getItem('radar2.cupo'));
  assert.deepEqual(guardado, { modo: 'respaldo', nivel: 0, hasta: T0 + 305, t_directo: null });
});

test('P8: dos 429 en 120 s pasan a respaldo; un 429 pausa hasta reset + 0,5 (entre 1 y 15 s)', () => {
  const { cupo } = cupoCon();
  cupo.registrar(resp(429, 0, T0 + 4), T0);
  assert.equal(cupo.pausaHasta, T0 + 4.5);
  assert.equal(cupo.puede(0, T0 + 4), false);
  assert.equal(cupo.modo, 'directo');
  cupo.registrar(resp(429, null, null), T0 + 100);            // sin reset: 10 s
  assert.equal(cupo.pausaHasta, T0 + 110);
  assert.equal(cupo.modo, 'respaldo');
  const { cupo: otro } = cupoCon();
  otro.registrar(resp(429, 0, T0 + 99), T0);
  assert.equal(otro.pausaHasta, T0 + 15);                     // acotado a 15 s
  otro.registrar(resp(429, 0, T0 + 200), T0 + 121);           // el anterior ya salió de los 120 s
  assert.equal(otro.modo, 'directo');
});

test('P8: las tres condiciones de puede(): pausa, < 3 propias en 10 s y restantes', () => {
  const { cupo } = cupoCon();
  for (const t of [T0, T0 + 1, T0 + 2]) {
    assert.equal(cupo.puede(0, t), true);
    cupo.tomar(t);
  }
  assert.equal(cupo.puede(0, T0 + 9.9), false);
  assert.equal(cupo.puede(0, T0 + 10.01), true);              // la de T0 ya salió de la ventana
  assert.equal(cupo.proximoHueco(T0 + 5) >= T0 + 10, true);
  assert.equal(cupo.puede(0, T0 + 10.01, 2), false);          // dos seguidas no caben
  cupo.registrar(resp(200, 1, T0 + 30), T0 + 20);
  assert.equal(cupo.puede(0, T0 + 25), false);                // restantes 1 y el reset no llegó
  assert.equal(cupo.puede(0, T0 + 30.5), true);               // ahora ≥ reset + 0,5
  cupo.registrar(resp(200, 4, T0 + 40), T0 + 31);
  assert.equal(cupo.puede(0, T0 + 31), true);
});

test('P8: dos sondas separadas 10 s; una sola con restantes ≥ 3 no basta', () => {
  const { cupo } = cupoCon();
  cupo.registrar(resp(429, 0, T0 + 1), T0);
  cupo.registrar(resp(429, 0, T0 + 3), T0 + 2);
  assert.equal(cupo.modo, 'respaldo');
  assert.equal(cupo.revisar(T0 + 200), 'respaldo');
  assert.equal(cupo.revisar(T0 + 302), 'sonda');
  assert.equal(cupo.tocaSonda(T0 + 302), true);
  cupo.registrar(resp(200, 4, T0 + 310), T0 + 302);
  assert.equal(cupo.modo, 'sonda');                           // una sola no basta
  assert.equal(cupo.tocaSonda(T0 + 305), false);              // la segunda, a los 10 s
  assert.equal(cupo.tocaSonda(T0 + 312), true);
  cupo.registrar(resp(200, 3, T0 + 320), T0 + 312);
  assert.equal(cupo.modo, 'directo');
  assert.equal(cupo.tDirecto, T0 + 312);
  // Una sonda mala (restantes 2) alarga la espera.
  const { cupo: c2 } = cupoCon();
  c2.registrar(resp(200, 1), T0); c2.registrar(resp(200, 1), T0 + 1); c2.registrar(resp(200, 1), T0 + 2);
  c2.revisar(T0 + 400);
  c2.registrar(resp(200, 5), T0 + 400);
  c2.registrar(resp(200, 2), T0 + 410);
  assert.equal(c2.modo, 'respaldo');
  assert.equal(c2.hasta, T0 + 410 + 10 * 60);
  // Un error de red en una sonda también.
  c2.revisar(T0 + 2000);
  c2.errorRed(T0 + 2000);
  assert.equal(c2.modo, 'respaldo');
  assert.equal(c2.hasta, T0 + 2000 + 20 * 60);
});

test('P8: esperas 5 → 10 → 20 → 60 min guardadas en radar2.cupo; vuelven a 5 tras 60 min seguidos en directo', () => {
  const { cupo, almacen, local } = cupoCon();
  let t = T0;
  const caer = () => { for (let i = 0; i < 3; i++) cupo.registrar(resp(200, 0), t + i); t += 3; };
  const volver = () => {
    t = cupo.hasta + 1;
    cupo.revisar(t);
    cupo.registrar(resp(200, 4), t);
    t += 10;
    cupo.registrar(resp(200, 4), t);
    assert.equal(cupo.modo, 'directo');
  };
  const esperas = [];
  for (let i = 0; i < 5; i++) {
    caer();
    esperas.push(Math.round((cupo.hasta - (t - 1)) / 60));
    assert.deepEqual(JSON.parse(local.getItem('radar2.cupo')).nivel, Math.min(i, 3));
    // Una recarga (otro CupoJupiter con el mismo almacén) sigue en respaldo hasta el mismo «hasta».
    const recarga = new CupoJupiter({ almacen, ahora: () => t });
    assert.equal(recarga.modo, 'respaldo');
    assert.equal(recarga.hasta, cupo.hasta);
    volver();
    t += 600;                                                  // 10 min en directo: vuelve a caer antes de 60
  }
  assert.deepEqual(esperas, [5, 10, 20, 60, 60]);
  assert.deepEqual(ESPERAS_MIN, [5, 10, 20, 60]);
  t += 3600;                                                   // 60 min seguidos en directo
  cupo.revisar(t);
  assert.equal(cupo.nivel, 0);
  assert.equal(JSON.parse(local.getItem('radar2.cupo')).nivel, 0);
  caer();
  assert.equal(Math.round((cupo.hasta - (t - 1)) / 60), 5);
  // Al recargar con la espera ya vencida, empieza en sonda (no en directo).
  const tarde = new CupoJupiter({ almacen, ahora: () => cupo.hasta + 5 });
  assert.equal(tarde.modo, 'sonda');
});

test('P8: nunca más de 3 llamadas propias en 10 s, con muchas peticiones a la vez', async () => {
  const reloj = new Reloj();
  const red = new Escenario(reloj, { latenciaMs: 50 });
  const d = new Directo({ fetch: red.fetch, ahora: () => reloj.s, temporizador: reloj, almacen: new Almacen({ local: new AlmacenamientoFalso(), idb: null }) });
  const pedidos = [];
  for (let i = 0; i < 12; i++) pedidos.push(d.precios([SOL], 60).then(() => 'ok', (e) => e.causa));
  await reloj.avanzar(70000);
  const r = await Promise.all(pedidos);
  assert.equal(r.filter((x) => x === 'ok').length, 12);
  const tiempos = red.llamadasA('lite-api.jup.ag').map((x) => x.t);
  for (const t of tiempos) assert.ok(tiempos.filter((x) => x > t - 10 && x <= t).length <= 3, `más de 3 en 10 s en ${t}`);
  assert.ok(tiempos.at(-1) - tiempos[0] >= 30);
});

test('P8: prioridades: con el cupo lleno sale primero el precio, después la venta y al final el slot', async () => {
  const reloj = new Reloj();
  const red = new Escenario(reloj, { latenciaMs: 0 });
  const d = new Directo({ fetch: red.fetch, ahora: () => reloj.s, temporizador: reloj });
  for (let i = 0; i < 3; i++) d.cupo.tomar(reloj.s);           // cupo lleno durante 10 s
  const orden = [];
  d.hueco(PRIORIDADES.slot, 60).then(() => orden.push('slot'));
  d.hueco(PRIORIDADES.venta, 60).then(() => orden.push('venta'));
  d.hueco(PRIORIDADES.precio, 60).then(() => orden.push('precio'));
  d.hueco(PRIORIDADES.ficha, 60).then(() => orden.push('ficha'));
  await reloj.avanzar(10500);
  assert.deepEqual(orden, ['precio', 'ficha', 'venta']);       // 3 huecos a los 10 s
  await reloj.avanzar(10500);
  assert.deepEqual(orden, ['precio', 'ficha', 'venta', 'slot']);
  // Sin hueco a tiempo: ErrorJupiter('sin hueco').
  for (let i = 0; i < 3; i++) d.cupo.tomar(reloj.s);
  const e = d.hueco(PRIORIDADES.slot, 2).catch((x) => x);
  await reloj.avanzar(3000);
  assert.ok((await e) instanceof ErrorJupiter);
  // En respaldo no sale nada a Jupiter.
  d.cupo.entrarRespaldo(reloj.s, false);
  const e2 = d.precios([SOL], 5).catch((x) => x.causa);
  await reloj.avanzar(100);
  assert.equal(await e2, 'respaldo');
});

test('P8: orden de ids: SOL, ficha, SÍ, pre-SÍ, visibles, ★ (≤ 10) y el resto; con 30 ★ el SÍ fuera de pantalla entra', () => {
  const universo = Array.from({ length: 80 }, (_, i) => mint(i));
  const estrellas = Array.from({ length: 30 }, (_, i) => mint(100 + i));
  const si = mint(70);                                         // en SÍ, fuera de pantalla y lejos en el universo
  const ids = ordenIds({ ficha: mint(200), si: [si], presi: [mint(71)], visibles: universo.slice(0, 20), seguidas: estrellas, resto: universo });
  assert.equal(ids.length, 50);
  assert.equal(ids[0], SOL);
  assert.equal(ids[1], mint(200));
  assert.equal(ids[2], si);
  assert.equal(ids[3], mint(71));
  assert.deepEqual(ids.slice(4, 24), universo.slice(0, 20));
  assert.deepEqual(ids.slice(24, 34), estrellas.slice(0, 10));  // ★ como mucho 10
  assert.deepEqual(ids.slice(34), universo.slice(20, 36));
  assert.equal(new Set(ids).size, 50);
  // Contratos repetidos o no válidos no entran.
  assert.deepEqual(ordenIds({ si: [SOL, 'no-es-un-contrato', mint(1)], visibles: [mint(1)] }), [SOL, mint(1)]);
});

test('P8: verificador: orden de §5.2, monedas apartadas tras 2 compras sin ruta y en respaldo solo (1)–(3)', () => {
  const v = new Verificador();
  const t = T0;
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(mint);
  // (1) SÍ con venta de más de 510 s va primero aunque haya pre-SÍ sin venta.
  v.guardar(a, { venta_ok: true, t: t - 600, r: 0.96, m: 100, app: 'pumpfun' });
  assert.equal(v.elegir({ si: [a], presi: [b], seguidas: [c], noNo: [d] }, t), a);
  v.guardar(a, { venta_ok: true, t: t - 100, r: 0.96, m: 100, app: 'pumpfun' });
  assert.equal(v.elegir({ si: [a], presi: [b], seguidas: [c], noNo: [d] }, t), b);       // (2)
  v.guardar(b, { venta_ok: true, t: t - 10, r: 0.96, m: 100, app: 'pumpfun' });
  assert.equal(v.elegir({ si: [a], presi: [b], ficha: e, tCotFicha: t - 40, seguidas: [c], noNo: [d] }, t), e);   // (3)
  assert.equal(v.elegir({ si: [a], presi: [b], ficha: e, tCotFicha: t - 5, seguidas: [c], noNo: [d] }, t), c);   // (4)
  assert.equal(v.elegir({ seguidas: [], noNo: [d] }, t), d);  // (5)
  assert.equal(v.elegir({ seguidas: [c], noNo: [d], respaldo: true }, t), null);
  // Dos compras sin ruta seguidas: apartada 30 min.
  v.sinRuta(d, t);
  assert.equal(v.apartada(d, t), false);
  v.sinRuta(d, t + 1);
  assert.equal(v.apartada(d, t + 2), true);
  assert.equal(v.elegir({ noNo: [d] }, t + 2), null);
  assert.equal(v.elegir({ noNo: [d] }, t + 1802), d);
  // La venta fallida suma fallos; la buena los pone a cero.
  v.guardar(c, { venta_ok: false, t, m: 100, app: 'pumpfun' });
  v.guardar(c, { venta_ok: false, t: t + 1, m: 100, app: 'pumpfun' });
  assert.equal(v.venta(c).fallos, 2);
  v.guardar(c, { venta_ok: true, t: t + 2, r: 0.9, m: 100, app: 'pumpfun' });
  assert.deepEqual(v.venta(c), { ok: true, t: t + 2, r: 0.9, m: 100, app: 'pumpfun', fallos: 0, trampa: false });
});

test('P8: cotizar: compra y venta con la ruta de Pump.fun, r = vuelta / entrada, slot y trampa', async () => {
  const reloj = new Reloj();
  const red = new Escenario(reloj, { latenciaMs: 10 });
  const slots = [];
  const d = new Directo({ fetch: red.fetch, ahora: () => reloj.s, temporizador: reloj, alSlot: (s, t) => slots.push([s, t]) });
  const ent = candidatosEjemplo().find((c) => c.simbolo === 'GATO').ent;
  const cfg = { umbrales: { venta_trampa: 0.75 } };
  const p = d.cotizar(GATO, 100, 'pumpfun', 93.3, true, { ent, cfg });
  await reloj.avanzar(30000);
  const r = await p;
  assert.equal(r.venta_ok, true);
  assert.ok(Math.abs(r.r - 0.962) < 1e-6);
  assert.deepEqual(r.ruta, ['Pump.fun Amm']);
  assert.equal(slots.length, 2);
  const urls = red.llamadasA('lite-api.jup.ag').map((x) => x.url);
  assert.ok(urls[0].includes(`inputMint=${SOL}&outputMint=${GATO}&amount=${Math.round((100 / 93.3) * 1e9)}&slippageBps=300&dexes=Pump.fun,Pump.fun%20Amm`));
  assert.ok(urls[1].includes(`inputMint=${GATO}&outputMint=${SOL}`));
  assert.equal(d.verificador.venta(GATO).ok, true);
  assert.equal(d.verificador.venta(GATO).trampa, false);
  // Con un r muy bajo frente a la ida y vuelta del modelo, trampa.
  d.verificador.guardar(GATO, { venta_ok: true, t: reloj.s, r: 0.3, m: 100, app: 'pumpfun' }, { ent, S: 93.3, cfg });
  assert.equal(d.verificador.venta(GATO).trampa, true);
  // Sin ruta de compra: no es un fallo de venta.
  red.sinRuta.add(GATO);
  const p2 = d.cotizar(GATO, 100, 'pumpfun', 93.3, true, { ent, cfg });
  await reloj.avanzar(15000);
  const r2 = await p2;
  assert.equal(r2.venta_ok, null);
  assert.equal(r2.error.causa, 'sin ruta en Pump.fun');
  assert.equal(d.verificador.venta(GATO).fallos, 0);
  // Un 429 lanza y no toca la venta guardada.
  red.sinRuta.clear();
  red.monitor = 5;
  const antes = d.verificador.venta(GATO);
  const p3 = d.cotizar(GATO, 100, 'pumpfun', 93.3, true, { ent, cfg }).catch((e) => e);
  await reloj.avanzar(20000);
  const e3 = await p3;
  assert.ok(e3 instanceof ErrorJupiter && e3.estado === 429);
  assert.deepEqual(d.verificador.venta(GATO), antes);
  assert.equal(d.verificador.reintento, GATO);
  assert.equal(urlCompra('', GATO, 5, false).includes('dexes'), false);
});

test('P8: montos estándar para /api/venta y api.jup.ag solo si lite-api falla 3 veces y P0-10 dio verdadero', async () => {
  assert.equal(montoEstandar(100), 100);
  assert.equal(montoEstandar(80), 100);
  assert.equal(montoEstandar(30), 25);
  assert.equal(montoEstandar(5000), 1000);
  const reloj = new Reloj();
  let cors = true;
  const pedidos = [];
  const fetchFalla = async (url) => { pedidos.push(url); if (url.startsWith(BASES.lite)) throw new TypeError('Failed to fetch'); return responder(200, { [SOL]: { usdPrice: 93, blockId: 1 } }); };
  const d = new Directo({ fetch: fetchFalla, ahora: () => reloj.s, temporizador: reloj, capacidades: () => ({ jup_api_cors: cors }) });
  for (let i = 0; i < 3; i++) {
    const p = d.precios([SOL], 30).catch((e) => e.causa);
    await reloj.avanzar(11000);
    assert.equal(await p, 'red');
  }
  assert.equal(d.base(), 'api');
  const p = d.precios([SOL], 30);
  await reloj.avanzar(11000);
  assert.ok((await p).datos[SOL]);
  assert.ok(pedidos.at(-1).startsWith(BASES.api));
  cors = false;
  assert.equal(d.base(), 'lite');                              // sin el CORS de api.jup.ag, nunca
  const d2 = new Directo({ fetch: fetchFalla, ahora: () => reloj.s, temporizador: reloj, capacidades: () => ({ jup_base: 'api', jup_api_cors: true }) });
  assert.equal(d2.base(), 'api');                              // version.json → jup_base «api»
});

test('F4: si Jupiter no responde por la red, tras el reintento (y tras probar api.jup.ag si se puede) pasa a respaldo', async () => {
  const reloj = new Reloj();
  const pedidos = [];
  const sinJupiter = async (url) => { pedidos.push(url); throw new TypeError('Failed to fetch'); };
  const pedirPrecio = async (d) => {
    const p = d.precios([SOL], 30).catch((e) => e.causa);
    await reloj.avanzar(11000);
    return p;
  };
  // Sin el CORS de api.jup.ag: un error y su reintento, y a respaldo (5 min la primera vez).
  let enLinea = true;
  const d = new Directo({ fetch: sinJupiter, ahora: () => reloj.s, temporizador: reloj, capacidades: () => ({}), enLinea: () => enLinea });
  assert.equal(FALLOS_RED_RESPALDO, 2);
  assert.equal(await pedirPrecio(d), 'red');
  assert.equal(d.cupo.modo, 'directo');
  assert.equal(await pedirPrecio(d), 'red');
  assert.equal(d.cupo.modo, 'respaldo');
  assert.equal(d.cupo.hasta, reloj.s - 11 + ESPERAS_MIN[0] * 60);
  // En la sonda (al acabar la espera) sigue sin red: otra espera, más larga.
  d.cupo.revisar(d.cupo.hasta + 1);
  assert.equal(d.cupo.modo, 'sonda');
  assert.equal(await pedirPrecio(d), 'red');
  assert.deepEqual([d.cupo.modo, d.cupo.nivel], ['respaldo', 1]);
  // Con el dispositivo sin red no cuenta: la nube tampoco llegaría.
  const offline = new Directo({ fetch: sinJupiter, ahora: () => reloj.s, temporizador: reloj, capacidades: () => ({}), enLinea: () => false });
  for (let i = 0; i < 4; i++) assert.equal(await pedirPrecio(offline), 'red');
  assert.equal(offline.cupo.modo, 'directo');
  // Con el CORS de api.jup.ag: lite-api falla 3 veces → api.jup.ag; falla 2 → respaldo.
  pedidos.length = 0;
  const conApi = new Directo({ fetch: sinJupiter, ahora: () => reloj.s, temporizador: reloj, capacidades: () => ({ jup_api_cors: true }) });
  for (let i = 0; i < 3; i++) assert.equal(await pedirPrecio(conApi), 'red');
  assert.deepEqual([conApi.base(), conApi.cupo.modo], ['api', 'directo']);
  assert.equal(await pedirPrecio(conApi), 'red');
  assert.equal(conApi.cupo.modo, 'directo');
  assert.equal(await pedirPrecio(conApi), 'red');
  assert.equal(conApi.cupo.modo, 'respaldo');
  assert.deepEqual(pedidos.map((u) => (u.startsWith(BASES.api) ? 'api' : 'lite')), ['lite', 'lite', 'lite', 'api', 'api']);
  // Una respuesta de Jupiter (aunque sea un 5xx) vuelve a contar desde cero.
  let falla = true;
  const aRatos = new Directo({ fetch: async () => { if (falla) throw new TypeError('Failed to fetch'); return responder(503, { error: 'x' }); },
    ahora: () => reloj.s, temporizador: reloj, capacidades: () => ({}) });
  assert.equal(await pedirPrecio(aRatos), 'red');
  falla = false;
  await pedirPrecio(aRatos);
  falla = true;
  assert.equal(await pedirPrecio(aRatos), 'red');
  assert.equal(aRatos.cupo.modo, 'directo');
});

test('F4 (motor): con Jupiter inalcanzable el precio pasa a /api/precios y Ajustes dice respaldo', async () => {
  const reloj = new Reloj();
  const red = new Escenario(reloj, { latenciaMs: 50 });
  const esJup = (url) => { try { return /(^|\.)jup\.ag$/.test(new URL(String(url), 'https://radar-memecoins.vercel.app').host); } catch { return false; } };
  let aJupiter = 0;
  const fetchSinJup = (url, o) => (esJup(url) ? (aJupiter++, Promise.reject(new TypeError('Failed to fetch'))) : red.fetch(url, o));
  const sim = crearMotor({ reloj, red, fetch: fetchSinJup, opcionesRed: { latenciaMs: 50 } });
  const { conexion } = await arrancar(sim);
  const t0 = sim.reloj.s;
  await avanzarTocando(sim, 60, 20);
  assert.equal(sim.motor.estadoTransporte().modo, 'respaldo');
  const precios = sim.red.llamadas.filter((x) => x.ruta === '/api/precios');
  // Desde la primera vuelta (la nube cubre los reintentos) y cada 6 s en respaldo.
  assert.ok(precios.length >= 8, `/api/precios en 60 s: ${precios.length}`);
  assert.ok(precios[0].t - t0 <= 2, `primer /api/precios a los ${precios[0].t - t0} s`);
  // 3 a lite-api, 2 a api.jup.ag (con el CORS de P0-10) y alguna verificación de venta.
  assert.ok(aJupiter <= 6, `intentos a Jupiter: ${aJupiter}`);
  const f = sim.eventos.filter((e) => e.nombre === 'fuentes').at(-1).datos;
  assert.equal(f.jup.modo, 'respaldo');
  // El precio sigue llegando: el último evento de precios es de hace pocos segundos.
  const ultimo = sim.eventos.filter((e) => e.nombre === 'precios').at(-1);
  assert.ok(ultimo && sim.reloj.s - ultimo.t <= 10);
  conexion.cerrar();
});

test('P8 (motor): gasto ≤ 18/min con la ficha abierta y ≈ 14,7/min sin ella; nunca > 3 en 10 s', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 80 } });
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 600, 60);                          // 10 min sin ficha
  const jup = () => sim.red.llamadasA('lite-api.jup.ag').map((x) => x.t);
  const tiempos = jup();
  const porMinuto = (desde, hasta) => tiempos.filter((t) => t >= desde && t < hasta).length / ((hasta - desde) / 60);
  const t0 = sim.reloj.s - 480;
  const sinFicha = porMinuto(t0, sim.reloj.s);
  assert.ok(sinFicha >= 13 && sinFicha <= 15.5, `sin ficha: ${sinFicha.toFixed(2)}/min`);
  // Con la ficha abierta (cotización cada 30 s y verificación a 1 par por minuto).
  const ficha = sim.red.candidatos?.[0]?.contrato ?? [...sim.red.monedas.keys()][3];
  conexion.foco(ficha);
  await avanzarTocando(sim, 600, 60);
  const todos = jup();
  const desde = sim.reloj.s - 540;
  let maximo = 0;
  for (let t = desde; t + 60 <= sim.reloj.s; t += 5) maximo = Math.max(maximo, todos.filter((x) => x >= t && x < t + 60).length);
  const conFicha = todos.filter((t) => t >= desde && t < sim.reloj.s).length / 9;
  assert.ok(maximo <= 18, `con ficha: máximo ${maximo} en 60 s`);
  assert.ok(conFicha >= 15, `con ficha: ${conFicha.toFixed(2)}/min`);
  for (const t of todos) assert.ok(todos.filter((x) => x > t - 10 && x <= t).length <= 3);
  const cotizaciones = sim.red.llamadasA('lite-api.jup.ag').filter((x) => x.ruta === '/swap/v1/quote' && x.t >= desde);
  assert.ok(cotizaciones.length >= 20, `cotizaciones con la ficha: ${cotizaciones.length}`);
  assert.ok(sim.eventos.some((e) => e.nombre === 'actividad' && e.datos.m[ficha]?.cot?.r > 0), 'la cotización de la ficha llega en el ent');
  conexion.cerrar();
});

test('P8 (motor): en casa con el monitor gastando el cupo pasa a respaldo (/api/precios y /api/venta) y vuelve con dos sondas', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 80, monitor: 4 } });
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 60, 30);
  assert.equal(sim.motor.estadoTransporte().modo, 'respaldo');
  const jupAntes = sim.red.llamadasA('lite-api.jup.ag').length;
  assert.ok(jupAntes <= 6, `llamadas a Jupiter antes de pasar a respaldo: ${jupAntes}`);
  await avanzarTocando(sim, 240, 30);
  assert.equal(sim.red.llamadasA('lite-api.jup.ag').length, jupAntes, 'en respaldo no se llama a Jupiter');
  const precios = sim.red.llamadas.filter((x) => x.ruta === '/api/precios');
  assert.ok(precios.length >= 30, `/api/precios: ${precios.length}`);
  const canonica = precios.map((x) => new URL(x.url, 'https://a.b').searchParams.get('ids').split(','));
  for (const ids of canonica) assert.deepEqual(ids, [...ids].sort());
  assert.ok(sim.eventos.filter((e) => e.nombre === 'precios').length > 30);
  const f = sim.eventos.filter((e) => e.nombre === 'fuentes').at(-1).datos;
  assert.equal(f.jup.modo, 'respaldo');
  assert.ok(f.jup.vuelve_s > 0);
  // El monitor se apaga: al terminar los 5 min, dos sondas buenas y de vuelta a directo.
  sim.red.monitor = 0;
  await avanzarTocando(sim, 120, 30);
  assert.equal(sim.motor.estadoTransporte().modo, 'directo');
  assert.equal(JSON.parse(sim.local.getItem('radar2.cupo')).modo, 'directo');
  conexion.cerrar();
});

test('P8 (motor): sin el CORS de quote (cotizar_directo false) la venta va por /api/venta', async () => {
  const reloj = new Reloj();
  const sim = crearMotor({ reloj, opcionesRed: { latenciaMs: 50, version: { status: 200, datos: { cadencias: {}, capacidades: { cotizar_directo: false } } } } });
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 300, 60);
  assert.equal(sim.motor.capacidades.cotizar_directo, false);
  assert.equal(sim.red.llamadasA('lite-api.jup.ag').filter((x) => x.ruta === '/swap/v1/quote').length, 0);
  conexion.foco([...sim.red.monedas.keys()][2]);
  await avanzarTocando(sim, 120, 60);
  const ventas = sim.red.llamadas.filter((x) => x.ruta === '/api/venta');
  assert.ok(ventas.length >= 2, `/api/venta: ${ventas.length}`);
  for (const v of ventas) assert.match(v.url, /m=(10|25|50|100|250|500|1000)&app=pumpfun$/);
  conexion.cerrar();
});
