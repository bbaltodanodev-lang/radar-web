// Las reglas L6 a L8 de spec-lapsos-dinero.md en el núcleo de Radar Pro (§2.3, §7 T4 y §8.3: P1–P4; P5 va en
// pruebas/paridad con el caso «hueco_historial» de casos_ent.json).
// - P1: limiteAprox y la tolerancia de los anillos con los valores de §2.3; deVelas usa el mismo limiteAprox.
// - P2: precioEn elige y devuelve por el final del cierre (un cierre de 15 min ya no esconde 450 s de desfase).
// - P3: deBuffer cuenta 1, 15 y 30 min desde la hora del último precio; un punto más viejo que la tolerancia no vale.
// - P4: anillos restaurados con un hueco de 2 h: «calentando» desde el final del hueco, no «sin_fuente».
// Uso: node --test pruebas/nucleo/lapsos-tramo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Anillos, limiteAprox, tolerancia } from '../../web/nucleo/anillos.js';
import { Historial, toleranciaLapso } from '../../web/nucleo/historial.js';
import { deBuffer, deVelas } from '../../web/nucleo/ventanas.js';
import * as LP from '../../web/lapsos.js';

const T = 1793835100;        // T % 60 = 40: el momento justo de cada lapso cae a mitad de minuto
const m = 'Mint';

test('P1: limiteAprox y tolerancias de §2.3, iguales a las de lapsos.js', () => {
  const s = [60, 900, 1800, 14400, 43200, 604800];
  assert.deepEqual(s.map(limiteAprox), [15, 60, 60, 288, 864, 12096]);
  assert.deepEqual(s.map(limiteAprox), s.map(LP.limiteAprox));
  assert.deepEqual([60, 300, 1800, 14400, 43200].map(toleranciaLapso), [60, 120, 180, 1440, 4320]);
  assert.deepEqual([60, 300, 1800, 14400, 43200].map((x) => tolerancia('m1', x)), [60, 120, 180, 1440, 4320]);
  assert.deepEqual([60, 300, 1800, 14400, 43200].map(toleranciaLapso), [60, 300, 1800, 14400, 43200].map(LP.tolerancia));
  assert.deepEqual([tolerancia('m15', 14400), tolerancia('m15', 604800)], [1800, 60480]);
  assert.deepEqual([limiteAprox(0), limiteAprox(null), toleranciaLapso(-1), toleranciaLapso('x')], [60, 60, 120, 120]);
});

test('P1: deVelas lleva «≈» en 1 min desde 15 s de desvío (antes, 60 s)', () => {
  // velas de 1 min que empiezan en minutos exactos; el momento justo de 1 min (T − 60) cae 40 s después de un final
  const velas = [];
  for (let t = Math.floor(T / 60) * 60 - 3600; t < Math.floor(T / 60) * 60; t += 60) velas.push([t, 1, 1, 1, 1, 10]);
  const w = deVelas(velas, 1.1, T, 100);
  assert.equal(Math.abs(w.m1.desde - (T - 60)), 40);
  assert.deepEqual(w.m1.aprox, ['p']);          // 40 s > 15 s
  assert.deepEqual(w.m15.aprox, []);            // 40 s ≤ 60 s
});

test('P2: precioEn compara y devuelve por el final del cierre', () => {
  const a = new Anillos();
  const obj = Math.floor((T - 14400) / 900) * 900;   // un final de cuarto de hora
  // un cierre de 15 min que empieza 900 s antes del momento justo acaba justo en él: desvío 0, sin «≈»
  a.agregar(m, 'm15', obj - 900, 2);
  let r = a.precioEn(m, obj, 'm15', 14400);
  assert.deepEqual([r.p, r.t, r.desvio, r.aprox], [2, obj, 0, false]);
  // sembrado a t_ref − 14 400 − 450: su final queda 450 s después; ya no sale como si fuera de −450 s escondidos
  const b = new Anillos();
  b.agregar(m, 'm15', Math.floor((obj - 450) / 900) * 900, 3);
  r = b.precioEn(m, obj, 'm15', 14400);
  assert.equal(r.t, Math.floor((obj - 450) / 900) * 900 + 900);
  assert.equal(r.desvio, r.t - obj);
  assert.equal(r.aprox, Math.abs(r.desvio) > 288);
  // a igual distancia de dos finales, el anterior
  const c = new Anillos();
  const k = Math.floor(T / 60) * 60;
  c.agregar(m, 'm1', k - 120, 1);              // acaba en k − 60
  c.agregar(m, 'm1', k, 2);                    // acaba en k + 60
  assert.equal(c.precioEn(m, k, 'm1', 900).p, 1);
});

test('P3: deBuffer cuenta los lapsos nuevos desde la hora del último precio; lo de fuera de la tolerancia no vale', () => {
  const h = new Historial();
  for (let t = T - 2400; t <= T - 20; t += 5) h.agregar(m, t, 1 + (t - T) / 1e6);
  const w = deBuffer(h, null, m, 1, T, 100);
  // el último precio es de T − 20: 1 min busca en T − 80, 15 min en T − 920 (no en T − 60 ni en T − 900)
  assert.equal(w.m1.desde, T - 80);
  assert.equal(w.m15.desde, T - 920);
  assert.deepEqual(w.m1.aprox, []);
  // 5 min y 1 h (los del modelo) siguen desde ahora
  assert.equal(w.m5.desde, T - 300);
  // tras un hueco: precios hasta T − 400 y otra vez desde T − 30. 1 min (momento justo T − 90) no toma el de T − 400
  const g = new Historial();
  for (let t = T - 1200; t <= T - 400; t += 5) g.agregar(m, t, 1);
  for (let t = T - 30; t <= T; t += 5) g.agregar(m, t, 2);
  assert.equal(g.puntoHace(m, 60, T), null);
  assert.deepEqual(g.puntoHace(m, 300, T - 100), [T - 400, 1]);   // 0 s del momento justo
  assert.equal(g.inicioTramo(m), T - 30);
  const w2 = deBuffer(g, null, m, 2, T, 100);
  assert.deepEqual([w2.m1.p, w2.m1.motivo, w2.m1.faltan], [null, 'calentando', 1]);
  // 5 min: el de T − 400 está a 100 s del momento justo (≤ 120 s): vale; 30 min ya cae en el hueco de antes
  assert.equal(w2.m5.p, 100);
  const lejos = new Historial();
  for (let t = T - 1200; t <= T - 500; t += 5) lejos.agregar(m, t, 1);
  for (let t = T - 30; t <= T; t += 5) lejos.agregar(m, t, 2);
  const w3 = deBuffer(lejos, null, m, 2, T, 100);
  assert.deepEqual([w3.m5.p, w3.m5.motivo, w3.m5.faltan], [null, 'calentando', 5]);   // antes, el de hace 8 min 20 s
});

test('P4: anillos restaurados con un hueco de 2 h: «calentando» desde el final del hueco, no «sin_fuente»', () => {
  const a = new Anillos();
  const base = Math.floor(T / 60) * 60;
  // de IndexedDB: 3 h de cierres que acaban hace 2 h
  for (let t = base - 5 * 3600; t < base - 2 * 3600; t += 60) a.agregar(m, 'm1', t, 1);
  // la pestaña vuelve: 5 min de Historial y los minutos ya cerrados en el anillo
  const h = new Historial();
  for (let t = T - 300; t <= T; t += 5) h.agregar(m, t, 1.5);
  a.cerrar(h, T);
  const t0 = a.inicioTramo(m, 'm1');
  assert.ok(t0 > T - 300 && t0 <= T, 'el tramo empieza tras el hueco');
  const w = deBuffer(h, a, m, 1.5, T, 100);
  assert.equal(w.m15.motivo, 'calentando');
  assert.equal(w.m15.faltan, Math.ceil((900 - (T - t0)) / 60));
  assert.equal(w.m30.motivo, 'calentando');
  // sin minutos cerrados todavía en el anillo, cuenta el tramo del Historial
  const b = new Anillos();
  for (let t = base - 5 * 3600; t < base - 2 * 3600; t += 60) b.agregar(m, 'm1', t, 1);
  const w2 = deBuffer(h, b, m, 1.5, T, 100);
  assert.deepEqual([w2.m15.motivo, w2.m15.faltan], ['calentando', 10]);
  // un hueco de 2 minutos no corta el tramo; uno de 3, sí (CORTE_TRAMO.m1)
  const c = new Anillos();
  for (const t of [0, 60, 240, 300]) c.agregar(m, 'm1', base + t, 1);
  assert.equal(c.inicioTramo(m, 'm1'), base + 60);
  c.agregar(m, 'm1', base + 540, 1);
  assert.equal(c.inicioTramo(m, 'm1'), base + 600);
});
