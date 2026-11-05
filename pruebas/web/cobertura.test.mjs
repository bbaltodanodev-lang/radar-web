// P35 · Cobertura de lapsos y de X (§3.3 y §3.6 de spec-radar-pro.md), con tiempo simulado: el % de filas de la lista
// con valor en cada lapso, el de las ★ en 4h, 12h y 7d (velas de 15 min en segundo plano) y el botón X.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrancar, avanzarTocando, crearMotor } from './simulador.test.mjs';

test('P35: tras 30 min abierta, 5m/1h/6h/24h ≥ 95 %, 1m/15m/30m ≥ 90 %, las ★ con pool ≥ 90 % en 4h/12h/7d y X en el 100 %', async (t) => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 80, semilla: 35, conGt: 0.3 } });
  const mints = [...sim.red.monedas.keys()];
  const estrellas = [mints[4], mints[9], mints[15]];
  sim.almacen.guardarSeguidas(estrellas);
  const { conexion } = await arrancar(sim);

  // A los 5 min: sin historia, 15m y 30m «calentando» (con los minutos que faltan) salvo las que vienen de GT, y las
  // filas que no son ★ dicen «abre la ficha» en 4h, 12h y 7d.
  await avanzarTocando(sim, 300, 60);
  const ahora = sim.reloj.s;
  const sinGt = mints.find((c) => !sim.red.monedas.get(c).gt && !estrellas.includes(c) && (sim.red.monedas.get(c).cand.ent.edad_h ?? 0) > 200);
  const w = sim.motor.wDe(sinGt, ahora);
  assert.equal(w.m30.p, null);
  assert.equal(w.m30.motivo, 'calentando');
  assert.ok(w.m30.faltan >= 24 && w.m30.faltan <= 26, `faltan ${w.m30.faltan} min`);
  for (const l of ['h4', 'h12', 'd7']) assert.equal(w[l].motivo, 'ficha');
  assert.equal(typeof w.m5.p, 'number');

  await avanzarTocando(sim, 26 * 60 + 30, 60);                 // 31,5 min en total
  const c = sim.motor.medidas().cobertura;
  t.diagnostic(`filas ${c.filas} · ${Object.entries(c.lapsos).map(([l, v]) => `${l} ${v} %`).join(' · ')}`);
  t.diagnostic(`★ con pool: ${Object.entries(c.estrellas).map(([l, v]) => `${l} ${v} %`).join(' · ')} · con X declarada ${c.con_x} % · botón X ${c.boton_x} %`);
  for (const l of ['m5', 'h1', 'h6', 'h24']) assert.ok(c.lapsos[l] >= 95, `${l}: ${c.lapsos[l]} %`);
  for (const l of ['m1', 'm15', 'm30']) assert.ok(c.lapsos[l] >= 90, `${l}: ${c.lapsos[l]} %`);
  for (const l of ['h4', 'h12', 'd7']) assert.ok(c.estrellas[l] >= 90, `★ ${l}: ${c.estrellas[l]} %`);
  assert.equal(c.boton_x, 100);
  // Las velas de las ★: una cada 2 min, solo de 15 min y solo de las ★ con pool.
  const velas = sim.red.llamadas.filter((x) => x.ruta === '/api/velas');
  assert.ok(velas.length >= 3 && velas.length <= 17, `velas pedidas: ${velas.length}`);
  for (const v of velas) {
    const q = new URL(v.url, 'https://a.b').searchParams;
    assert.equal(q.get('r'), '15m');
    assert.ok(estrellas.includes(q.get('c')));
  }
  const huecos = velas.slice(1).map((v, i) => v.t - velas[i].t);
  assert.ok(Math.min(...huecos) >= 119, `velas de las ★ más seguidas que cada 2 min: ${Math.min(...huecos)} s`);
  // El evento «ventanas» llega con el w completo (10 lapsos) de cada moneda.
  const ev = sim.eventos.filter((e) => e.nombre === 'ventanas').at(-1).datos;
  assert.equal(Object.keys(ev.m[estrellas[0]]).length, 10);
  assert.equal(typeof ev.m[estrellas[0]].d7.p, 'number');
  conexion.cerrar();
});

test('P35: en reposo y en pausa no se piden velas de las ★', async () => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 50 } });
  sim.almacen.guardarSeguidas([...sim.red.monedas.keys()].slice(0, 3));
  const { conexion } = await arrancar(sim);
  await sim.reloj.avanzar(6 * 60 * 1000);                       // sin tocar: reposo a los 5 min
  const n = sim.red.llamadas.filter((x) => x.ruta === '/api/velas').length;
  await sim.reloj.avanzar(10 * 60 * 1000);                      // reposo y luego pausa
  assert.equal(sim.red.llamadas.filter((x) => x.ruta === '/api/velas').length, n);
  conexion.cerrar();
});
