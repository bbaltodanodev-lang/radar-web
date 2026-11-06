// web/fuente.js: la API de §2.15 (la misma que vivo.js de la v2 y la nueva), la mezcla de §3.5 (con la regla 4: las
// monedas más jóvenes que el lapso), el precio desviado, los eventos, las ★, la ficha (sin pedir pool ni velas sin pool
// conocido), el reanclaje del respaldo, los avisos de las ★ y la demo (sin lo privado del PC). Sin red: fetch falso y
// tiempo simulado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DESVIO_MAX, ErrorFuente } from '../../web/fuente.js';
import { bloqueVacio } from '../../web/nucleo/ventanas.js';
import {
  AlmacenamientoFalso, Escenario, RAIZ, Reloj, SOL, T0, VentanaFalsa, arrancar, avanzarTocando, candidatosEjemplo, crearMotor,
  mintValido, responder,
} from './simulador.test.mjs';

const GATO = mintValido('GATOxyPMb4Ts9dEXq1aQvTMuHk2ScZbD7nRuTfLwpump');
const B58 = ['123456789', 'ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz'].join('');
const mint = (i) => `Fte${B58[Math.floor(i / 58) % 58]}${B58[i % 58]}abcdefghijkmnopqrstuvwxyzABCDEFGH`;

// Las monedas de la red simulada con pool conocido (en las demás, como en la nube, el pool es el contrato).
const conPool = (sim) => [...sim.red.monedas].filter(([c, x]) => x.pool !== c).map(([c]) => c);

// fetch que responde lo que diga la prueba para /api/estado y deja el resto a la red simulada.
function conEstado(sim, fn) {
  const original = sim.red.fetch;
  return (url, o) => (String(url).startsWith('/api/estado') ? fn(url, o) : original(url, o));
}

test('cargarEstado: nuevo (guarda el ETag), igual (304), copia (X-Radar-Copia, sin ETag), vacío y error', async () => {
  const reloj = new Reloj();
  let respuesta = null;
  let visto = null;
  const base = crearMotor({ reloj });
  const estado = { v: 2, generado: T0 - 5, publicado: T0 - 4, candidatos: [], decision: base.red.decision };
  const sim = crearMotor({ reloj, red: base.red, fetch: (url, o) => (String(url).startsWith('/api/estado') ? (visto = o?.headers ?? null, Promise.resolve(respuesta())) : base.red.fetch(url, o)) });
  const cargar = async () => { const p = sim.motor.cargarEstado(); await reloj.avanzar(10); return p; };
  respuesta = () => responder(200, estado, { ETag: '"r-1"' });
  let r = await cargar();
  assert.equal(r.tipo, 'nuevo');
  assert.equal(r.estado.publico, true);
  assert.equal(visto, null);
  respuesta = () => responder(304, null, { ETag: '"r-1"' });
  r = await cargar();
  assert.equal(r.tipo, 'igual');
  assert.deepEqual(visto, { 'If-None-Match': '"r-1"' });
  respuesta = () => responder(200, estado, { 'X-Radar-Copia': '1' });
  r = await cargar();
  assert.equal(r.tipo, 'copia');
  respuesta = () => responder(200, estado, { ETag: '"r-2"' });
  r = await cargar();
  assert.equal(visto, null, 'tras una copia no se manda el ETag viejo');
  respuesta = () => responder(200, {});
  assert.equal((await cargar()).tipo, 'vacio');
  respuesta = () => responder(500, { error: 'x' });
  assert.equal((await cargar()).tipo, 'error');
  respuesta = () => { throw new TypeError('Failed to fetch'); };
  assert.equal((await cargar()).tipo, 'error');
});

test('conectar: los manejadores se llaman después de que conectar vuelva; hola una vez; ronda con un ETag nuevo y el estado mezclado', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 30 } });
  sim.almacen.guardarSeguidas([GATO]);
  const p = sim.motor.cargarEstado();
  await sim.reloj.avanzar(200);
  await p;
  let dentro = true;
  const llamados = [];
  const conexion = sim.motor.conectar({ conexion: (c) => llamados.push([c, dentro]), hola: (h) => llamados.push(['hola', h]),
    ronda: (d) => llamados.push(['ronda', d]), precios: (d) => llamados.push(['precios', d]), actividad: (d) => llamados.push(['actividad', d]) }, { m: 100, app: 'pumpfun' });
  dentro = false;
  assert.equal(llamados.length, 0);
  await sim.reloj.avanzar(100);
  assert.deepEqual(llamados[0], ['vivo', false]);
  const hola = llamados.filter((x) => x[0] === 'hola');
  assert.equal(hola.length, 1);
  assert.deepEqual(Object.keys(hola[0][1]).sort(), ['ahora', 'cadencia', 'etag', 'ronda', 'sse_activas', 'v']);
  assert.equal(hola[0][1].sse_activas, 0);
  await avanzarTocando(sim, 330, 30);                         // el spark necesita ≥ 300 s de serie
  assert.equal(llamados.filter((x) => x[0] === 'hola').length, 1);
  const ronda = llamados.find((x) => x[0] === 'ronda');
  assert.ok(ronda && typeof ronda[1].etag === 'string');
  const precios = llamados.filter((x) => x[0] === 'precios').at(-1)[1];
  assert.equal(precios.m[GATO].length, 8);
  assert.deepEqual(precios.sol.length, 2);
  const act = llamados.filter((x) => x[0] === 'actividad').at(-1)[1];
  const ent = Object.values(act.m)[0];
  for (const k of ['precio', 't_precio', 'contrato']) assert.equal(k in ent, false);
  // El estado que recibe app.js tras «ronda»: ents mezclados, spark del buffer, w completo, ★ y alertas del dispositivo.
  const r = await sim.motor.cargarEstado();
  assert.equal(r.tipo, 'nuevo');
  const g = r.estado.candidatos.find((c) => c.contrato === GATO);
  assert.equal(Object.keys(g.w).length, 10);
  assert.ok(g.spark && g.spark.p.length >= 3);
  assert.ok(g.redes && typeof g.redes.buscar_x === 'string');
  assert.deepEqual(r.estado.seguidas, [GATO]);
  assert.ok(Array.isArray(r.estado.alertas));
  assert.equal(g.ent.t_precio > T0, true);
  conexion.cerrar();
});

test('§3.5: el precio directo gana mientras tenga ≤ 30 s; Shield y venta, los más nuevos (nunca null); honeypot de la ficha', () => {
  const sim = crearMotor();
  const m = sim.motor;
  const c = mint(1);
  const ahora = sim.reloj.s;
  const ent = { contrato: c, precio: 1.0, t_precio: ahora - 20, t_act: ahora - 15, t_shield: ahora - 100, shield_graves: ['x'],
    venta: { ok: null, t: null, r: null, m: null, app: null, fallos: 0, trampa: false }, honeypot: null, edad_h: 30, hist: {} };
  m.registrarNube({ contrato: c, simbolo: 'C', ent }, 'estado', ahora, ahora);
  m.vivo.precios[c] = [1.1, ahora - 25, 'j', 9];
  assert.equal(m.entMezclado(c, ahora).precio, 1.1);              // price v3 con 25 s gana aunque search sea más nueva
  assert.equal(m.entMezclado(c, ahora + 10).precio, 1.0);         // con 35 s, gana el más nuevo
  // Una nube sin Shield (instancia nueva) no borra el que ya se tenía.
  m.registrarNube({ contrato: c, simbolo: 'C', ent: { ...ent, t_shield: null, shield_graves: [] } }, 'estado', ahora + 5, ahora + 5);
  const e2 = m.entMezclado(c, ahora + 5);
  assert.equal(e2.t_shield, ahora - 100);
  assert.deepEqual(e2.shield_graves, ['x']);
  m.directo.verificador.guardar(c, { venta_ok: true, t: ahora + 1, r: 0.95, m: 100, app: 'pumpfun' });
  assert.equal(m.entMezclado(c, ahora + 5).venta.ok, true);
  m.honeypot.set(c, 'no');
  assert.equal(m.entMezclado(c, ahora + 5).honeypot, 'no');
  // c_m5 y hist del buffer; sin buffer, los de la nube y hist en null (otra moneda, con la serie desde el principio).
  const d = mint(2);
  m.historial.agregar(d, ahora - 400, 0.8);
  m.registrarNube({ contrato: d, simbolo: 'D', ent: { ...ent, contrato: d, c_m5: 7, t_precio: ahora - 10 } }, 'estado', ahora, ahora);
  const e3 = m.entMezclado(d, ahora);
  assert.equal(e3.hist.m5, 0.8);
  assert.ok(Math.abs(e3.c_m5 - ((1.0 / 0.8 - 1) * 100)) < 1e-9);
  const e4 = m.entMezclado(mint(9), ahora);
  assert.equal(e4.hist.m5, null);
  m.registrarNube({ contrato: mint(9), simbolo: 'E', ent: { ...ent, contrato: mint(9), c_m5: 7 } }, 'estado', ahora, ahora);
  assert.equal(m.entMezclado(mint(9), ahora).c_m5, 7);
});

test('regla 4 de §3.5 (F2): una moneda de 6 min dice «no existía» en la lista y el mismo «desde que nació» en la ficha', () => {
  const sim = crearMotor();
  const m = sim.motor;
  const c = mint(20);
  const ahora = sim.reloj.s;
  const jup = (p, extra = {}) => ({ ...bloqueVacio('jup', 'token', ahora - 10), p, ...extra });
  // Lo que manda la nube: Jupiter cuenta 1 h, 6 h y 24 h desde que nació (+13,54 %); 5 min ya existía.
  const w = { m5: jup(14.22), h1: jup(13.54, { nc: 40, nv: 12, vol: 900 }), h6: jup(13.54), h24: jup(13.54) };
  const ent = { contrato: c, precio: 1.1e-5, t_precio: ahora - 5, t_act: ahora - 10, edad_h: 0.1, hist: {} };
  m.registrarNube({ contrato: c, simbolo: 'HARRIET', precio: 1.1e-5, ent, w }, 'estado', ahora, ahora);
  // El buffer empezó 5 min después de que naciera: no la vio nacer.
  for (let t = ahora - 30; t <= ahora; t += 5) m.historial.agregar(c, t, 1.1e-5);
  const jovenes = ['m15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7'];
  const lista = m.wDe(c, ahora);
  for (const l of jovenes) assert.deepEqual([lista[l].p, lista[l].motivo], [null, 'no_existia'], `lista ${l}`);
  assert.equal(lista.m5.p, 14.22);
  assert.equal(lista.h1.nc, 40);                                  // la actividad (de toda su vida) se queda
  m.fichaC = c;
  const ficha = m.wDe(c, ahora);
  for (const l of jovenes) assert.deepEqual([ficha[l].p, ficha[l].ini], [13.54, true], `ficha ${l}`);
  assert.deepEqual([ficha.m5.p, ficha.m5.ini], [14.22, false]);
});

test('precio desviado (> 100× del de la lista): no entra en el buffer ni se enseña; con la nube rota, el de la lista sin hora', () => {
  assert.equal(DESVIO_MAX, 100);
  const sim = crearMotor();
  const m = sim.motor;
  const ahora = sim.reloj.s;
  const c = mint(21);
  const ent = { contrato: c, precio: 7.5e-6, t_precio: ahora - 10, t_act: ahora - 12, edad_h: 30, hist: {} };
  m.registrarNube({ contrato: c, simbolo: 'C', precio: 7.5e-6, ent }, 'estado', ahora, ahora);
  // price v3 directo con un precio roto (2,1e-15): ni precio, ni buffer, ni cambio de 24 h.
  m.aplicarV3({ [c]: { usdPrice: 2.1e-15, blockId: 465500000, priceChange24h: -99.99 } }, ahora);
  assert.equal(m.vivo.precios[c], undefined);
  assert.equal(m.v3.has(c), false);
  assert.equal(m.historial.ultimo(c)[1], 7.5e-6);
  assert.equal(m.entMezclado(c, ahora).precio, 7.5e-6);
  // /api/precios (respaldo) con el precio roto: tampoco.
  m.aplicarRespaldo({ v: 1, ahora, sol: [93, ahora - 2], m: { [c]: [2.1e-15, ahora - 3, 'j', null, null] } }, ahora);
  assert.equal(m.vivo.precios[c], undefined);
  // Uno normal (o que se mueve 50×) sí entra.
  m.aplicarV3({ [c]: { usdPrice: 8e-6, blockId: 465500001 } }, ahora + 1);
  assert.equal(m.vivo.precios[c][0], 8e-6);
  m.aplicarRespaldo({ v: 1, ahora, m: { [c]: [3.7e-4, ahora + 2, 'j', null, null] } }, ahora + 3);
  assert.equal(m.vivo.precios[c][0], 3.7e-4);
  // La nube con el precio roto: queda el de la lista sin hora («Sin datos») y los cambios de la lista.
  const d = mint(22);
  const rota = { contrato: d, precio: 2.1e-15, t_precio: ahora - 5, t_act: ahora - 6, edad_h: 30, c_m5: 1e9, c_h1: 4e11,
    c_h6: 4e11, c_h24: 5e11, hist: { m5: null, h1: 1e-20, h6: null, h24: 1e-20 } };
  m.registrarNube({ contrato: d, simbolo: 'D', precio: 7.5e-6, cambio_m5: 1.2, cambio_h1: 12, cambio_h6: 20, cambio_24h: 30, ent: rota }, 'estado', ahora, ahora);
  assert.equal(m.historial.ultimo(d), null);
  const e = m.entMezclado(d, ahora);
  assert.deepEqual([e.precio, e.t_precio, e.c_m5, e.c_h1, e.c_h6, e.c_h24], [7.5e-6, null, 1.2, 12, 20, 30]);
  assert.deepEqual([e.hist.h1, e.hist.h24], [null, null]);
  assert.ok(Object.values(m.wDe(d, ahora)).every((b) => b.p === null || Math.abs(b.p) < 1e6), 'ningún cambio roto en w');
});

test('pool desconocido (vacío o igual al contrato): la ficha y las ★ no piden /api/pool ni /api/velas', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 40 } });
  const c = [...sim.red.monedas].find(([k, x]) => x.pool === k)[0];   // la nube no conoce el par: manda el contrato
  const { conexion } = await arrancar(sim);
  sim.motor.seguir(c, true);
  conexion.foco(c, { tabla: true });
  const p = sim.motor.pedirFicha(c);
  await sim.reloj.avanzar(200);
  const f = await p;
  assert.equal(Object.keys(f.moneda.w).length, 10);
  await avanzarTocando(sim, 300, 30);
  const deC = sim.red.llamadas.filter((x) => (x.ruta === '/api/pool' || x.ruta === '/api/velas') && x.url.includes(c));
  assert.deepEqual(deC, []);
  assert.equal(sim.motor.pools.has(c), false);
  // Pedidas a mano tampoco salen a la red.
  const n = sim.red.llamadas.length;
  await assert.rejects(sim.motor.pedirVelas(c, c, '1m'), (e) => e instanceof ErrorFuente && e.status === 400);
  await assert.rejects(sim.motor.pedirPool(c, '', true), (e) => e instanceof ErrorFuente && e.status === 400);
  assert.equal(sim.red.llamadas.length, n);
  // Con el pool real (de /api/moneda), sí.
  const otra = conPool(sim)[2];
  conexion.foco(otra);
  const p2 = sim.motor.pedirFicha(otra);
  await sim.reloj.avanzar(200);
  await p2;
  await avanzarTocando(sim, 8, 4);
  assert.ok(sim.red.llamadas.some((x) => x.ruta === '/api/pool' && x.url.includes(otra)));
  conexion.cerrar();
});

test('★: como mucho 30 (lanza {error: «máximo 30»}), código R1 y enlace #seguir= que suman sin reemplazar', () => {
  const sim = crearMotor();
  const m = sim.motor;
  for (let i = 0; i < 30; i++) m.seguir(mint(i), true);
  assert.throws(() => m.seguir(mint(99), true), (e) => e instanceof ErrorFuente && e.error === 'máximo 30');
  assert.equal(m.seguir(mint(0), true).seguidas.length, 30);        // repetir no cuenta
  const codigo = m.exportarSeguidas();
  assert.match(codigo, /^R1\.[A-Za-z0-9_-]+$/);
  assert.equal(m.enlaceSeguidas(), `https://radar-memecoins.vercel.app/#seguir=${codigo}`);
  const otro = crearMotor();
  otro.motor.seguir(mint(200), true);
  assert.equal(otro.motor.importarSeguidas(m.enlaceSeguidas()), 29);  // suma hasta 30, nunca reemplaza
  assert.equal(otro.motor.seguidasLista()[0], mint(200));
  assert.equal(otro.motor.importarSeguidas(codigo), 0);
  assert.deepEqual(m.leerCodigoSeguidas('R1.basura'), []);
  assert.deepEqual(m.leerCodigoSeguidas('hola'), []);
  const raro = `R1.${Buffer.from(JSON.stringify([mint(5), 'no', mint(5), 7])).toString('base64url')}`;
  assert.deepEqual(m.leerCodigoSeguidas(raro), [mint(5)]);
  m.seguir(mint(0), false);
  assert.equal(m.seguidasLista().length, 29);
  assert.equal(JSON.parse(sim.local.getItem('radar2.seguidas')).length, 29);
});

test('pedirFicha: forma de la ficha v2, velas a 1 s y pool a 3 s; 404 → ErrorFuente; abortar → AbortError', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 40 } });
  const { conexion } = await arrancar(sim);
  const c = conPool(sim)[1];
  conexion.foco(c);
  const p = sim.motor.pedirFicha(c);
  await sim.reloj.avanzar(200);
  const f = await p;
  for (const k of ['moneda', 'seguridad', 'velas', 'cot', 'ops', 'pool', 'pendiente']) assert.ok(k in f, `falta ${k}`);
  assert.equal(Object.keys(f.moneda.w).length, 10);
  assert.ok(f.moneda.ent.contrato === c && f.moneda.redes);
  await avanzarTocando(sim, 8, 4);
  const rutas = sim.red.llamadas.map((x) => x.ruta);
  assert.ok(rutas.includes('/api/velas') && rutas.includes('/api/pool'));
  const f2p = sim.motor.pedirFicha(c);
  await sim.reloj.avanzar(200);
  const f2 = await f2p;
  assert.equal(f2.velas.res, '1m');
  assert.ok(f2.velas.puntos.length >= 50);
  assert.ok(f2.pool && f2.pool.w.m5);
  assert.equal(f2.moneda.w.m15.f, 'gt');                            // en la ficha, el pool de GT da 15m
  // 404 y abortar.
  const p404 = sim.motor.pedirFicha(mint(400)).catch((e) => e);
  await sim.reloj.avanzar(200);
  const e = await p404;
  assert.ok(e instanceof ErrorFuente && e.status === 404 && e.message === 'no encontrada');
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(sim.motor.pedirFicha(c, { senal: ctl.signal }), (x) => x.name === 'AbortError');
  await assert.rejects(sim.motor.pedirFicha('no válido'), (x) => x.status === 400);
  conexion.cerrar();
});

test('buscar: la consulta no válida no sale a la red; la válida va codificada', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 0 } });
  assert.deepEqual(await sim.motor.buscar('a'), []);
  assert.deepEqual(await sim.motor.buscar('<script>'), []);
  assert.equal(sim.red.llamadas.length, 0);
  const p = sim.motor.buscar('  gato con botas ');
  await sim.reloj.avanzar(10);
  assert.deepEqual(await p, []);
  assert.equal(sim.red.llamadas[0].url, '/api/buscar?q=gato%20con%20botas');
});

test('respaldo: /api/precios se reancla con slot_ahora (delta) y sin él se deja la hora de la nube', () => {
  const sim = crearMotor();
  const m = sim.motor;
  const c = mint(3);
  const t = sim.reloj.s;
  const datos = { v: 1, ahora: t, sol: [93, t - 2], slot_sol: 1000, t_sol: t - 2, m: { [c]: [0.5, t - 12, 'j', null, null] } };
  m.aplicarRespaldo(datos, t);
  assert.equal(m.vivo.precios[c][1], t - 12);                     // sin slot_ahora: la hora de la nube
  m.vivo.slots.push([1010, t]);                                     // el navegador sabe que ahora el slot es 1010
  const c2 = mint(4);
  m.aplicarRespaldo({ ...datos, m: { [c2]: [0.5, t - 12, 'j', null, null] } }, t);
  // delta = (t − (1010 − 1000) × 0,4) − (t − 2) = −2 → t_precio = t − 14
  assert.ok(Math.abs(m.vivo.precios[c2][1] - (t - 14)) < 1e-9);
});

// En respaldo (como en casa con el monitor), con la ficha de una moneda fuera de la lista: la lista canónica va en un
// /api/precios y la ficha en otro (las extras). `falla(u)` dice qué peticiones responden lo que devuelva.
async function enRespaldo(falla) {
  const reloj = new Reloj();
  const todos = candidatosEjemplo();
  const red = new Escenario(reloj, { latenciaMs: 80, candidatos: todos.slice(0, 29), seguidasFuera: todos.slice(29) });
  const local = new AlmacenamientoFalso();
  local.setItem('radar2.cupo', JSON.stringify({ modo: 'respaldo', nivel: 3, hasta: T0 + 7200, t_directo: null }));
  const pedidas = [];
  const fetch = async (url, o) => {
    const r = await red.fetch(url, o);
    const u = new URL(String(url), 'https://radar-memecoins.vercel.app');
    if (u.pathname.startsWith('/api/')) {
      const ruta = u.pathname === '/api/precios' ? ((u.searchParams.get('ids') || '').split(',').includes(SOL) ? 'canon' : 'extras') : u.pathname.slice(5);
      pedidas.push({ t: reloj.s, ruta });
      const otra = falla(ruta);
      if (otra) return otra;
    }
    return r;
  };
  const sim = crearMotor({ reloj, red, fetch, local });
  const { conexion } = await arrancar(sim);
  assert.equal(sim.motor.directo.cupo.modo, 'respaldo');
  conexion.foco(todos[29].contrato, { tabla: true });
  return { sim, conexion, pedidas };
}
const huecos = (ts) => ts.slice(1).map((t, i) => t - ts[i]);

test('N3: un 503 de /api/buscar o de las extras solo frena esa ruta; la lista sigue a 6 s y /api/estado y /api/venta siguen', async () => {
  const no503 = () => responder(503, { error: 'sin datos, reintenta en 10 s' }, { 'Retry-After': '10' });
  const { sim, conexion, pedidas } = await enRespaldo((ruta) => (ruta === 'buscar' || ruta === 'extras' ? no503() : null));
  const desde = sim.reloj.s;
  const errores = [];
  for (let i = 0; i < 6; i++) {                       // una búsqueda cada 30 s, durante 3 min
    sim.motor.buscar(`gta ${i}`).catch((e) => errores.push(e));
    await avanzarTocando(sim, 30, 30);
  }
  const en = (ruta) => pedidas.filter((p) => p.ruta === ruta && p.t >= desde).map((p) => p.t);
  const canon = en('canon');
  assert.ok(canon.length >= 28, `precio de la lista: ${canon.length} en 3 min`);
  assert.ok(Math.max(...huecos(canon)) <= 7, `huecos de la lista: ${huecos(canon).map((x) => x.toFixed(1)).join(' ')}`);
  assert.ok(Math.max(...huecos(en('estado'))) <= 25, `huecos de /api/estado: ${huecos(en('estado')).join(' ')}`);
  assert.ok(en('venta').length >= 4, 'la verificación de venta sigue en respaldo');
  assert.equal(en('buscar').length, 6);
  // Las extras sí respetan su Retry-After: como mucho una cada 10 s.
  assert.ok(Math.min(...huecos(en('extras'))) >= 10, `huecos de las extras: ${huecos(en('extras')).join(' ')}`);
  assert.equal(errores.length, 6);
  // Dentro de su Retry-After, otra búsqueda no sale a la red.
  const n = en('buscar').length;
  const p = sim.motor.buscar('otra cosa').catch((e) => e);
  await sim.reloj.avanzar(100);
  assert.equal(en('buscar').length, n + 1);
  const e2 = await sim.motor.buscar('y otra').catch((e) => e);
  assert.ok(e2 instanceof ErrorFuente && e2.status === 503, String(e2));
  assert.equal(en('buscar').length, n + 1);
  assert.ok((await p) instanceof ErrorFuente);
  conexion.cerrar();
});

test('N3: el 429 del WAF (no es JSON) sí frena todas las peticiones a la nube 60 s', async () => {
  let waf = false;
  const { sim, conexion, pedidas } = await enRespaldo((ruta) => (waf && ruta === 'buscar' ? new Response('Too Many Requests', { status: 429 }) : null));
  await avanzarTocando(sim, 30, 30);
  waf = true;
  const e = await (async () => { const p = sim.motor.buscar('gta').catch((x) => x); await sim.reloj.avanzar(200); return p; })();
  assert.ok(e instanceof ErrorFuente);
  const t429 = sim.reloj.s;
  await avanzarTocando(sim, 55, 5);
  const durante = pedidas.filter((p) => p.t > t429 && ['canon', 'extras', 'estado', 'venta', 'moneda', 'pool', 'velas'].includes(p.ruta));
  assert.deepEqual(durante, []);
  await assert.rejects(sim.motor.pedirFicha(candidatosEjemplo()[3].contrato), (x) => x instanceof ErrorFuente && x.status === 429 && x.message === 'límite de Radar');
  await avanzarTocando(sim, 15, 5);
  assert.ok(pedidas.some((p) => p.t > t429 + 60 && p.ruta === 'canon'), 'pasado el minuto, el precio vuelve');
  conexion.cerrar();
});

test('/api/hora: el desfase sale de la muestra de menor rtt (3 al abrir)', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 100, desfaseServidor: 7 } });
  const p = sim.motor.cargarEstado();
  await sim.reloj.avanzar(3000);
  await p;
  assert.equal(sim.red.llamadas.filter((x) => x.ruta === '/api/hora').length, 3);
  assert.ok(Math.abs(sim.motor.ahora() - (sim.reloj.s + 7)) < 0.2, `desfase ${sim.motor.desfase}`);
});

test('avisos de las ★: «SÍ: GATO» una vez (como mucho 1 cada 30 min) y «se desploma» con nivel riesgo', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 80, semilla: 27, sigma: 0.12, deriva: 0.03 } });
  sim.almacen.guardarSeguidas([GATO]);
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 45 * 60, 60);
  const alertas = sim.eventos.filter((e) => e.nombre === 'alerta').map((e) => e.datos);
  const si = alertas.filter((a) => a.tipo === 'seguida');
  assert.ok(si.length >= 1, 'hubo un «Nuevo SÍ» de la ★');
  assert.equal(si[0].titulo, 'SÍ: GATO');
  assert.match(si[0].texto, /^Con \$100 en Pump\.fun necesita \+.* Peor caso 1 de 20 \(1 h\): .*\. No es consejo\.$/);
  assert.equal(si[0].activo, GATO);
  for (let i = 1; i < si.length; i++) assert.ok(si[i].t - si[i - 1].t >= 1800);
  assert.ok(JSON.parse(sim.local.getItem('radar2.alertas')).length >= 1);
  // Se desploma: −40 % en 5 min.
  const c = GATO;
  const t = sim.motor.ahora();
  sim.motor.historial.agregar(c, t + 1, sim.motor.historial.ultimo(c)[1] * 0.6);
  sim.motor.vivo.precios[c] = [sim.motor.historial.ultimo(c)[1], t + 1, 'j', null];
  sim.motor.revisarDesplomes(t + 2, [c], sim.motor.cfg.umbrales);
  const cae = sim.eventos.filter((e) => e.nombre === 'alerta').map((e) => e.datos).filter((a) => a.nivel === 'riesgo');
  assert.equal(cae.length, 1);
  assert.equal(cae[0].titulo, 'GATO se desploma');
  assert.match(cae[0].texto, /^−\d.*% en 5 min$/);
  sim.motor.revisarDesplomes(t + 3, [c], sim.motor.cfg.umbrales);
  assert.equal(sim.eventos.filter((e) => e.nombre === 'alerta' && e.datos.nivel === 'riesgo').length, 1, 'no se repite en 30 min');
  conexion.cerrar();
});

test('estadoTransporte y fuentes: modo, ritmo, cupo de Jupiter, edad de la nube', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 30 } });
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 25, 10);
  const e = sim.motor.estadoTransporte();
  assert.equal(e.modo, 'directo');
  assert.equal(e.ritmo, 'activo');
  assert.ok(e.jup.llamadas_10s >= 1 && e.jup.llamadas_10s <= 3);
  assert.equal(typeof e.jup.restantes, 'number');
  assert.ok(e.nube.edad_s >= 0);
  const f = sim.eventos.filter((x) => x.nombre === 'fuentes').at(-1).datos;
  assert.equal(f.jup.modo, 'directo');
  assert.equal(f.jup.cada_s, 5);
  assert.ok(f.gt && typeof f.gt.edad_s === 'number' && f.nube.edad_s >= 0);
  conexion.cerrar();
});

test('demo (?demo=1): lee demo/estado.json sin iconos y reproduce demo/vivo.txt sin pedir nada más', async () => {
  const reloj = new Reloj();
  const pedidos = [];
  const fetchDemo = async (url) => {
    pedidos.push(String(url));
    const archivo = path.join(RAIZ, 'web', String(url));
    return new Response(readFileSync(archivo), { status: 200 });
  };
  const sim = crearMotor({ reloj, fetch: fetchDemo, demo: true, ventana: new VentanaFalsa('?demo=1') });
  const p = sim.motor.cargarEstado();
  await reloj.avanzar(50);
  const r = await p;
  assert.equal(r.tipo, 'nuevo');
  assert.ok(r.estado.candidatos.length >= 20);
  assert.ok(r.estado.candidatos.every((c) => c.icono === ''));
  assert.ok(Math.abs(reloj.s - 2 - r.estado.publicado) < 1);
  const g = r.estado.candidatos.find((c) => c.simbolo === 'GATO');
  assert.equal(typeof g.w.h1.p, 'number');
  // R1 (§6.5 de la v3): nada de X en vivo, revisión de Claude, alertas del servidor ni posiciones; ★ del dispositivo.
  const e = r.estado;
  assert.ok(e.fuentes.length >= 5);
  assert.ok(e.fuentes.every((x) => !/claude|^X\b/i.test(x.nombre)), JSON.stringify(e.fuentes.map((x) => x.nombre)));
  assert.deepEqual([e.x.actualizado, e.x.monedas, e.x.noticias, e.x.tendencias], [null, [], [], []]);
  assert.deepEqual([e.alertas, e.posiciones, e.seguidas, e.seguidas_meta], [[], [], [], []]);
  assert.deepEqual(e.fuentes_vivo.x, { edad_s: null });
  assert.ok(!JSON.stringify(e).includes('revisión de Claude'));
  // Regla 4 (F2) en la demo: HARRIET (6 min) dice «no existía» en la lista.
  const harriet = e.candidatos.find((c) => c.simbolo === 'HARRIET');
  for (const l of ['m15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7']) assert.equal(harriet.w[l].motivo, 'no_existia', l);
  const conexion = sim.motor.conectar(sim.manejadores, { m: 100, app: 'pumpfun' });
  await reloj.avanzar(20000);
  const nombres = new Set(sim.eventos.map((e) => e.nombre));
  for (const n of ['hola', 'precios', 'conexion']) assert.ok(nombres.has(n), `falta ${n}`);
  assert.equal(sim.eventos.filter((x) => x.nombre === 'alerta').length, 0, 'sin alertas del servidor de la grabación');
  assert.ok(sim.eventos.filter((x) => x.nombre === 'fuentes').every((x) => x.datos.x?.edad_s === null));
  // …y en la ficha, el mismo «desde que nació» en todos los lapsos más largos que su vida.
  conexion.foco(harriet.contrato);
  const fh = await sim.motor.pedirFicha(harriet.contrato);
  for (const l of ['m15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7']) assert.deepEqual([fh.moneda.w[l].p, fh.moneda.w[l].ini], [13.54, true], l);
  conexion.foco(null);
  assert.equal(sim.eventos.find((e) => e.nombre === 'conexion').datos, 'demo');
  assert.deepEqual([...new Set(pedidos)].sort(), ['demo/estado.json', 'demo/vivo.txt']);
  const f = await sim.motor.pedirFicha(g.contrato);
  assert.equal(f.moneda.simbolo, 'GATO');
  // En la demo no hay pausa: 20 min sin tocar y los precios siguen.
  const n = sim.eventos.filter((e) => e.nombre === 'precios').length;
  await reloj.avanzar(20 * 60 * 1000);
  assert.ok(sim.eventos.filter((e) => e.nombre === 'precios').length > n + 100);
  assert.equal(sim.motor.estadoTransporte().ritmo, 'activo');
  conexion.cerrar();
});

test('D13: en la demo, el «5 min» de precios y actividad sale del buffer de Pro (con el precio que pasea), no de la grabación', async () => {
  const FEE = 'FeeTok3nZ9vQm2LpXr7Wd5Hs8KcBn4Ya6Ut1Je3Gq9';
  const reloj = new Reloj();
  const fetchDemo = async (url) => new Response(readFileSync(path.join(RAIZ, 'web', String(url))), { status: 200 });
  const sim = crearMotor({ reloj, fetch: fetchDemo, demo: true, ventana: new VentanaFalsa('?demo=1') });
  const m = sim.motor;
  const p = m.cargarEstado();
  await reloj.avanzar(50);
  const enEstado = (await p).estado.candidatos.find((c) => c.contrato === FEE).ent.c_m5;
  const t0 = reloj.s;
  const precios = [], actividad = [];
  const conexion = m.conectar({
    precios: (d) => {
      const v = d.m?.[FEE];
      const ref = m.historial.precioHace(FEE, 300, d.ahora);
      if (v) precios.push({ t: reloj.s - t0, v, esperado: ref ? (v[0] / ref - 1) * 100 : null });
    },
    actividad: (d) => { if (d.m?.[FEE]) actividad.push({ t: reloj.s - t0, c_m5: d.m[FEE].c_m5 }); },
  }, { m: 100, app: 'pumpfun' });
  await reloj.avanzar(420 * 1000);
  conexion.cerrar();
  assert.ok(precios.length >= 60 && actividad.length >= 20);
  assert.ok(precios.every((x) => x.v.length === 8), 'la tupla de Pro: 8 posiciones');
  // Sin 5 min de buffer: precios no trae «5 min» y actividad deja el de demo/estado.json (no salta entre los grabados).
  const antes = precios.filter((x) => x.t < 290);
  assert.ok(antes.length >= 40 && antes.every((x) => x.v[3] === null), JSON.stringify(antes.map((x) => x.v[3])));
  assert.deepEqual([...new Set(actividad.filter((x) => x.t < 290).map((x) => x.c_m5))], [enEstado]);
  // Con 5 min de buffer: el del precio que se ve (p contra el de hace 5 min).
  const despues = precios.filter((x) => x.t > 310);
  assert.ok(despues.length >= 15);
  for (const x of despues) assert.ok(x.esperado !== null && Math.abs(x.v[3] - x.esperado) < 1e-4, `${x.v[3]} ≠ ${x.esperado}`);
});

test('modo privado: sin localStorage ni IndexedDB todo sigue funcionando en memoria', async () => {
  const sim = crearMotor({ local: new AlmacenamientoFalso(true), opcionesRed: { latenciaMs: 20 } });
  const { conexion, primero } = await arrancar(sim);
  assert.equal(primero.tipo, 'nuevo');
  sim.motor.seguir(SOL === mint(0) ? mint(1) : mint(2), true);
  assert.equal(sim.motor.seguidasLista().length, 1);
  await avanzarTocando(sim, 130, 60);
  assert.ok(sim.eventos.some((e) => e.nombre === 'precios'));
  conexion.cerrar();
});
