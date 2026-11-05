// P27 · El SÍ no parpadea (§5.6, F7 y F8 de spec-radar-pro.md): 2 h de tiempo simulado con los fixtures de la v2
// (GATO en SÍ). /api/estado con las edades del memo (5 s), el retraso de las estadísticas de Jupiter (5–15 s), el CDN
// (max-age=10 y stale-while-revalidate=10) y el sondeo alineado de §5.2; precios de price v3 con el retraso propio
// de Jupiter de §5.1 (p50 ≈ 8 s, p90 ≈ 22 s) contra el slot real. No depende de que aparezca un SÍ real.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrancar, avanzarTocando, cuantil, crearMotor, mintValido } from './simulador.test.mjs';

const GATO = mintValido('GATOxyPMb4Ts9dEXq1aQvTMuHk2ScZbD7nRuTfLwpump');

test('P27: en 2 h con GATO en SÍ, F7 ≤ 10 % y F8 (edad mostrada de la actividad) p90 ≤ 50 s con «?» por la actividad ≤ 5 %', async (t) => {
  const sim = crearMotor({ opcionesRed: { latenciaMs: 120, semilla: 27, sigma: 0.12, deriva: 0.03 } });
  const { conexion } = await arrancar(sim);
  conexion.visibles([...sim.red.monedas.keys()].slice(0, 12));
  await avanzarTocando(sim, 2 * 3600, 60);                    // la persona toca cada minuto: ritmo activo
  const m = sim.motor.medidas();
  t.diagnostic(`F1 p50 ${m.F1.p50} s, p90 ${m.F1.p90} s · F2 p90 ${m.F2.p90} s · F4 p50 ${m.F4.p50} s, p90 ${m.F4.p90} s · F5 p95 ${m.F5.p95} s`);
  t.diagnostic(`F7 ${m.F7.pct} % de ${m.F7.n} s en SÍ · F8 edad p50 ${m.F8.p50} s, p90 ${m.F8.p90} s · «?» por la actividad ${m.F8.pct_act} %`);
  // La moneda estuvo en SÍ una parte del tiempo (con el buffer ya lleno: σ, c_m5 y c_h1 del navegador).
  assert.ok(m.F7.n >= 600, `segundos con GATO en SÍ (o que lo estaría con datos frescos): ${m.F7.n}`);
  assert.ok(m.F7.pct <= 10, `F7: ${m.F7.pct} % en «?» por la edad del precio`);
  assert.ok(m.F8.p90 <= 50, `F8: edad mostrada de t_act p90 = ${m.F8.p90} s`);
  assert.ok(m.F8.pct_act <= 5, `F8: ${m.F8.pct_act} % en «?» por la actividad`);
  // Lo demás de §5.6 que mide la misma serie (en directo y sin el monitor).
  assert.ok(m.F1.p50 <= 12 && m.F1.p90 <= 25, `F1: p50 ${m.F1.p50} s, p90 ${m.F1.p90} s`);
  assert.ok(m.F2.p90 <= 29, `F2: p90 ${m.F2.p90} s`);
  assert.ok(m.F4.p90 <= 35, `F4: p90 ${m.F4.p90} s`);
  assert.ok(m.F5.p95 <= 7, `F5: p95 ${m.F5.p95} s`);
  // Con GATO en SÍ, /api/estado va a 15 s (alineado: cada 20 s en la práctica), nunca a más de 1 cada 10 s.
  const estados = sim.red.llamadas.filter((x) => x.ruta === '/api/estado').map((x) => x.t);
  const huecos = estados.slice(1).map((t, i) => t - estados[i]);
  assert.ok(Math.min(...huecos) >= 9.5, `/api/estado con menos de 10 s: ${Math.min(...huecos)}`);
  assert.ok(cuantil(huecos, 0.5) <= 31, `mediana entre /api/estado: ${cuantil(huecos, 0.5)} s`);
  // La venta de GATO se renovó antes de caducar (510 s) y Shield nunca faltó.
  const ent = sim.motor.entMezclado(GATO, sim.reloj.s);
  assert.equal(ent.venta.ok, true);
  assert.ok(sim.reloj.s - ent.venta.t <= 600);
  assert.ok(sim.reloj.s - ent.t_shield <= 1800);
  assert.equal(sim.motor.directo.cupo.modo, 'directo');
  conexion.cerrar();
});
