// P9 · Buffer (spec-radar-pro.md, §3.6; §3.4 de spec-radar-v2.md), la parte del núcleo: precio_hace, sigma_h
// (≥ 20 rendimientos), spark, anillos con huecos, siembra desde IndexedDB, tope de 200 mints y que cada minuto solo
// cambian los registros de la hora en curso. (La otra parte de P9, almacen.js con IndexedDB, es de T3.)
//
//   node --test pruebas/nucleo/historial.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ANILLOS, Anillos, MAX_MINTS, limiteAprox, tolerancia } from '../../web/nucleo/anillos.js';
import { Historial, MAX_PUNTOS, sigmaDeVelas } from '../../web/nucleo/historial.js';
import { desviacionTipica } from '../../web/nucleo/validar.js';

const T = 1793835000;          // múltiplo de 60 y de 900
const m = 'Mint';

test('agregar: ignora precios ≤ 0, horas que no avanzan 4 s y no finitos; como mucho 720 puntos', () => {
  const h = new Historial();
  h.agregar(m, T, 1);
  h.agregar(m, T + 4, 2);              // t ≤ último + 4
  h.agregar(m, T + 5, 0);
  h.agregar(m, T + 6, -1);
  h.agregar(m, T + 7, NaN);
  h.agregar(m, 'x', 3);
  h.agregar(m, T + 8, true);
  assert.deepEqual(h.series.get(m), [[T, 1]]);
  for (let i = 1; i <= 800; i++) h.agregar(m, T + 5 * i, i);
  assert.equal(h.series.get(m).length, MAX_PUNTOS);
  assert.deepEqual(h.series.get(m)[0], [T + 5 * 81, 81]);
  assert.deepEqual(h.ultimo(m), [T + 4000, 800]);
  assert.equal(h.ultimo('otra'), null);
});

test('precioHace: el último punto en o antes de ahora − s, si la serie empieza antes', () => {
  const h = new Historial();
  for (const [t, p] of [[T, 1], [T + 100, 2], [T + 400, 3]]) h.agregar(m, t, p);
  assert.equal(h.precioHace(m, 300, T + 400), 2);         // límite T + 100: el punto justo en el límite cuenta
  assert.equal(h.precioHace(m, 301, T + 400), 1);
  assert.equal(h.precioHace(m, 500, T + 400), null);      // la serie empieza después de T − 100
  assert.equal(h.precioHace(m, 0, T + 400), 3);
  assert.equal(h.precioHace('otra', 1, T), null);
});

test('sigmaH: con ≥ 20 rendimientos entre minutos seguidos; los huecos los cortan', () => {
  const h = new Historial();
  const precios = Array.from({ length: 21 }, (_, i) => 1 + 0.01 * Math.sin(i));
  // dos puntos por minuto: cuenta el último de cada minuto
  precios.forEach((p, i) => { h.agregar(m, T - 1260 + 60 * i + 10, 999); h.agregar(m, T - 1260 + 60 * i + 50, p); });
  const rend = precios.slice(1).map((p, i) => Math.log(p / precios[i]));
  assert.equal(rend.length, 20);
  assert.equal(h.sigmaH(m, T), desviacionTipica(rend) * Math.sqrt(60));
  // con un minuto que falta hay 19 rendimientos seguidos: null
  const g = new Historial();
  precios.forEach((p, i) => { if (i !== 10) g.agregar(m, T - 1260 + 60 * i + 50, p); });
  assert.equal(g.sigmaH(m, T), null);
  assert.equal(new Historial().sigmaH(m, T), null);
  // σ de velas de 1 min (§2.3 de la v2): la misma cuenta con los cierres
  const velas = precios.map((p, i) => [T - 1260 + 60 * i, p, p, p, p, 1]);
  assert.equal(sigmaDeVelas(velas, T), desviacionTipica(rend) * Math.sqrt(60));
  assert.equal(sigmaDeVelas(velas.slice(1), T), null);
  assert.equal(sigmaDeVelas('x', T), null);
  const gt = JSON.parse(readFileSync(new URL('../datos/fixtures/gt_ohlcv.json', import.meta.url), 'utf8')).data.attributes.ohlcv_list;
  assert.ok(sigmaDeVelas(gt, 1793747640 + 60) > 0);
});

test('spark: 25 puntos cada 150 s en % del último; menos de 1 h ajusta t0; menos de 3 puntos, null', () => {
  const h = new Historial();
  for (let i = 0; i <= 360; i++) h.agregar(m, T - 3600 + 10 * i, 100 + i / 10);
  const s = h.spark(m, T);
  assert.equal(s.paso, 150);
  assert.equal(s.p.length, 25);
  assert.equal(s.t0, T - 3600);
  assert.equal(s.p[24], 0);
  assert.equal(s.p[0], -26.5);                           // 100 / 136 − 1 = −26,47 %
  assert.equal(s.p[12], -13.2);                          // 118 / 136 − 1 = −13,24 %
  const corta = new Historial();
  for (let i = 0; i < 100; i++) corta.agregar(m, T - 500 + 5 * i, 1 + i);
  assert.equal(corta.spark(m, T).t0, T - 450);           // empieza en el primer instante con datos
  const dos = new Historial();
  dos.agregar(m, T - 10, 1);
  dos.agregar(m, T, 2);
  assert.equal(dos.spark(m, T), null);
  assert.ok(Object.is(h.spark(m, T).p[24], 0));          // nunca «-0»
});

test('purgar: series viejas fuera de vivos y tope de series', () => {
  const h = new Historial(3);
  for (const [k, t] of [['a', T - 4000], ['b', T - 100], ['c', T - 50], ['d', T - 30], ['e', T - 20]]) h.agregar(k, t, 1);
  h.purgar(T, new Set(['a']));
  // a es vieja pero está en vivos; sobran 2 de 5: salen las de último punto más viejo (b y c)
  assert.deepEqual([...h.series.keys()].sort(), ['a', 'd', 'e']);
  const g = new Historial();
  g.agregar('x', T - 4000, 1);
  g.purgar(T, ['x']);
  assert.ok(g.series.has('x'));
  g.purgar(T, {});
  assert.ok(!g.series.has('x'));
});

test('siembra desde IndexedDB: los cierres de 1 min de la última hora dan c_m5, c_h1 y σ al abrir', () => {
  const h = new Historial();
  const cierres = Array.from({ length: 61 }, (_, i) => [T - 3600 + 60 * i, 1 + i / 100]);
  assert.equal(h.sembrar(m, cierres), 61);
  assert.equal(h.precioHace(m, 300, T), 1.55);
  assert.equal(h.precioHace(m, 3600, T), 1);
  assert.ok(h.sigmaH(m, T) > 0);
  assert.notEqual(h.spark(m, T), null);
  // se mezcla con lo que ya había, en orden, con la regla de los 4 s
  h.agregar(m, T + 5, 2);
  h.sembrar(m, [[T + 2, 9], [T - 3700, 0.9], [T - 3600 + 1, 5], ['x', 1], null]);
  const s = h.series.get(m);
  assert.deepEqual(s[0], [T - 3700, 0.9]);
  assert.ok(!s.some(([t]) => t === T - 3600 + 1));       // a 1 s de otro punto
  assert.ok(s.every((x, i) => i === 0 || x[0] > s[i - 1][0] + 4));
  assert.equal(new Historial().sembrar(m, 'x'), 0);
  // cierres(): el último precio de cada minuto terminado
  const c = new Historial();
  for (let t = T; t < T + 185; t += 5) c.agregar(m, t, t);
  assert.deepEqual(c.cierres(m, T + 185), [[T, T + 55], [T + 60, T + 115], [T + 120, T + 175]]);
  assert.deepEqual(c.cierres(m, T + 185, T), [[T + 60, T + 115], [T + 120, T + 175]]);
  assert.deepEqual(c.cierres(m, T + 179), [[T, T + 55], [T + 60, T + 115]]);
});

test('anillos: cerrar() pasa los minutos y los cuartos de hora terminados, también tarde', () => {
  const h = new Historial(), a = new Anillos();
  for (let t = T; t < T + 1900; t += 5) h.agregar(m, t, 1 + (t - T) / 1e4);
  assert.deepEqual(a.cerrar(h, T + 1800), { m1: 30, m15: 2 });
  assert.deepEqual(a.primero(m, 'm1'), [T, 1 + 55 / 1e4]);
  assert.deepEqual(a.serie(m, 'm15'), [[T, 1 + 895 / 1e4], [T + 900, 1 + 1795 / 1e4]]);
  assert.deepEqual(a.cerrar(h, T + 1800), { m1: 0, m15: 0 });      // nada nuevo
  // un punto con su hora real que llega después de cerrar el minuto lo corrige
  const g = new Historial(), b = new Anillos();
  g.agregar(m, T + 10, 1);
  b.cerrar(g, T + 61);
  g.agregar(m, T + 50, 2);
  b.cerrar(g, T + 65);
  assert.deepEqual(b.serie(m, 'm1'), [[T, 2]]);
  assert.deepEqual(new Anillos().cerrar(null, T), { m1: 0, m15: 0 });
});

test('anillos con huecos: tolerancia proporcional, el anterior a igual distancia, aprox y motivos', () => {
  assert.deepEqual([tolerancia('m1', 14400), tolerancia('m1', 43200), tolerancia('m15', 604800), tolerancia('m1', 900)], [1440, 4320, 60480, 120]);
  assert.deepEqual([limiteAprox(300), limiteAprox(14400)], [60, 288]);
  const a = new Anillos();
  for (let t = T - 6 * 3600; t <= T; t += 60) if (t < T - 4 * 3600 - 1800 || t > T - 4 * 3600 + 600) a.agregar(m, 'm1', t, t);
  // 4 h: el hueco va de 4 h 30 min a 3 h 50 min; el cierre más cercano dentro de ± 24 min es el de hace 3 h 49 min,
  // que acaba (y se compara por su final, P2 de spec-lapsos-dinero.md §8.3) a las T − 14 400 + 720
  const r = a.precioEn(m, T - 14400, 'm1', 14400);
  assert.deepEqual([r.t, r.desvio, r.aprox, r.motivo], [T - 14400 + 720, 720, true, null]);
  assert.equal(a.precioEn(m, T - 14400 - 1200, 'm1', 900).motivo, 'sin_fuente');   // dentro del hueco
  assert.equal(a.precioEn(m, T - 7 * 3600 - 600, 'm1', 900).motivo, 'calentando');   // antes del primer cierre
  assert.equal(a.precioEn('otra', T, 'm1', 60).motivo, 'calentando');
  assert.equal(a.precioEn(m, T - 600, 'm1', 600).aprox, false);
  // a igual distancia gana el anterior
  const b = new Anillos();
  b.agregar(m, 'm1', T - 60, 1);
  b.agregar(m, 'm1', T + 60, 2);
  assert.equal(b.precioEn(m, T, 'm1', 0).p, 1);
  // agregar alinea al paso y corrige el mismo cierre
  assert.equal(b.agregar(m, 'm1', T - 59, 3), true);
  assert.deepEqual(b.serie(m, 'm1'), [[T - 60, 3], [T + 60, 2]]);
  assert.equal(b.agregar(m, 'm1', T - 60, 3), false);
  for (const malo of [[m, 'm5', T, 1], [m, 'm1', T, 0], [m, 'm1', 'x', 1], [5, 'm1', T, 1]]) assert.equal(b.agregar(...malo), false);
  // tope por anillo: 1440 y 672 cierres
  const c = new Anillos();
  for (let i = 0; i < 1500; i++) c.agregar(m, 'm1', T + 60 * i, 1);
  for (let i = 0; i < 700; i++) c.agregar(m, 'm15', T + 900 * i, 1);
  assert.deepEqual([c.serie(m, 'm1').length, c.serie(m, 'm15').length], [ANILLOS.m1.maximo, ANILLOS.m15.maximo]);
});

test('purgar: 24 h y 7 d, mints vacíos fuera y tope de 200 mints (salen los de cierre más viejo)', () => {
  const a = new Anillos();
  for (let i = 0; i < MAX_MINTS + 5; i++) a.agregar(`m${i}`, 'm1', T - 86400 + 60 * i, 1);   // un minuto distinto cada uno
  a.agregar('vieja', 'm1', T - 86400 - 120, 1);
  a.agregar('vieja15', 'm15', T - 604800 - 1800, 1);
  assert.deepEqual(a.purgar(T, new Set(['m0', 'm1'])).sort(), ['m2', 'm3', 'm4', 'm5', 'm6'].sort());
  assert.equal(a.mints().length, MAX_MINTS);
  assert.ok(a.mints().includes('m0') && a.mints().includes('m1') && !a.mints().includes('vieja'));
});

test('exportar/importar para IndexedDB, y cada minuto solo cambian los registros de la hora en curso', () => {
  const h = new Historial(), a = new Anillos();
  for (let t = T - 7200; t < T; t += 5) h.agregar(m, t, 1 + (t % 3600) / 1e5);
  a.cerrar(h, T);
  const cambios = a.tomarCambios();
  // el Historial guarda 1 h: sus cierres caen en dos horas de reloj, y esas son las que cambiaron
  const horas = [...new Set(a.serie(m, 'm1').map(([t]) => Math.floor(t / 3600) * 3600))];
  assert.equal(horas.length, 2);
  assert.deepEqual(cambios.m1, horas.map((hh) => [m, hh]));
  assert.deepEqual(cambios.m15, [m]);
  // un minuto después: solo el registro de la hora en curso
  for (let t = T; t < T + 60; t += 5) h.agregar(m, t, 2);
  a.cerrar(h, T + 60);
  const hora = Math.floor(T / 3600) * 3600;
  assert.deepEqual(a.tomarCambios(), { m1: [[m, hora]], m15: [] });
  assert.deepEqual(a.tomarCambios(), { m1: [], m15: [] });
  assert.deepEqual(a.horaM1(m, hora).at(-1), [T, 2]);
  assert.equal(a.horaM1(m, horas[0]).length, a.serie(m, 'm1').filter(([t]) => t < horas[1]).length);
  // ida y vuelta
  const copia = JSON.parse(JSON.stringify(a.exportar()));
  const b = new Anillos();
  assert.equal(b.importar(copia), a.serie(m, 'm1').length + a.serie(m, 'm15').length);
  assert.deepEqual(b.exportar(), a.exportar());
  assert.deepEqual(a.exportar(['otra']), { v: 1, m1: {}, m15: {} });
  assert.equal(b.importar(null), 0);
  assert.equal(b.importar({ m1: { x: 'nada' } }), 0);
});
