// P2 · Lapsos (spec-radar-pro.md, §3): regla de los contadores (también org y vco), hold, liq y dvol con los
// fixtures, pc, trades truncados, velas rellenadas, ini, motivos, tolerancia proporcional de los anillos con aprox,
// suma de fotos (con una foto que falta), Binance, mezclar y la regla 4 de §3.5 (monedas más jóvenes que el lapso).
//
//   node --test pruebas/nucleo/ventanas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Anillos } from '../../web/nucleo/anillos.js';
import { Historial } from '../../web/nucleo/historial.js';
import { redondear } from '../../web/nucleo/validar.js';
import { fmtNum } from '../../web/modelo.js';
import {
  DECIMALES_PCT, LAPSOS, SEGUNDOS, aplicarEdad, bloqueVacio, completar, deBinance, deBuffer, deDex, deFotos, deGtPool, deJupiter,
  dePrecioV3, deTrades, deVelas, desdeQueNacio, mezclar, porcentajeCompras,
} from '../../web/nucleo/ventanas.js';

const leer = (r) => JSON.parse(readFileSync(new URL(`../datos/${r}`, import.meta.url), 'utf8'));
const [GTA6, TREND] = leer('fixtures-pro/jup_search_redes.json');
const T = 1793835100;
const CAMPOS = Object.keys(bloqueVacio());

test('cada bloque tiene todos los campos (null cuando falta) y los 10 lapsos de §3.1', () => {
  assert.deepEqual(LAPSOS, ['m1', 'm5', 'm15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7']);
  assert.deepEqual(LAPSOS.map((l) => SEGUNDOS[l]), [60, 300, 900, 1800, 3600, 14400, 21600, 43200, 86400, 604800]);
  for (const w of [deJupiter(TREND, T), deDex(leer('fixtures-pro/dex_tokens_redes.json')[0], T), deGtPool(leer('fixtures-pro/gt_pool.json'), T)]) {
    for (const b of Object.values(w)) assert.deepEqual(Object.keys(b), CAMPOS);
  }
});

test('Jupiter: la regla de los contadores (también org y vco) y los cambios en null (§3.4)', () => {
  const w = deJupiter(GTA6, T);
  assert.deepEqual(Object.keys(w), ['m5', 'h1', 'h6', 'h24']);
  // stats5m solo trae sellVolume: el resto de contadores vale 0 y los cambios, null
  assert.deepEqual(w.m5, { ...bloqueVacio('jup', 'token', T), vc: 0, vv: 14.39, vol: 14.39, nc: 0, nv: 0, bil: 0, net: 0, org: 0, vco: 0 });
  const h1 = w.h1;
  assert.equal(h1.p, -0.3803);                                      // 4 decimales (D6)
  assert.deepEqual([h1.vc, h1.vv, h1.vol, h1.nc, h1.nv, h1.bil, h1.net], [165.87, 310.72, 476.6, 8, 9, 16, 8]);
  assert.deepEqual([h1.org, h1.vco], [0, 0]);                       // numOrganicBuyers y buyOrganicVolume omitidos → 0
  assert.deepEqual([h1.pc, h1.pc_base], [34.8036, 'vol']);
  assert.deepEqual([w.h6.org, w.h6.vco], [2, 19.52]);
  const sinStats = deJupiter({ stats1h: { priceChange: 1 } }, T);
  assert.deepEqual(Object.keys(sinStats), ['h1']);                  // sin statsN, el lapso no sale
  assert.equal(deJupiter({ stats5m: { numBuys: 'abc' } }, T).m5.nc, null);   // viene pero no es un número
});

test('hold, liq y dvol en % con los fixtures (holderChange 31,08 con 26 720 holders)', () => {
  const w = deJupiter(TREND, T);
  assert.equal(TREND.holderCount, 26720);
  assert.deepEqual([w.h24.hold, w.h24.liq, w.h24.dvol], [31.0768, 47.8191, 252.2183]);
  assert.deepEqual([w.m5.hold, w.m5.liq, w.m5.dvol], [0.0412, 0.5223, -12.7316]);
  assert.deepEqual([w.h1.hold, w.h1.liq, w.h1.dvol], [1.7052, 6.1889, 11.6871]);
  assert.deepEqual([w.h24.org, w.h24.vco], [463, 378095.04]);
  assert.equal(w.h24.p, 42.8546);
  assert.deepEqual(dePrecioV3({ priceChange24h: 48.470269749056946 }, T), { h24: { ...bloqueVacio('jup', 'token', T), p: 48.4703 } });
  assert.deepEqual(dePrecioV3({}, T), {});
});

test('pc: por volumen (≥ 100 USD), por operaciones (≥ 10) o null', () => {
  assert.deepEqual(porcentajeCompras(60, 40, 1, 1), [60, 'vol']);
  assert.deepEqual(porcentajeCompras(50, 40, 6, 4), [60, 'ops']);
  assert.deepEqual(porcentajeCompras(50, 40, 5, 4), [null, null]);
  assert.deepEqual(porcentajeCompras(null, null, 3, 7), [30, 'ops']);
  assert.deepEqual(porcentajeCompras(0, 0, 0, 0), [null, null]);
});

test('DexScreener: p, nc, nv y vol; vc, vv, bil y net en null; contadores en 0 si faltan', () => {
  const w = deDex(leer('fixtures-pro/dex_tokens_redes.json')[0], T);
  assert.deepEqual(w.m5, { ...bloqueVacio('dex', 'pool', T), nc: 0, nv: 0, vol: 0 });        // priceChange.m5 omitido
  assert.deepEqual(w.h1, { ...bloqueVacio('dex', 'pool', T), p: -0.43, nc: 8, nv: 9, vol: 476.39, pc: 47.0588, pc_base: 'ops' });
  assert.deepEqual(deDex({ txns: {}, volume: {} }, T).h24, { ...bloqueVacio('dex', 'pool', T), nc: 0, nv: 0, vol: 0 });
  assert.deepEqual(deDex({ priceChange: { h6: 2 } }, T).h6, { ...bloqueVacio('dex', 'pool', T), p: 2 });
  assert.deepEqual(deDex({}, T), {});
});

test('GeckoTerminal pool: valores en texto, bil y net aproximados (m15 y m30 incluidos)', () => {
  const w = deGtPool(leer('fixtures-pro/gt_pool.json'), T);
  assert.deepEqual(Object.keys(w), ['m5', 'm15', 'm30', 'h1', 'h6', 'h24']);
  assert.deepEqual(w.m15, { ...bloqueVacio('gt', 'pool', T), p: 0.791, nc: 1, nv: 2, bil: 3, net: -1, vol: 123.29, aprox: ['bil', 'net'] });
  assert.deepEqual([w.m30.p, w.m30.nc, w.m30.nv, w.m30.bil, w.m30.net, w.m30.vol], [-0.132, 4, 5, 9, -1, 228.57]);
  assert.deepEqual([w.h24.pc, w.h24.pc_base], [51.551, 'ops']);
  // la misma forma en las listas (trending_pools): solo los atributos
  assert.deepEqual(deGtPool(leer('fixtures-pro/gt_pool.json').data.attributes, T), w);
  assert.deepEqual(deGtPool({ price_change_percentage: { m5: 'abc' } }, T), {});            // NaN → null, y nada más
  assert.deepEqual(deGtPool(leer('fixtures-pro/gt_429.json'), T), {});
});

test('GT trades: m1 de las operaciones del último minuto, truncado y anómalas', () => {
  const datos = leer('fixtures-pro/gt_trades.json');
  const tiempos = datos.data.map((x) => Date.parse(x.attributes.block_timestamp) / 1000);
  const nuevo = Math.max(...tiempos), viejo = Math.min(...tiempos);
  const ahora = nuevo + 2;
  const r = deTrades(datos, ahora);
  assert.deepEqual([r.t, r.n, r.cubre_s, r.truncado], [nuevo, 300, 194, false]);
  const ult = datos.data.map((x) => x.attributes).filter((a) => Date.parse(a.block_timestamp) / 1000 >= ahora - 60);
  const compras = ult.filter((a) => a.kind === 'buy'), ventas = ult.filter((a) => a.kind === 'sell');
  const suma = (l) => l.reduce((s, a) => s + Number(a.volume_in_usd), 0);
  assert.equal(r.m1.nc, compras.length);
  assert.equal(r.m1.nv, ventas.length);
  assert.equal(r.m1.vc, redondear(suma(compras), 2));
  assert.equal(r.m1.bil, new Set(ult.map((a) => a.tx_from_address)).size);
  assert.equal(r.m1.net, new Set(compras.map((a) => a.tx_from_address)).size - new Set(ventas.map((a) => a.tx_from_address)).size);
  assert.deepEqual([r.m1.f, r.m1.a, r.m1.p, r.m1.aprox], ['gtt', 'pool', null, ['net']]);
  assert.ok(viejo < ahora - 60);

  // 300 operaciones en 40 s: la más vieja es posterior a ahora − 60 → truncado y todo con «≈»
  const ops = [];
  for (let i = 0; i < 300; i++) {
    ops.push({ attributes: { block_timestamp: new Date((ahora - 41 + i * 40 / 300) * 1000).toISOString(), kind: i % 3 ? 'buy' : 'sell',
      volume_in_usd: '2.5', tx_from_address: `w${i % 50}`, is_anomalous: i === 7 } });
  }
  const t = deTrades({ data: ops }, ahora);
  assert.equal(t.truncado, true);
  assert.deepEqual(t.m1.aprox, ['vol', 'vc', 'vv', 'nc', 'nv', 'bil', 'net', 'pc']);
  assert.equal(t.m1.nc + t.m1.nv, 299);                                 // la anómala no cuenta
  assert.equal(t.n, 300);
  assert.deepEqual(deTrades('nada', ahora), { t: null, n: 0, cubre_s: null, truncado: false, m1: null });

  // D7: una moneda nueva con 2 operaciones, las dos del último minuto. Con menos de 300 están todas: no es truncado y
  // solo net va con «≈».
  const op = (dt, kind, quien) => ({ attributes: { block_timestamp: new Date((ahora - dt) * 1000).toISOString(), kind,
    volume_in_usd: '12.5', tx_from_address: quien } });
  const pocas = deTrades({ data: [op(10, 'buy', 'a'), op(20, 'sell', 'b')] }, ahora);
  assert.deepEqual([pocas.n, pocas.truncado, pocas.cubre_s, pocas.m1.aprox], [2, false, 10, ['net']]);
  assert.deepEqual([pocas.m1.nc, pocas.m1.nv, pocas.m1.vol], [1, 1, 25]);
  // 299 en 40 s tampoco (no llegaron las 300); 300 en 40 s, sí.
  const ultimas = (n) => Array.from({ length: n }, (_, i) => op(1 + (i * 40) / n, 'buy', `w${i}`));
  assert.equal(deTrades({ data: ultimas(299) }, ahora).truncado, false);
  assert.equal(deTrades({ data: ultimas(300) }, ahora).truncado, true);
});

// Velas de 1 min rellenadas como /api/velas (§2.8): un hueco repite el cierre anterior con volumen 0.
function rellenar(puntos, paso, hasta) {
  const orden = [...puntos].sort((a, b) => a[0] - b[0]);
  const salida = [];
  for (const v of orden) {
    while (salida.length && salida[salida.length - 1][0] + paso < v[0]) {
      const c = salida[salida.length - 1][4];
      salida.push([salida[salida.length - 1][0] + paso, c, c, c, c, 0]);
    }
    salida.push(v);
  }
  while (salida[salida.length - 1][0] + paso <= hasta - paso) {
    const c = salida[salida.length - 1][4];
    salida.push([salida[salida.length - 1][0] + paso, c, c, c, c, 0]);
  }
  return salida;
}

test('velas: p contra el cierre de hace s, vol del lapso, rellenadas, ini y aprox', () => {
  const T0 = T - 3660;
  const velas = Array.from({ length: 61 }, (_, i) => [T0 + 60 * i, 1 + i / 100, 1 + i / 100, 1 + i / 100, 1 + i / 100, 10 + i]);
  const w = deVelas(velas, 2, T, 100);
  assert.deepEqual(Object.keys(w), ['m1', 'm5', 'm15', 'm30', 'h1']);  // 1 min no llega a 4 h
  const cierre = (ts) => velas.find((v) => v[0] === ts)[4];
  assert.equal(w.m5.p, redondear((2 / cierre(T - 360) - 1) * 100, DECIMALES_PCT));
  assert.equal(w.m5.vol, velas.filter((v) => v[0] > T - 300).reduce((s, v) => s + v[5], 0));
  assert.deepEqual([w.h1.f, w.h1.a, w.h1.ini, w.h1.desde, w.h1.t], ['velas', 'pool', false, T - 3600, T]);

  // las de GT (dispersas) rellenadas: el precio de hace 1 h es el último cierre real anterior
  const gt = leer('fixtures-pro/gt_ohlcv_min1.json').data.attributes.ohlcv_list;
  const ahora = Math.max(...gt.map((v) => v[0])) + 60;
  const rell = rellenar(gt, 60, ahora);
  const r = deVelas(rell, 0.0015, ahora, 15000);
  const real = gt.filter((v) => v[0] + 60 <= ahora - 3600).sort((a, b) => b[0] - a[0])[0];
  assert.equal(r.h1.p, redondear((0.0015 / real[4] - 1) * 100, DECIMALES_PCT));
  assert.equal(r.h1.vol, redondear(gt.filter((v) => v[0] > ahora - 3600).reduce((s, v) => s + v[5], 0), 2));

  // moneda de 30 min: h1 y h4 desde que nació (apertura de la primera vela)
  const joven = Array.from({ length: 30 }, (_, i) => [T - 1800 + 60 * i, 1, 1, 1, 1.5, 1]);
  const wj = deVelas(joven, 3, T, 0.5);
  assert.deepEqual([wj.h1.p, wj.h1.ini], [200, true]);
  assert.equal(wj.m30.ini, false);
  assert.equal(deVelas(joven, 3, T, 100).h1, undefined);              // no es joven: las velas no llegan
  // 15 min: 4 h con aprox si la vela usada se aleja
  const v15 = Array.from({ length: 673 }, (_, i) => [T - 900 * 673 + 900 * i, 1, 1, 1, 1 + i / 1000, 5]);
  const w15 = deVelas(v15, 2, T, 1000);
  assert.deepEqual(Object.keys(w15), ['m15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7']);
  assert.equal(w15.d7.vol, 5 * v15.filter((v) => v[0] > T - 604800).length);
  assert.deepEqual(deVelas([], 1, T, 1), {});
});

test('buffer y anillos: Historial, tolerancia proporcional con aprox, motivos y la moneda joven', () => {
  const h = new Historial(), a = new Anillos(), m = 'Mint';
  for (let t = T - 1200; t <= T; t += 5) h.agregar(m, t, 2 + (t - T) / 10000);
  // anillo de 1 min de 5 h con un hueco entre hace 40 y hace 20 min; anillo de 15 min de 2 días
  for (let t = T - 5 * 3600; t < T; t += 60) if (t < T - 2400 || t > T - 1200) a.agregar(m, 'm1', t, 1 + (T - t) / 100000);
  for (let t = T - 2 * 86400; t < T; t += 900) a.agregar(m, 'm15', t, 3);
  const w = deBuffer(h, a, m, 2, T, 1000);
  assert.deepEqual(Object.keys(w), LAPSOS);
  assert.equal(w.m5.p, redondear((2 / h.precioHace(m, 300, T) - 1) * 100, DECIMALES_PCT));
  assert.deepEqual([w.m5.f, w.m5.a, w.m5.aprox, w.m5.motivo], ['buf', 'token', [], null]);
  // 1 h solo sale del Historial (§3.3), que empezó hace 20 min: «calentando» desde su tramo (L8), faltan 40 min
  assert.deepEqual([w.h1.p, w.h1.motivo, w.h1.faltan], [null, 'calentando', 40]);
  // hueco del anillo justo hace 30 min: el tramo empieza al acabar el primer cierre tras el hueco (hace 18 min 40 s)
  assert.deepEqual([w.m30.p, w.m30.motivo, w.m30.faltan], [null, 'calentando', 12]);
  assert.notEqual(w.h4.p, null);                                     // anillo de 1 min (tolerancia 24 min)
  // el cierre se compara por su final (múltiplo de 60), a 30 s o menos del momento justo
  assert.ok(w.h4.desde % 60 === 0 && Math.abs(w.h4.desde - (T - 14400)) <= 30);
  assert.notEqual(w.h6.p, null);                                     // ya no hay 1 min: anillo de 15 min
  assert.equal(w.d7.motivo, 'calentando');                           // 2 días de 7 (moneda de 1000 h)
  // t_m15: el final del primer cierre del tramo (se alinea a 15 min y acaba 900 s después)
  assert.equal(w.d7.faltan, Math.ceil((604800 - (T - (a.primero(m, 'm15')[0] + 900))) / 60));

  // tolerancia proporcional: cierres cada 30 min, 4 h → el más cercano a ≤ 24 min, con «≈» si se aleja > 288 s
  const b = new Anillos();
  for (let t = T - 6 * 3600 + 600; t < T; t += 1800) b.agregar(m, 'm1', t, 1);
  const w2 = deBuffer(null, b, m, 2, T, 100);
  assert.equal(w2.h4.p, 100);
  assert.deepEqual(w2.h4.aprox, ['p']);
  assert.ok(Math.abs(w2.h4.desde - (T - 14400)) <= 1440);
  assert.equal(w2.m15.motivo, 'sin_fuente');                         // tolerancia de 15 min: max(120, 90) = 120 s

  // calentando con los minutos que faltan
  const c = new Historial();
  for (let t = T - 600; t <= T; t += 5) c.agregar(m, t, 1);
  const w3 = deBuffer(c, null, m, 1, T, 100);
  assert.deepEqual([w3.m5.p, w3.m15.motivo, w3.m15.faltan, w3.h24.faltan], [0, 'calentando', 5, 1430]);

  // moneda de 30 min: desde que nació si el buffer la vio nacer; si no, «no existía»
  const n = new Historial();
  for (let t = T - 1790; t <= T; t += 5) n.agregar(m, t, t < T - 1700 ? 1 : 2);
  const w4 = deBuffer(n, null, m, 2, T, 0.5);
  assert.deepEqual([w4.h1.p, w4.h1.ini, w4.h4.ini, w4.m30.ini], [100, true, true, false]);
  const tarde = new Historial();
  for (let t = T - 600; t <= T; t += 5) tarde.agregar(m, t, 2);
  assert.equal(deBuffer(tarde, null, m, 2, T, 0.5).h1.motivo, 'no_existia');
  assert.equal(deBuffer(h, a, m, null, T, 100).m5.motivo, 'sin_fuente');   // sin precio de ahora
  assert.equal(deBuffer(h, a, m, 2, T, 100).d7.motivo, 'no_existia');      // 100 h: hace 7 d no existía
});

test('suma de fotos (jsum): 3 o 6 de stats5m, 4 o 12 de stats1h; con una que falta, no hay suma', () => {
  const foto = (t, c, v, nc, nv) => ({ t, stats: { buyVolume: c, sellVolume: v, numBuys: nc, numSells: nv, numTraders: 99 } });
  const fotos = [foto(T - 10, 100, 50, 10, 5), foto(T - 305, 200, 100, 20, 10), foto(T - 590, 300, 150, 30, 15), foto(T - 900, 1, 1, 1, 1)];
  const b = deFotos(fotos, 'm15', T);
  assert.deepEqual(b, { ...bloqueVacio('jsum', 'token', T - 10), vc: 600, vv: 300, vol: 900, nc: 60, nv: 30, pc: 66.6667, pc_base: 'vol',
    aprox: ['vol', 'vc', 'vv', 'nc', 'nv', 'pc'] });
  assert.equal(b.bil, null);                                            // no se puede sumar
  assert.equal(deFotos(fotos.filter((f) => f.t !== T - 305), 'm15', T), null);       // falta una
  assert.equal(deFotos([foto(T - 10, 1, 1, 1, 1), foto(T - 350, 1, 1, 1, 1), foto(T - 650, 1, 1, 1, 1)], 'm15', T), null);  // 340 s
  assert.equal(deFotos(fotos, 'm15', T + 400), null);                  // la más nueva es vieja
  assert.equal(deFotos(fotos, 'm30', T), null);                        // faltan 3
  const h = Array.from({ length: 12 }, (_, i) => ({ t: T - 60 - 3600 * i + (i % 2 ? 100 : -100), stats: { buyVolume: 10, numBuys: 1 } }));
  assert.deepEqual([deFotos(h, 'h4', T).vc, deFotos(h, 'h4', T).vv, deFotos(h, 'h12', T).nc], [40, 0, 12]);
  assert.equal(deFotos(h, 'h1', T), null);
  assert.equal(deFotos([[T - 1, { buyVolume: 1 }], [T - 301, { buyVolume: 1 }], [T - 601, { buyVolume: 1 }]], 'm15', T).vc, 3);
});

test('Binance (grandes): p, vol y ops; el resto null', () => {
  const [btc] = leer('fixtures-pro/bn_24hr.json');
  assert.deepEqual(deBinance(btc), { ...bloqueVacio('bin', 'pool', 1793835183.011), p: 3.292, vol: 1745093731.27, ops: 4562855 });
  assert.deepEqual(Object.keys(deBinance(leer('fixtures-pro/bn_24hr.json'))), ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  assert.equal(deBinance(leer('fixtures-pro/bn_ventana_30m.json')).BTCUSDT.p, -0.06);
  assert.equal(deBinance('x'), null);
});

test('D6: los porcentajes van a 0,0001, así la interfaz (un decimal) los redondea una sola vez', () => {
  assert.equal(DECIMALES_PCT, 4);
  // Las 5 celdas de la vista Cripto que salían 0,1 por arriba: 0,548 se guardaba 0,55 y se veía «+0,6 %».
  const [btc] = leer('fixtures-pro/bn_24hr.json');
  for (const [texto, se] of [['0.548', '+0,5'], ['-0.548', '−0,5'], ['10.549', '+10,5'], ['14.248', '+14,2']]) {
    const p = deBinance({ ...btc, priceChangePercent: texto }).p;
    assert.equal(p, Number(texto));
    assert.equal(fmtNum(p, 1, true), se, texto);
  }
  // Lo mismo en Jupiter, el pool de GT, las velas y el buffer (p, pc, hold, liq y dvol).
  const jup = deJupiter({ stats1h: { priceChange: 0.54849, holderChange: 2.34951, buyVolume: 54.849, sellVolume: 45.151 } }, T).h1;
  assert.deepEqual([jup.p, jup.hold, jup.pc], [0.5485, 2.3495, 54.849]);
  assert.equal(deGtPool({ price_change_percentage: { m5: '0.548' } }, T).m5.p, 0.548);
  const velas = Array.from({ length: 10 }, (_, i) => [T - 600 + 60 * i, 1, 1, 1, 1, 10]);
  assert.equal(deVelas(velas, 1.00548, T).m5.p, 0.548);
});

test('mezclar: orden por lapso y por fuente, sin mezclar la actividad, y motivos (§3.5)', () => {
  const bloque = (f, a, datos) => ({ ...bloqueVacio(f, a, T), ...datos });
  const buf = { m5: bloque('buf', 'token', { p: 1.5 }), h6: bloque('buf', 'token', { p: 9 }), m15: bloque('buf', 'token', { p: 2 }),
    h4: bloque('buf', 'token', { p: null, motivo: 'calentando', faltan: 30 }) };
  const jup = deJupiter(TREND, T - 20);
  const gt = { m15: bloque('gt', 'pool', { p: 0.8, nc: 1, nv: 2, bil: 3, net: -1, vol: 123, aprox: ['bil', 'net'] }), h4: bloque('gt', 'pool', { motivo: 'limite' }) };
  const jsum = { m15: bloque('jsum', 'token', { vc: 600, vv: 300, vol: 900, nc: 60, nv: 30, aprox: ['vol', 'vc', 'vv', 'nc', 'nv', 'pc'] }) };
  const w = mezclar(gt, jsum, jup, buf);                              // el orden de los argumentos no importa
  assert.deepEqual([w.m5.p, w.m5.vc, w.m5.f, w.m5.a, w.m5.t], [1.5, jup.m5.vc, 'jup', 'token', T - 20]);
  assert.equal(w.h6.p, jup.h6.p);                                     // en 6 h gana Jupiter al anillo
  assert.deepEqual([w.m15.p, w.m15.f, w.m15.vol, w.m15.bil], [2, 'jsum', 900, null]);   // sin bil de GT
  assert.deepEqual(w.m15.aprox, ['vol', 'vc', 'vv', 'nc', 'nv', 'pc']);
  assert.deepEqual([w.h4.p, w.h4.motivo], [null, 'limite']);          // límite antes que calentando
  assert.deepEqual(mezclar(buf).h4, { ...bloqueVacio('buf', 'token', T), motivo: 'calentando', faltan: 30 });
  assert.deepEqual(mezclar({ h4: bloque('velas', 'pool', { p: 5, aprox: ['p'], desde: T - 14000 }) }).h4.aprox, ['p']);
  assert.equal(mezclar({ h12: bloque('buf', 'token', { motivo: 'calentando', faltan: 9 }) }, { h12: bloque('x', null, { motivo: 'ficha' }) }).h12.motivo, 'ficha');
  assert.equal(mezclar({ d7: bloqueVacio('buf', 'token', T) }).d7.motivo, 'sin_fuente');
  const todo = completar(mezclar(jup), 'ficha');
  assert.deepEqual(Object.keys(todo).sort(), [...LAPSOS].sort());
  assert.deepEqual([todo.d7.motivo, todo.h24.motivo], ['ficha', null]);
  assert.deepEqual(mezclar(), {});
  // un cambio imposible (≤ −100 %: precio ≤ 0) no cuenta: gana el siguiente, o «sin_fuente»
  const roto = { h1: bloque('buf', 'token', { p: -100 }) };
  assert.equal(mezclar(roto, { h1: bloque('jup', 'token', { p: 3 }) }).h1.p, 3);
  assert.deepEqual([mezclar(roto).h1.p, mezclar(roto).h1.motivo], [null, 'sin_fuente']);
});

// Stonkies, de los fixtures: se guardó a los ~9 min de nacer, así que stats1h, stats6h y stats24h cuentan lo mismo
// (todo desde que nació).
const STONKIES = leer('fixtures/jup_search.json').find((x) => x.symbol === 'Stonkies');

test('regla 4 de §3.5: más joven que el lapso → «no existía» en la lista y el mismo «desde que nació» en la ficha', () => {
  const tGuardado = Date.parse(STONKIES.updatedAt) / 1000;
  const edad = (tGuardado - Date.parse(STONKIES.createdAt) / 1000) / 3600;
  assert.ok(edad > 0.1 && edad < 0.2, `edad ${edad}`);
  const jup = deJupiter(STONKIES, tGuardado);
  assert.deepEqual([jup.h1.p, jup.h6.p, jup.h24.p], [1337.5514, 1337.5514, 1337.5514]);
  // El buffer empezó 5 min después de que naciera: no la vio nacer (en ningún lapso, con la misma tolerancia).
  const h = new Historial(), m = 'Mint';
  for (let t = tGuardado - 240; t <= tGuardado; t += 5) h.agregar(m, t, 4.9e-5 * (1 + (t - tGuardado) / 1e5));
  const buf = deBuffer(h, null, m, 4.93e-5, tGuardado, edad);
  for (const l of ['m15', 'm30', 'h1', 'h4', 'd7']) assert.equal(buf[l].motivo, 'no_existia', l);
  const gt = { h6: { ...bloqueVacio('gt', 'pool', tGuardado), p: 55, nc: 3, nv: 1 } };   // un pool: no cuenta
  const partes = [jup, buf, gt];
  const w = completar(mezclar(...partes), 'sin_fuente');
  const jovenes = LAPSOS.filter((l) => edad * 3600 < SEGUNDOS[l]);
  assert.deepEqual(jovenes, ['m15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7']);

  // Lista: «—» con «no_existia» en todos los lapsos más largos que su vida; la actividad (de toda su vida) se queda.
  const lista = aplicarEdad(w, edad, 'lista');
  for (const l of jovenes) assert.deepEqual([lista[l].p, lista[l].ini, lista[l].motivo], [null, false, 'no_existia'], l);
  assert.equal(lista.h1.nc, jup.h1.nc);
  assert.deepEqual([lista.m5.p, lista.m5.motivo], [jup.m5.p, null]);   // 5 min: ya existía

  // Ficha: el mismo cambio desde que nació en todos (el de Jupiter, que cuenta desde la primera operación).
  const nacio = desdeQueNacio(partes, edad);
  assert.deepEqual([nacio.p, nacio.f, nacio.a], [1337.5514, 'jup', 'token']);
  const ficha = aplicarEdad(w, edad, 'ficha', nacio);
  for (const l of jovenes) assert.deepEqual([ficha[l].p, ficha[l].ini, ficha[l].motivo], [1337.5514, true, null], l);
  assert.deepEqual([ficha.m5.p, ficha.m5.ini], [jup.m5.p, false]);
  assert.equal(ficha.h6.f, 'jup');                                  // la actividad sigue siendo la de Jupiter
  // Sin Jupiter: el buffer que sí la vio nacer (con el precio de ahora), igual en todos.
  const h2 = new Historial();
  for (let t = tGuardado - edad * 3600 + 30; t <= tGuardado; t += 5) h2.agregar(m, t, 2e-5);
  const buf2 = deBuffer(h2, null, m, 4e-5, tGuardado, edad);
  const n2 = desdeQueNacio([buf2, gt], edad);
  assert.deepEqual([n2.p, n2.f], [100, 'buf']);
  const f2 = aplicarEdad(completar(mezclar(buf2, gt)), edad, 'ficha', n2);
  for (const l of jovenes) assert.deepEqual([f2[l].p, f2[l].ini], [100, true], l);
  // Sin nada que la viera nacer (solo un pool): «no existía» también en la ficha.
  const f3 = aplicarEdad(completar(mezclar(buf, gt)), edad, 'ficha', desdeQueNacio([buf, gt], edad));
  assert.deepEqual([f3.h6.p, f3.h6.motivo, f3.h6.nc], [null, 'no_existia', 3]);
  // Sin edad, nada cambia.
  assert.deepEqual(aplicarEdad(w, null, 'lista'), w);
  assert.equal(desdeQueNacio(partes, null), null);
});

test('ninguna función lanza con entradas raras', () => {
  const raros = [null, undefined, 0, -1, NaN, Infinity, '', 'x', true, [], {}, [[]], [null], [[1, 2]], { data: 5 }, { data: [null, 5, {}] },
    { stats5m: 'x', stats1h: [], stats24h: { priceChange: {} } }, { txns: { h1: 'x' }, volume: [], priceChange: null }, Object.create(null)];
  for (const x of raros) {
    for (const y of raros) {
      assert.doesNotThrow(() => {
        deJupiter(x, y); dePrecioV3(x, y); deDex(x, y); deGtPool(x, y); deTrades(x, y); deVelas(x, y, y, y);
        deBuffer(x, y, x, y, y, y); deFotos(x, y, y); deFotos(x, 'm15', y); deBinance(x); mezclar(x, y); completar(x, y);
        porcentajeCompras(x, y, x, y); aplicarEdad(x, y, 'ficha', x); desdeQueNacio([x, y], y); desdeQueNacio(x, 0.1);
      });
    }
  }
});
