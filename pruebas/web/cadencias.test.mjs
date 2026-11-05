// P36 · Freno en pestañas abiertas (§5.2 y §7.4 de spec-radar-pro.md) y ritmos activo, reposo y pausa (§5.7 y §7.8),
// con tiempo simulado: las cadencias nuevas de version.json llegan en ≤ 10 min sin recargar; sin version.json valen
// las del código.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CADENCIAS } from '../../web/fuente.js';
import { arrancar, avanzarTocando, candidatosEjemplo, crearMotor, cuantil } from './simulador.test.mjs';

// Sin GATO (la única moneda del ejemplo que llega a SÍ): con un SÍ o un pre-SÍ, /api/estado va a estado_rapido_s.
const SIN_SI = candidatosEjemplo().filter((c) => c.simbolo !== 'GATO');

const entre = (lista, desde, hasta) => lista.filter((t) => t >= desde && t < hasta);
const huecos = (lista) => lista.slice(1).map((t, i) => t - lista[i]);

test('P36: sin version.json valen las cadencias del código (precio 5 s, /api/estado 30 s alineado al CDN)', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 60, candidatos: SIN_SI, version: { status: 404, datos: null } } });
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 600, 60);
  assert.deepEqual(sim.motor.cadencias, { ...CADENCIAS });
  const precios = sim.red.llamadasA('lite-api.jup.ag').filter((x) => x.ruta === '/price/v3').map((x) => x.t);
  assert.ok(Math.abs(cuantil(huecos(precios), 0.5) - 5) < 0.3, `precio cada ${cuantil(huecos(precios), 0.5)} s`);
  const estados = sim.red.llamadas.filter((x) => x.ruta === '/api/estado').map((x) => x.t);
  const h = huecos(estados.slice(1));
  assert.ok(Math.min(...h) >= 29 && Math.max(...h) <= 42, `/api/estado cada ${Math.min(...h)}–${Math.max(...h)} s`);
  // version.json se pide al abrir y cada 10 min (no en cada ronda).
  assert.equal(sim.red.llamadas.filter((x) => x.ruta === '/version.json').length, 2);
  conexion.cerrar();
});

test('P36: cambiar las cadencias en version.json frena una pestaña abierta y visible en ≤ 10 min, sin recargar', async (t) => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 60, candidatos: SIN_SI, version: { status: 200, datos: { version: 'radar-a', serie: 1, cadencias: { ...CADENCIAS }, capacidades: {} } } } });
  const { conexion } = await arrancar(sim);
  await avanzarTocando(sim, 300, 60);
  const tCambio = sim.reloj.s;
  sim.red.version = { status: 200, datos: { version: 'radar-b', serie: 2, cadencias: { ...CADENCIAS, precios_s: 10, estado_s: 120 }, capacidades: {} } };
  await avanzarTocando(sim, 25 * 60, 60);
  const versiones = sim.eventos.filter((e) => e.nombre === 'version');
  const aplicada = versiones.find((e) => e.datos.version === 'radar-b');
  assert.ok(aplicada, 'la pestaña releyó version.json');
  t.diagnostic(`cadencias nuevas aplicadas ${Math.round(aplicada.t - tCambio)} s después del despliegue`);
  assert.ok(aplicada.t - tCambio <= 600, `tardó ${aplicada.t - tCambio} s`);
  assert.equal(sim.motor.cadencias.precios_s, 10);
  const desde = aplicada.t + 30;
  const precios = entre(sim.red.llamadasA('lite-api.jup.ag').filter((x) => x.ruta === '/price/v3').map((x) => x.t), desde, sim.reloj.s);
  assert.ok(Math.abs(cuantil(huecos(precios), 0.5) - 10) < 0.3, `precio cada ${cuantil(huecos(precios), 0.5)} s`);
  const estados = entre(sim.red.llamadas.filter((x) => x.ruta === '/api/estado').map((x) => x.t), desde + 130, sim.reloj.s);
  for (const h of huecos(estados)) assert.ok(h >= 119 && h <= 132, `/api/estado cada ${h} s`);
  conexion.cerrar();
});

test('ritmos: reposo a los 5 min (cadencias largas, sin verificar), pausa a los 12 (nada a la red) y despertar() lo reanuda', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 60 } });
  const { conexion } = await arrancar(sim);
  const t0 = sim.reloj.s;
  await sim.reloj.avanzar(11 * 60 * 1000);                       // sin tocar nada
  const jup = () => sim.red.llamadasA('lite-api.jup.ag');
  const reposo = entre(jup().filter((x) => x.ruta === '/price/v3').map((x) => x.t), t0 + 330, t0 + 650);
  assert.ok(Math.abs(cuantil(huecos(reposo), 0.5) - 30) < 0.5, `precio en reposo cada ${cuantil(huecos(reposo), 0.5)} s`);
  assert.equal(entre(jup().filter((x) => x.ruta === '/swap/v1/quote').map((x) => x.t), t0 + 310, t0 + 660).length, 0, 'en reposo no se verifica');
  const estados = entre(sim.red.llamadas.filter((x) => x.ruta === '/api/estado').map((x) => x.t), t0 + 330, t0 + 660);
  for (const h of huecos(estados)) assert.ok(h >= 59 && h <= 72, `/api/estado en reposo cada ${h} s`);
  // Pausa a los 12 min: nada a la red y el evento conexion «pausa».
  await sim.reloj.avanzar(2 * 60 * 1000);
  const n = sim.red.llamadas.length;
  assert.equal(sim.motor.estadoTransporte().ritmo, 'pausa');
  assert.equal(sim.eventos.filter((e) => e.nombre === 'conexion').at(-1).datos, 'pausa');
  await sim.reloj.avanzar(30 * 60 * 1000);
  assert.equal(sim.red.llamadas.length, n, 'en pausa no se pide nada');
  // Un toque: §7.8 en el acto (estado, precio y version.json) y de vuelta a «vivo».
  const tToque = sim.reloj.s;
  sim.ventana.tocar();
  await sim.reloj.avanzar(1500);
  const despues = sim.red.llamadas.filter((x) => x.t >= tToque);
  for (const ruta of ['/api/estado', '/price/v3', '/version.json']) assert.ok(despues.some((x) => x.ruta === ruta), `falta ${ruta}`);
  assert.equal(sim.eventos.filter((e) => e.nombre === 'conexion').at(-1).datos, 'vivo');
  assert.equal(sim.motor.estadoTransporte().ritmo, 'activo');
  conexion.cerrar();
});

test('ritmos: «Seguir en vivo sin tocar» alarga la pausa a 60 min; con la pestaña oculta todo se para', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 60 } });
  const { conexion } = await arrancar(sim);
  sim.motor.configurar({ pausaLarga: true });
  await sim.reloj.avanzar(30 * 60 * 1000);
  assert.equal(sim.motor.estadoTransporte().ritmo, 'reposo');
  const n0 = sim.red.llamadas.length;
  await sim.reloj.avanzar(60 * 1000);
  assert.ok(sim.red.llamadas.length > n0, 'en reposo sigue pidiendo');
  await sim.reloj.avanzar(31 * 60 * 1000);
  assert.equal(sim.motor.estadoTransporte().ritmo, 'pausa');
  sim.motor.despertar();
  await sim.reloj.avanzar(2000);
  sim.documento.ocultar(true);
  await sim.reloj.avanzar(1000);
  const n = sim.red.llamadas.length;
  await sim.reloj.avanzar(10 * 60 * 1000);
  assert.equal(sim.red.llamadas.length, n, 'con la pestaña oculta no se pide nada');
  const tVuelta = sim.reloj.s;
  sim.documento.ocultar(false);
  await sim.reloj.avanzar(1500);
  const despues = sim.red.llamadas.filter((x) => x.t >= tVuelta);
  for (const ruta of ['/api/estado', '/price/v3']) assert.ok(despues.some((x) => x.ruta === ruta), `falta ${ruta} al volver`);
  conexion.cerrar();
});
