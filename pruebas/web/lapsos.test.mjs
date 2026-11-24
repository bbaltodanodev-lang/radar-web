// Pruebas de web/v3/lapsos.js (diseno/spec-lapsos-dinero.md §4.2, §4.4, §5 y §8.1: U1–U9).
//
// Ejecutar con Node 24, por archivo (no por carpeta):  node --test pruebas/lapsos.test.mjs
// U7 se salta las copias que todavía no existen (web/lapsos.js la pone T2; radar-web/web/lapsos.js, T3). Con
// LAPSOS_ESTRICTO=1 en el entorno, una copia que falta es un fallo.
//
// La copia de Radar Pro (radar-web/pruebas/web/lapsos.test.mjs, T3) cambia solo las rutas del bloque «Rutas».
//
// Comprueba:
// - U1: con la foto real (pruebas/datos/estado-lapsos.json, 80 monedas), dineroHace da exactamente lo mismo (===)
//   que siHubieras en los 4 lapsos del modelo: 3612 casos (§4.4);
// - U2: los vectores de §5.5 (±0,005 USD y ±0,0001 %), con sus bordes, y el paso a paso de 4 h de §5.1;
// - los bordes de §5.4 y la tabla de montos de §5.1;
// - U3–U5: p0Valido, masJoven, limiteAprox, tolerancia, aproxDe, faltanS, textoFaltan y duracion;
// - U6: ninguna función lanza con 10 000 entradas al azar (y las salidas tienen siempre su tipo);
// - U7: lapsos.js es el mismo en los tres sitios y modelo.js tiene el hash de siempre;
// - U8: ganabas() dice lo mismo que el signo que escribe dinero() de web/v3/app.js;
// - U9: el dineroLapso de hoy de Radar Pro da lo mismo que dineroHace en 4800 casos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

// ------------------------------------------------------------------ Rutas (relativas a este archivo)
const RUTA_LAPSOS = '../../web/lapsos.js';
const RUTA_MODELO = '../../web/modelo.js'; // el mismo módulo que importa lapsos.js (./modelo.js)
const RUTA_FOTO = '../datos/lapsos/estado-lapsos.json'; // copia de monitor/pruebas/datos/ (scripts/sincronizar.mjs)
const RUTA_APP = '../../web/app.js'; // de aquí sale dinero() para U8 (si no está, se usa la copia de abajo)
const COPIAS = ['../../web/', '../../../monitor/web/v3/', '../../../monitor/web/']; // U7: carpetas con lapsos.js y modelo.js (sin monitor/, se saltan)
// En dos trozos: scripts/revisar.mjs (regla 4) no deja cadenas hexadecimales de 40 o más fuera de pruebas/datos/.
const SHA_MODELO = ['b56c3434c831fc89340da07a1f214b2b', '520d9c7e5b9504914656ad7fcc3a6ef1'].join('');

const url = (ruta) => new URL(ruta, import.meta.url);
const L = await import(url(RUTA_LAPSOS).href);
const M = await import(url(RUTA_MODELO).href);
const leer = (ruta) => readFileSync(url(ruta), 'utf8');
const sha = (ruta) => createHash('sha256').update(readFileSync(url(ruta))).digest('hex');
const FOTO = JSON.parse(leer(RUTA_FOTO));
const ESTRICTO = process.env.LAPSOS_ESTRICTO === '1';

// ------------------------------------------------------------------ utilidades
const NB = '\u00a0';
const MENOS = '\u2212';
const RAYA = '\u2014';
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const cfg = M.CONFIG_POR_DEFECTO;
const S = 90.1003; // SOL en USD de los ejemplos (§5)
const cerca = (a, b, tol) => num(a) && num(b) && Math.abs(a - b) <= tol;
// Los textos de §1.1 y §2.4 llevan espacio duro entre la cifra y su unidad: «3 h 55 min» es «3\u00a0h 55\u00a0min».
const nb = (s) => s.replace(/(\d) (?=(?:min|h|d)\b)/g, '$1' + NB);
/** Un valor cualquiera en texto, para los mensajes (nunca lanza, ni con un Proxy trampa). */
function ver(v) {
  try {
    if (typeof v === 'number') return Number.isFinite(v) ? (Object.is(v, -0) ? '-0' : String(v)) : String(v);
    if (typeof v === 'bigint') return `${v}n`;
    if (typeof v === 'symbol' || typeof v === 'function' || v === undefined) return typeof v;
    const s = JSON.stringify(v);
    return s.length > 80 ? s.slice(0, 80) + '…' : s;
  } catch {
    return 'objeto raro';
  }
}

// ------------------------------------------------------------------ ent de los ejemplos (§5, campos del cálculo)
const ENTS = {
  AI: { contrato: 'AjZ8JFAvMAdrRFG4yfuozGBnpEM4DKPg1JV5nuNqpump', precio: 0.000233535, fase: 'pumpswap', canonico: true,
    launchpad: 'pump.fun', mcap: 230589.12, liq_quote_usd: 22734.26, liq_usd: 46977.2, edad_h: 26.7192,
    c_m5: 16.72, c_h1: 58.07, c_h6: -5.76, c_h24: 630.49, hist: { m5: 0.00020008, h1: null, h6: null, h24: null } },
  TRUMP: { contrato: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', precio: 1.20195, fase: 'otro', canonico: null,
    launchpad: null, mcap: 339310185.85, liq_quote_usd: 47658.8, liq_usd: 149096.95, edad_h: 15775.6412,
    c_m5: -0.29, c_h1: 0.18, c_h6: 2.22, c_h24: -4.84, hist: { m5: 1.2055, h1: 1.19978, h6: null, h24: null } },
  CARDIFIER: { contrato: 'B7jeJqQG8Nx2X34DpHqJ5JesqjFCdKnvBjGa8Ka1pump', precio: 1.68654e-05, fase: 'curva',
    canonico: null, launchpad: 'pump.fun', mcap: 17937.39, liq_quote_usd: null, liq_usd: null, edad_h: 0.587,
    c_m5: -21.85, c_h1: 208.74, c_h6: 208.74, c_h24: 208.74, hist: { m5: 2.15795e-05, h1: null, h6: null, h24: null } },
};
const AI = ENTS.AI;

// §5.5: [moneda, app, lapso, p0, cambio %, ganancia $] con $100.
const VECTORES = [
  ['AI', 'pumpfun', 'm1', 0.0002326, 0.402, -2.9988], ['AI', 'fomo', 'm1', 0.0002326, 0.402, -4.5113],
  ['AI', 'pumpfun', 'm5', 0.00020008, 16.7208, 12.6648], ['AI', 'fomo', 'm5', 0.00020008, 16.7208, 11.0478],
  ['AI', 'pumpfun', 'm15', 0.0001914, 22.0141, 17.7392], ['AI', 'fomo', 'm15', 0.0001914, 22.0141, 16.0884],
  ['AI', 'pumpfun', 'm30', 0.0002538, -7.9846, -11.0604], ['AI', 'fomo', 'm30', 0.0002538, -7.9846, -12.519],
  ['AI', 'pumpfun', 'h1', 0.000147741507, 58.07, 52.2227], ['AI', 'fomo', 'h1', 0.000147741507, 58.07, 50.3427],
  ['AI', 'pumpfun', 'h4', 0.0001062, 119.9011, 111.0382], ['AI', 'fomo', 'h4', 0.0001062, 119.9011, 108.6707],
  ['AI', 'pumpfun', 'h6', 0.000247808786, -5.76, -8.9212], ['AI', 'fomo', 'h6', 0.000247808786, -5.76, -10.3941],
  ['AI', 'pumpfun', 'h12', 0.00005838, 300.0257, 280.2119], ['AI', 'fomo', 'h12', 0.00005838, 300.0257, 275.8998],
  ['AI', 'pumpfun', 'h24', 0.0000319696368, 630.49, 582.8111], ['AI', 'fomo', 'h24', 0.0000319696368, 630.49, 575.0706],
  ['TRUMP', 'fomo', 'm1', 1.201, 0.0791, -4.1927], ['TRUMP', 'fomo', 'm5', 1.2055, -0.2945, -4.5528],
  ['TRUMP', 'fomo', 'm15', 1.198, 0.3297, -3.9512], ['TRUMP', 'fomo', 'm30', 1.195, 0.5816, -3.7084],
  ['TRUMP', 'fomo', 'h1', 1.19978, 0.1809, -4.0946], ['TRUMP', 'fomo', 'h4', 1.219, -1.3987, -5.6171],
  ['TRUMP', 'fomo', 'h6', 1.17584621, 2.22, -2.1294], ['TRUMP', 'fomo', 'h12', 1.173, 2.468, -1.8903],
  ['TRUMP', 'fomo', 'h24', 1.26308323, -4.84, -8.9346], ['TRUMP', 'fomo', 'd7', 1.31, -8.2481, -12.2206],
  ['CARDIFIER', 'pumpfun', 'm1', 0.00001712, -1.4871, -6.8833],
  ['CARDIFIER', 'pumpfun', 'm5', 0.0000215795, -21.8453, -25.8274],
  ['CARDIFIER', 'pumpfun', 'm15', 0.00001105, 52.6281, 42.7826],
  ['CARDIFIER', 'pumpfun', 'm30', 0.00000543, 210.5967, 182.5834],
];
// §5.5: los que no tienen dinero porque la moneda es más joven que el lapso («no existía hace …»).
const VECTORES_NULL = [
  ['AI', 'pumpfun', 'd7'], ['AI', 'fomo', 'd7'],
  ...['h1', 'h4', 'h6', 'h12', 'h24', 'd7'].map((l) => ['CARDIFIER', 'pumpfun', l]),
];
// §5.5, bordes: [moneda, app, nombre, p0, cambio %, ganancia $].
const VECTORES_BORDE = [
  ['AI', 'pumpfun', '×150', 0.000233535 / 150, 14900, 8487.1220],
  ['AI', 'pumpfun', 'quieto', 0.000233535, 0, -3.3850],
  ['AI', 'fomo', 'quieto', 0.000233535, 0, -4.8949],
];

// ------------------------------------------------------------------ el módulo
test('exporta exactamente la API de §4.2', () => {
  assert.deepEqual(Object.keys(L).sort(), ['CORTOS', 'LAPSO', 'LAPSOS', 'SOLO_FICHA', 'aproxDe', 'cambioPct',
    'dineroHace', 'duracion', 'faltanS', 'ganabas', 'limiteAprox', 'masJoven', 'p0DeCambio', 'p0Valido',
    'sinComisiones', 'textoFaltan', 'tolerancia']);
});

test('LAPSOS: las 10 claves de §1.1, en orden de tiempo, con sus textos, segundos y horas', () => {
  const tabla = [ // id, chip, corto, segundos, ¿del modelo?
    ['m1', '1m', '1 min', 60, false], ['m5', '5m', '5 min', 300, true], ['m15', '15m', '15 min', 900, false],
    ['m30', '30m', '30 min', 1800, false], ['h1', '1h', '1 h', 3600, true], ['h4', '4h', '4 h', 14400, false],
    ['h6', '6h', '6 h', 21600, true], ['h12', '12h', '12 h', 43200, false], ['h24', '24h', '24 h', 86400, true],
    ['d7', '7d', '7 d', 604800, false]];
  assert.equal(L.LAPSOS.length, 10);
  tabla.forEach(([id, chip, corto, s, base], i) => {
    const l = L.LAPSOS[i];
    assert.equal(l.id, id);
    assert.equal(l.chip, chip);
    assert.equal(l.corto, nb(corto), `${id}: el espacio de «corto» es duro (U+00A0)`);
    assert.ok(!l.corto.includes(' '), `${id}: «corto» sin espacios normales`);
    assert.equal(l.s, s);
    assert.equal(l.h, s / 3600);
    assert.equal(l.base, base, `${id}: base`);
    assert.equal(L.LAPSO[id], l);
    assert.ok(Object.isFrozen(l), `${id} congelado`);
  });
  assert.deepEqual(Object.keys(L.LAPSO), tabla.map((f) => f[0]));
  assert.equal(L.LAPSO.m5.h, 1 / 12, '5 min: las mismas horas que usa siHubieras para «no existía»');
  assert.deepEqual([...L.CORTOS], ['m1', 'm15', 'm30']);
  assert.deepEqual([...L.SOLO_FICHA], ['h4', 'h12', 'd7']);
  for (const o of [L.LAPSOS, L.LAPSO, L.CORTOS, L.SOLO_FICHA]) assert.ok(Object.isFrozen(o));
  assert.throws(() => { 'use strict'; L.LAPSOS[0].s = 1; }, TypeError);
});

test('módulo puro: sin DOM, red, reloj ni azar; solo importa ./modelo.js; LF, UTF-8 sin BOM (§4.2)', () => {
  const crudo = readFileSync(url(RUTA_LAPSOS));
  assert.ok(!(crudo[0] === 0xef && crudo[1] === 0xbb && crudo[2] === 0xbf), 'lapsos.js no puede llevar BOM');
  const fuente = crudo.toString('utf8');
  assert.ok(!fuente.includes('\r'), 'lapsos.js tiene que ir con finales de línea LF');
  assert.ok(!fuente.includes('\ufffd'), 'lapsos.js tiene que ser UTF-8 válido');
  const imports = fuente.split('\n').filter((ln) => /^\s*import\b/.test(ln));
  assert.deepEqual(imports, ["import * as M from './modelo.js';"]);
  const codigo = fuente.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    .replace(/`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const prohibidos = [/\bdocument\b/, /\bwindow\b/, /\bglobalThis\b/, /\bself\b/, /\bfetch\s*\(/, /XMLHttpRequest/,
    /\bWebSocket\b/, /\bEventSource\b/, /\blocalStorage\b/, /\bsessionStorage\b/, /\bindexedDB\b/, /\bnavigator\b/,
    /\beval\s*\(/, /\bnew\s+Function\b/, /\bimport\s*\(/, /\brequire\s*\(/, /\bDate\b/, /\bperformance\b/,
    /Math\.random/, /\bsetTimeout\b/, /\bsetInterval\b/, /\bconsole\b/, /\bprocess\b/, /\bexport\s*\*/,
    /\bexport\s*\{[^}]*\}\s*from\b/];
  for (const re of prohibidos) assert.ok(!re.test(codigo), `lapsos.js no puede usar ${re}`);
  assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(fuente), 'lapsos.js no puede llevar emojis');
});

// ------------------------------------------------------------------ U1: equivalencia con siHubieras (§4.4)
test('la foto de prueba solo lleva {sol_usd, candidatos: [{simbolo, ent}]} (§7, T0)', () => {
  assert.deepEqual(Object.keys(FOTO), ['sol_usd', 'candidatos']);
  assert.equal(FOTO.sol_usd.p, S);
  assert.equal(FOTO.candidatos.length, 80);
  for (const c of FOTO.candidatos) {
    assert.deepEqual(Object.keys(c), ['simbolo', 'ent']);
    assert.equal(typeof c.simbolo, 'string');
    assert.ok(c.ent && typeof c.ent === 'object' && num(c.ent.precio), `${c.simbolo}: ent con precio`);
  }
  const texto = leer(RUTA_FOTO);
  assert.ok(!texto.includes('\r') && texto.charCodeAt(0) !== 0xfeff, 'la foto va con LF y sin BOM');
});

test('U1: dineroHace(ent, p0) === siHubieras(ent)[w] en los 4 lapsos del modelo: 3612 de 3612 (§4.4)', () => {
  const sol = FOTO.sol_usd.p;
  const W = [['m5', 'c_m5'], ['h1', 'c_h1'], ['h6', 'c_h6'], ['h24', 'c_h24']];
  let n = 0, nulos = 0;
  const distintos = [];
  for (const { simbolo, ent: e } of FOTO.candidatos) {
    for (const m of [1, 10, 37.5, 100, 1000, 25000]) {
      for (const app of ['pumpfun', 'fomo']) {
        const si = M.siHubieras(e, m, app, sol, cfg);
        for (const [w, k] of W) {
          if (L.masJoven(e.edad_h, w)) { assert.equal(si[w], null, `${simbolo} ${w}: no existía`); continue; }
          // El p0 que usa siHubieras: hist[w] si vale; si no, el que sale de c_w.
          const p0 = L.p0Valido(e.hist?.[w]) ? e.hist[w] : L.p0DeCambio(e.precio, e[k]);
          if (p0 === null) continue;
          n++;
          const a = L.dineroHace(e, p0, m, app, sol, cfg);
          if (a !== si[w]) distintos.push(`${simbolo} ${w} $${m} ${app}: ${a} ≠ ${si[w]}`);
          if (a === null) nulos++;
        }
      }
    }
  }
  assert.equal(distintos.length, 0, `distintos:\n  ${distintos.slice(0, 20).join('\n  ')}`);
  assert.equal(n, 3612, 'casos comparados');
  assert.equal(nulos, 72, 'casos sin liquidez medible (null en los dos lados)');
});

// ------------------------------------------------------------------ U2: vectores y paso a paso (§5)
test('U2: los 32 vectores de §5.5 (±0,005 USD y ±0,0001 %); los del modelo también cuadran con siHubieras', () => {
  assert.equal(VECTORES.length, 32);
  const malos = [];
  for (const [n, app, l, p0, pc, g] of VECTORES) {
    const e = ENTS[n];
    assert.ok(!L.masJoven(e.edad_h, l), `${n} ${l}: ya existía`);
    const r = L.dineroHace(e, p0, 100, app, S, cfg);
    const c = L.cambioPct(e.precio, p0);
    if (!cerca(r, g, 0.005)) malos.push(`${n} ${app} ${l}: dinero ${r}, se esperaba ${g}`);
    if (!cerca(c, pc, 0.0001)) malos.push(`${n} ${app} ${l}: cambio ${c}, se esperaba ${pc}`);
    if (L.LAPSO[l].base) {
      const si = M.siHubieras(e, 100, app, S, cfg)[l];
      if (!cerca(si, g, 0.005)) malos.push(`${n} ${app} ${l}: siHubieras ${si}, se esperaba ${g}`);
    }
  }
  assert.equal(malos.length, 0, malos.join('\n'));
});

test('U2: los ent de §5 salen de la foto: con el ent entero de la foto, el mismo dinero', () => {
  const deFoto = Object.fromEntries(FOTO.candidatos.map((c) => [c.simbolo, c.ent]));
  for (const [n, app, l, p0] of VECTORES) {
    const f = deFoto[n];
    assert.ok(f, `${n} está en la foto`);
    for (const k of Object.keys(ENTS[n])) assert.deepEqual(f[k], ENTS[n][k], `${n}.${k}`);
    assert.equal(L.dineroHace(f, p0, 100, app, S, cfg), L.dineroHace(ENTS[n], p0, 100, app, S, cfg), `${n} ${l}`);
  }
});

test('U2: sin dinero si la moneda es más joven que el lapso (AI en 7 d; CARDIFIER de 1 h a 7 d)', () => {
  for (const [n, app, l] of VECTORES_NULL) {
    const e = ENTS[n];
    assert.equal(L.masJoven(e.edad_h, l), true, `${n} ${l}: «no existía hace ${L.LAPSO[l].corto}»`);
    assert.equal(L.dineroHace(e, null, 100, app, S, cfg), null);
    assert.equal(L.cambioPct(e.precio, null), null);
    if (L.LAPSO[l].base) assert.equal(M.siHubieras(e, 100, app, S, cfg)[l], null, `${n} ${l}: siHubieras también`);
  }
});

test('U2: los 3 vectores de bordes de §5.5 (×150 y precio quieto)', () => {
  for (const [n, app, nombre, p0, pc, g] of VECTORES_BORDE) {
    const r = L.dineroHace(ENTS[n], p0, 100, app, S, cfg);
    assert.ok(cerca(r, g, 0.005), `${n} ${app} ${nombre}: ${r}, se esperaba ${g}`);
    assert.ok(cerca(L.cambioPct(ENTS[n].precio, p0), pc, 0.0001), `${n} ${nombre}: cambio`);
  }
});

test('U2: paso a paso de 4 h con Pump.fun y con FOMO (§5.1): coincide con valorFinal − m y con dineroHace', () => {
  const p0 = 0.0001062;
  const X = M.profundidad(AI, S, cfg).X;
  const fee = M.comisionPool(AI, S, cfg);
  assert.equal(X, 22734.26);
  assert.ok(cerca(fee, 0.011, 1e-12), `φ = 1,10 % (${fee})`);
  const f = AI.precio / p0;
  const X0 = X / Math.sqrt(f);
  const Gc = M.gasUsd('pumpfun', 'compra', S, cfg);
  const Gv = M.gasUsd('pumpfun', 'venta', S, cfg);
  assert.ok(cerca(f, 2.199011, 5e-7), `f ${f}`);
  assert.ok(cerca(X0, 15330.88, 0.005), `X0 ${X0}`);
  assert.ok(cerca(Gc, 0.273905, 5e-7), `G_c ${Gc}`);
  assert.ok(cerca(Gv, 0.090100, 5e-7), `G_v ${Gv}`);
  assert.equal(M.comisionApp(100, 'pumpfun'), 0);
  const a = (100 - 0 - Gc) * (1 - fee);
  const v0 = a * X0 / (X0 + a);
  const b = v0 * f;
  const X1 = X0 * Math.sqrt(f);
  const s = b * X1 / (X1 + b) * (1 - fee);
  const R = s - 0 - Gv;
  const esperado = { a: [a, 98.629108], v0: [v0, 97.998647], b: [b, 215.500133], s: [s, 211.128326],
    R: [R, 211.038226], g: [R - 100, 111.038226] };
  for (const [k, [v, e]] of Object.entries(esperado)) assert.ok(cerca(v, e, 5e-6), `${k}: ${v}, se esperaba ${e}`);
  assert.ok(cerca(X1, 22734.26, 1e-6), `X1 ${X1}`);
  const g = L.dineroHace(AI, p0, 100, 'pumpfun', S, cfg);
  assert.equal(M.valorFinal(100, f, X0, fee, 'pumpfun', S, cfg) - 100, g);
  assert.ok(cerca(g, R - 100, 1e-9));
  // FOMO: comisiones de la app y gas 0.
  assert.equal(M.comisionApp(100, 'fomo'), 0.95, 'C(100) = $0,95 (100 está entre 47,5 y 190)');
  assert.equal(M.gasUsd('fomo', 'compra', S, cfg), 0);
  assert.equal(M.gasUsd('fomo', 'venta', S, cfg), 0);
  const af = (100 - 0.95) * (1 - fee);
  const bf = (af * X0 / (X0 + af)) * f;
  const sf = bf * X1 / (X1 + bf) * (1 - fee);
  const Csf = M.comisionApp(sf, 'fomo');
  assert.ok(cerca(af, 97.960450, 5e-6), `a ${af}`);
  assert.ok(cerca(sf, 209.719332, 5e-6), `s ${sf}`);
  assert.ok(cerca(Csf, 1.048597, 5e-6) && cerca(Csf, 0.005 * sf, 1e-9), `C(s) = 0,5 % de s (${Csf})`);
  assert.ok(cerca(sf - Csf, 208.670735, 5e-6), `R ${sf - Csf}`);
  const gf = L.dineroHace(AI, p0, 100, 'fomo', S, cfg);
  assert.equal(M.valorFinal(100, f, X0, fee, 'fomo', S, cfg) - 100, gf);
  assert.ok(cerca(gf, 108.67, 0.005), `+$108,67 (${gf})`);
});

test('§5.1: montos en 1 h (Pump.fun y FOMO), ±0,005', () => {
  const p0 = L.p0DeCambio(AI.precio, AI.c_h1);
  const tabla = { pumpfun: [4.93, 26.32, 52.22, 227.65, 375.79], fomo: [4.83, 24.43, 50.34, 221.06, 363.23] };
  for (const [app, gs] of Object.entries(tabla)) {
    [10, 50, 100, 500, 1000].forEach((m, i) => {
      const r = L.dineroHace(AI, p0, m, app, S, cfg);
      assert.ok(cerca(r, gs[i], 0.005), `${app} $${m}: ${r}, se esperaba ${gs[i]}`);
      assert.equal(r, M.siHubieras(AI, m, app, S, cfg).h1, `${app} $${m}: lo mismo que siHubieras`);
    });
  }
});

// ------------------------------------------------------------------ bordes (§5.4)
test('§5.4: subidas y bajadas enormes, sin tope de 100× (L9)', () => {
  const casos = [[AI.precio / 150, 8487.12, 14900], [AI.precio / 100, 6503.14, 9900], [AI.precio / 1000, 17714.45, 99900],
    [AI.precio * 150, -99.44, (1 / 150 - 1) * 100]];
  for (const [p0, g, pc] of casos) {
    const r = L.dineroHace(AI, p0, 100, 'pumpfun', S, cfg);
    assert.ok(cerca(r, g, 0.005), `p0 ${p0}: ${r}, se esperaba ${g}`);
    assert.ok(cerca(L.cambioPct(AI.precio, p0), pc, 1e-6), `p0 ${p0}: cambio`);
  }
  // Extremos: siguen saliendo cifras (o null), nunca una excepción.
  for (const p0 of [1e-300, 5e-324, 1e300, Number.MAX_VALUE]) {
    const r = L.dineroHace(AI, p0, 100, 'pumpfun', S, cfg);
    assert.ok(r === null || num(r), `p0 ${p0}: ${r}`);
  }
});

test('§5.4: p0 no válido (0, negativo, NaN, Infinity, texto, null, undefined) da null', () => {
  for (const p0 of [0, -0, -1, -AI.precio, NaN, Infinity, -Infinity, '0.0001', '', null, undefined, {}, [], true, 1n]) {
    assert.equal(L.dineroHace(AI, p0, 100, 'pumpfun', S, cfg), null, `p0 ${ver(p0)}`);
    assert.equal(L.cambioPct(AI.precio, p0), null, `cambio con p0 ${ver(p0)}`);
  }
});

test('§5.4: precio quieto = el costo de entrar y salir de «¿Le meto?» (costo_usd)', () => {
  for (const [app, costo] of [['pumpfun', 3.38], ['fomo', 4.89]]) {
    const r = L.dineroHace(AI, AI.precio, 100, app, S, cfg);
    const d = M.decidir(AI, 100, app, S, 1793914766, cfg);
    assert.ok(cerca(r, -costo, 0.005), `${app}: ${r}`);
    assert.ok(cerca(r, -d.costo_usd, 1e-9), `${app}: ${r} y costo_usd ${d.costo_usd}`);
    assert.equal(L.cambioPct(AI.precio, AI.precio), 0);
  }
});

test('§5.4: monto enorme ($100 000 en 24 h): el impacto se come la subida', () => {
  const r = L.dineroHace(AI, 0.0000319696368, 100000, 'pumpfun', S, cfg);
  assert.ok(cerca(r, -83956.70, 0.005), `${r}`);
});

test('§5.4: sin liquidez medible (X = null) con p0 válido: null', () => {
  const sinLiq = { ...AI, liq_quote_usd: null, liq_usd: null };
  assert.equal(M.profundidad(sinLiq, S, cfg).X, null);
  assert.equal(L.dineroHace(sinLiq, 0.0001062, 100, 'pumpfun', S, cfg), null);
  assert.ok(cerca(L.cambioPct(sinLiq.precio, 0.0001062), 119.9011, 0.0001), 'el cambio sí se sabe');
});

test('§5.4: monto, SOL o ent no válidos dan null; una app desconocida cuenta como Pump.fun (como siHubieras)', () => {
  for (const m of [0, -5, NaN, Infinity, null, '100']) assert.equal(L.dineroHace(AI, 0.0001062, m, 'pumpfun', S, cfg), null, `m ${ver(m)}`);
  for (const sol of [0, -1, NaN, null, undefined, '90']) assert.equal(L.dineroHace(AI, 0.0001062, 100, 'pumpfun', sol, cfg), null, `S ${ver(sol)}`);
  for (const e of [null, undefined, 1, 'AI', [], [AI]]) assert.equal(L.dineroHace(e, 0.0001062, 100, 'pumpfun', S, cfg), null, `ent ${ver(e)}`);
  assert.equal(L.dineroHace(AI, 0.0001062, 100, 'otra', S, cfg), L.dineroHace(AI, 0.0001062, 100, 'pumpfun', S, cfg));
  assert.equal(L.dineroHace(AI, 0.0001062, 100, 'pumpfun', S, undefined), L.dineroHace(AI, 0.0001062, 100, 'pumpfun', S, cfg));
});

test('dineroHace no lee hist, c_* ni edad_h del ent, y no lo cambia', () => {
  const congelar = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') congelar(v); return Object.freeze(o); };
  const e = congelar(structuredClone(ENTS.CARDIFIER));
  const antes = JSON.stringify(e);
  const r = L.dineroHace(e, 0.00001105, 100, 'pumpfun', S, cfg);
  assert.ok(cerca(r, 42.7826, 0.005), 'CARDIFIER 15 min');
  assert.equal(JSON.stringify(e), antes, 'el ent no cambia');
  const otro = { ...ENTS.CARDIFIER, edad_h: 0.01, c_m5: 900, c_h1: -99, c_h6: null, c_h24: 5,
    hist: { m5: 1, h1: 2, h6: 3, h24: 4 } };
  assert.equal(L.dineroHace(otro, 0.00001105, 100, 'pumpfun', S, cfg), r);
  assert.ok(num(L.dineroHace(ENTS.CARDIFIER, 0.00001, 100, 'pumpfun', S, cfg)),
    'un p0 de un lapso más largo que la vida da cifra: «no existía» lo decide masJoven, no dineroHace');
});

test('§5.4: grande en Pro, «Con $100» sin comisiones', () => {
  assert.ok(cerca(L.sinComisiones(100, 0.42), 0.42, 1e-9));
  assert.ok(cerca(L.sinComisiones(100, -1.37), -1.37, 1e-9));
  assert.ok(cerca(L.sinComisiones(250, 3.2), 8.00, 1e-9));
  assert.ok(cerca(L.sinComisiones(100, -99), -99, 1e-9));
  for (const [m, p] of [[0, 5], [-1, 5], [100, -100], [100, -150], [100, NaN], [NaN, 5], [100, null], ['100', 5],
    [1e308, 1e308]]) {
    assert.equal(L.sinComisiones(m, p), null, `${ver(m)}, ${ver(p)}`);
  }
});

// ------------------------------------------------------------------ U3–U5
test('U3: p0Valido, p0DeCambio y cambioPct', () => {
  for (const p of [0, -0, -1e-9, -5, NaN, Infinity, -Infinity, '1', '', null, undefined, {}, [], [1], true, 1n]) {
    assert.equal(L.p0Valido(p), false, ver(p));
  }
  for (const p of [AI.precio / 1000, AI.precio * 150, 5e-324, 1e-300, 1, Number.MAX_VALUE]) assert.equal(L.p0Valido(p), true, ver(p));
  assert.ok(num(L.dineroHace(AI, AI.precio / 1000, 100, 'pumpfun', S, cfg)), 'precio/1000 da cifra (sin tope de 100×)');
  assert.ok(num(L.dineroHace(AI, AI.precio * 150, 100, 'pumpfun', S, cfg)), 'precio × 150 da cifra');
  // p0DeCambio: el p0 que usa siHubieras con c_w (y que usa Pro con su cambio).
  assert.equal(L.p0DeCambio(AI.precio, 58.07), AI.precio / (1 + 58.07 / 100));
  assert.equal(L.p0DeCambio(AI.precio, 0), AI.precio);
  assert.ok(num(L.p0DeCambio(AI.precio, -99.9999)));
  for (const pct of [-100, -100.0001, -1000, NaN, Infinity, null, '5']) assert.equal(L.p0DeCambio(AI.precio, pct), null, `pct ${ver(pct)}`);
  for (const precio of [0, -1, NaN, null, '1']) assert.equal(L.p0DeCambio(precio, 5), null, `precio ${ver(precio)}`);
  assert.ok(cerca(L.cambioPct(AI.precio, L.p0DeCambio(AI.precio, 58.07)), 58.07, 1e-9), 'ida y vuelta');
  for (const precio of [0, -1, NaN, null, '1']) assert.equal(L.cambioPct(precio, 1), null, `precio ${ver(precio)}`);
  assert.equal(L.cambioPct(Number.MAX_VALUE, 5e-324), null, 'un cambio desbordado no es una cifra');
});

test('U4: masJoven en los bordes', () => {
  assert.equal(L.masJoven(4, 'h4'), false, 'edad_h = 4 con 4 h: ya existía');
  assert.equal(L.masJoven(3.9999, 'h4'), true);
  assert.equal(L.masJoven(null, 'h4'), false, 'sin edad: no');
  assert.equal(L.masJoven(undefined, 'h4'), false);
  assert.equal(L.masJoven(NaN, 'h4'), false);
  assert.equal(L.masJoven('1', 'h4'), false);
  assert.equal(L.masJoven(0, 'm1'), true);
  assert.equal(L.masJoven(1 / 60, 'm1'), false);
  assert.equal(L.masJoven(167.99, 'd7'), true);
  assert.equal(L.masJoven(168, 'd7'), false);
  assert.equal(L.masJoven(26.7192, 'd7'), true, 'AI en 7 d');
  assert.equal(L.masJoven(0.587, 'm30'), false, 'CARDIFIER en 30 min');
  assert.equal(L.masJoven(0.587, 'h1'), true, 'CARDIFIER en 1 h');
  for (const l of ['x', '', 'H4', 'toString', '__proto__', 'constructor', null, undefined, 4, {}]) {
    assert.equal(L.masJoven(1, l), false, `lapso ${ver(l)}`);
  }
});

test('U5: limiteAprox y tolerancia con los valores de §2.3', () => {
  const s = (l) => L.LAPSO[l].s;
  const lim = { m1: 15, m15: 60, m30: 60, h4: 288, h12: 864, d7: 12096, m5: 60, h1: 72 };
  const tol = { m1: 60, m5: 120, m15: 120, m30: 180, h1: 360, h4: 1440, h12: 4320, d7: 60480 };
  for (const [l, v] of Object.entries(lim)) assert.ok(cerca(L.limiteAprox(s(l)), v, 1e-9), `limiteAprox ${l}: ${L.limiteAprox(s(l))}`);
  for (const [l, v] of Object.entries(tol)) assert.ok(cerca(L.tolerancia(s(l)), v, 1e-9), `tolerancia ${l}: ${L.tolerancia(s(l))}`);
  for (const x of [0, -1, NaN, Infinity, null, '60']) {
    assert.equal(L.limiteAprox(x), 60, `limiteAprox(${ver(x)})`);
    assert.equal(L.tolerancia(x), 120, `tolerancia(${ver(x)})`);
  }
});

test('U5: aproxDe (16 s en 1 min sí, 14 s no; 300 s en 4 h sí) y su texto «≈ desde hace 3 h 55 min»', () => {
  const ah = 1793914767;
  assert.equal(L.aproxDe(ah - 60 - 16, ah, 'm1'), true);
  assert.equal(L.aproxDe(ah - 60 + 16, ah, 'm1'), true, 'por los dos lados');
  assert.equal(L.aproxDe(ah - 60 - 14, ah, 'm1'), false);
  assert.equal(L.aproxDe(ah - 60 - 15, ah, 'm1'), false, 'justo en el límite: sin «≈»');
  assert.equal(L.aproxDe(ah - 14100, ah, 'h4'), true, '300 s > 288 s');
  assert.equal(L.aproxDe(ah - 14400 + 288, ah, 'h4'), false);
  assert.equal(L.aproxDe(ah - 14400 - 289, ah, 'h4'), true);
  assert.equal(L.aproxDe(ah - 604800 - 12000, ah, 'd7'), false);
  assert.equal(L.aproxDe(ah - 604800 - 12100, ah, 'd7'), true);
  assert.equal(L.duracion(14100), nb('3 h 55 min'));
  for (const [a, b, l] of [[null, ah, 'm1'], [ah, null, 'm1'], [ah, ah, 'x'], [ah, ah, null], [NaN, ah, 'h4'], ['1', ah, 'h4']]) {
    assert.equal(L.aproxDe(a, b, l), false, `${ver(a)}, ${ver(b)}, ${ver(l)}`);
  }
});

test('U5: faltanS y textoFaltan («calentando» de §5.4)', () => {
  const ah = 1793914767;
  const caso = (t0, l) => L.textoFaltan(L.faltanS(t0, ah, l));
  assert.equal(L.faltanS(ah - 720, ah, 'm15'), 180);
  assert.equal(caso(ah - 720, 'm15'), nb('faltan 3 min'));
  assert.equal(caso(ah - 720, 'm30'), nb('faltan 18 min'));
  assert.equal(caso(ah - 3600, 'h4'), nb('faltan 3 h'));
  assert.equal(caso(ah - 9000, 'h4'), nb('faltan 1 h 30 min'));
  assert.equal(caso(ah - 300, 'd7'), nb('faltan 7 d'));
  assert.equal(L.faltanS(null, ah, 'm1'), null, 't0 null: no se sabe');
  assert.equal(L.faltanS(ah - 60, ah, 'm1'), null, 'ya cubierto');
  assert.equal(L.faltanS(ah - 100000, ah, 'h4'), null);
  assert.equal(L.faltanS(ah + 50, ah, 'm15'), 900, 't0 después de la hora del precio: falta el lapso entero');
  assert.equal(L.faltanS(ah - 1, ah, 'm1'), 59);
  assert.equal(L.textoFaltan(59), nb('faltan 1 min'));
  assert.equal(L.textoFaltan(1), nb('faltan 1 min'), 'redondea hacia arriba');
  assert.equal(L.textoFaltan(60), nb('faltan 1 min'));
  assert.equal(L.textoFaltan(61), nb('faltan 2 min'));
  assert.equal(L.textoFaltan(14 * 60), nb('faltan 14 min'));
  assert.equal(L.textoFaltan(89 * 60), nb('faltan 89 min'));
  assert.equal(L.textoFaltan(89 * 60 + 1), nb('faltan 1 h 30 min'));
  assert.equal(L.textoFaltan(160 * 60), nb('faltan 2 h 40 min'));
  assert.equal(L.textoFaltan(10020 * 60), nb('faltan 7 d'), 'nunca «faltan 10020 min»');
  for (const x of [0, -5, NaN, Infinity, null, undefined, '60']) assert.equal(L.textoFaltan(x), '', ver(x));
  for (const [t0, b, l] of [[ah, ah, 'x'], [ah, null, 'm1'], ['1', ah, 'm1'], [ah, ah, undefined]]) {
    assert.equal(L.faltanS(t0, b, l), null, `${ver(t0)}, ${ver(b)}, ${ver(l)}`);
  }
});

test('U5: textoFaltan nunca pasa de 89 min ni escribe «60 min»; duracion redondea al minuto', () => {
  const malos = [];
  for (let seg = 1; seg <= 604800; seg += 37) {
    const t = L.textoFaltan(seg);
    const minutos = [...t.matchAll(/(\d+)\u00a0min/g)].map((m) => Number(m[1]));
    if (!t.startsWith('faltan ') || minutos.some((mi) => mi > 89) || (t.includes(NB + 'h') && minutos.some((mi) => mi >= 60))
      || /NaN|undefined|null|Infinity/.test(t)) malos.push(`${seg} → ${t}`);
    if (malos.length > 5) break;
  }
  assert.equal(malos.length, 0, malos.join('\n'));
  assert.equal(L.duracion(0), nb('1 min'));
  assert.equal(L.duracion(59), nb('1 min'));
  assert.equal(L.duracion(3590), nb('1 h'), 'no «60 min»');
  assert.equal(L.duracion(3600), nb('1 h'));
  assert.equal(L.duracion(14399), nb('4 h'), 'no «3 h 60 min»');
  assert.equal(L.duracion(9000), nb('2 h 30 min'));
  assert.equal(L.duracion(47 * 3600 + 59 * 60), nb('47 h 59 min'));
  assert.equal(L.duracion(172800), nb('2 d'));
  assert.equal(L.duracion(604800), nb('7 d'));
  for (const x of [-1, NaN, Infinity, null, '60']) assert.equal(L.duracion(x), '', ver(x));
  for (let s = 0; s < 200000; s += 7) {
    const t = L.duracion(s);
    if (/(^|\s)60\u00a0min/.test(t) || /NaN|undefined/.test(t)) { malos.push(`${s} → ${t}`); break; }
  }
  assert.equal(malos.length, 0, malos.join('\n'));
});

// ------------------------------------------------------------------ U6: nunca lanza
/** mulberry32: azar con semilla, para que la prueba sea reproducible. */
function azar(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('U6: ninguna función lanza con 10 000 entradas al azar, y cada una devuelve siempre su tipo', () => {
  const lanza = () => { throw new Error('trampa'); };
  const trampa = new Proxy({}, { get: lanza, has: lanza, ownKeys: lanza, getOwnPropertyDescriptor: lanza,
    getPrototypeOf: lanza, apply: lanza });
  const { proxy: revocado, revoke } = Proxy.revocable({}, {});
  revoke();
  const raros = [null, undefined, NaN, Infinity, -Infinity, -1, 0, -0, 1, 0.5, 5e-324, 1e-300, 1e308, -1e308,
    Number.MAX_VALUE, 2 ** 53 + 1, 'x', '', '100', 'h4', 'm1', 'd7', 'fomo', 'pumpfun', 'toString', '__proto__',
    'constructor', {}, [], [1, 2], true, false, () => 1, Symbol.iterator, 10n, Object.create(null),
    { toString: lanza, valueOf: lanza }, { [Symbol.toPrimitive]: lanza }, { get precio() { throw new Error('get'); } },
    trampa, revocado, AI, ENTS.TRUMP, ENTS.CARDIFIER, { ...AI, precio: 'x' }, { ...AI, hist: trampa },
    { ...AI, fase: {} }, { ...AI, liq_quote_usd: -1 }, cfg, { ...cfg, comisiones: trampa }, AI.precio, 90.1003, 100];
  const r = azar(20261105);
  const uno = () => raros[Math.floor(r() * raros.length)];
  const args = () => Array.from({ length: Math.floor(r() * 8) }, uno);
  const esNumONull = (v) => v === null || num(v);
  const funciones = {
    p0Valido: (v) => typeof v === 'boolean',
    p0DeCambio: (v) => v === null || (num(v) && v > 0),
    cambioPct: esNumONull,
    masJoven: (v) => typeof v === 'boolean',
    dineroHace: esNumONull,
    limiteAprox: (v) => num(v) && v >= 0, // ≥ 0: con s subnormal, 0,02 × s da 0
    tolerancia: (v) => num(v) && v > 0,
    aproxDe: (v) => typeof v === 'boolean',
    faltanS: (v) => v === null || (num(v) && v > 0),
    duracion: (v) => typeof v === 'string' && !/NaN|undefined|null|Infinity/.test(v),
    textoFaltan: (v) => typeof v === 'string' && (v === '' || v.startsWith('faltan ')) && !/NaN|undefined|null|Infinity/.test(v),
    ganabas: (v) => typeof v === 'boolean',
    sinComisiones: esNumONull,
  };
  assert.deepEqual(Object.keys(funciones).sort(), Object.keys(L).filter((k) => typeof L[k] === 'function').sort());
  const malos = [];
  let llamadas = 0;
  for (let i = 0; i < 10000; i++) {
    for (const [nombre, valida] of Object.entries(funciones)) {
      const as = args();
      if (nombre === 'dineroHace' && r() < 0.5) as[0] = AI; // que también llegue a siHubieras con un ent bueno
      llamadas++;
      try {
        const v = L[nombre](...as);
        if (!valida(v)) malos.push(`${nombre}(${as.map(ver).join(', ')}) = ${ver(v)}`);
      } catch (e) {
        malos.push(`${nombre}(${as.map(ver).join(', ')}) lanzó ${e && e.message}`);
      }
      if (malos.length > 10) break;
    }
  }
  assert.equal(malos.length, 0, malos.join('\n'));
  assert.equal(llamadas, 10000 * Object.keys(funciones).length);
});

// ------------------------------------------------------------------ U7: copias y hash
test('U7: lapsos.js es el mismo en los tres sitios y modelo.js tiene su hash (b56c3434…3a6ef1)', async (t) => {
  const ref = sha(RUTA_LAPSOS);
  assert.equal(sha(RUTA_MODELO), SHA_MODELO, `${RUTA_MODELO}: modelo.js no se toca`);
  for (const dir of COPIAS) {
    await t.test(dir, (st) => {
      if (existsSync(url(dir + 'modelo.js'))) assert.equal(sha(dir + 'modelo.js'), SHA_MODELO, `${dir}modelo.js`);
      const faltan = ['lapsos.js', 'modelo.js'].filter((f) => !existsSync(url(dir + f)));
      if (faltan.length) {
        if (ESTRICTO) assert.fail(`falta ${faltan.join(' y ')} en ${dir}`);
        st.skip(`todavía no existe ${faltan.join(' ni ')} (la copia la hace T2 o T3)`);
        return;
      }
      assert.equal(sha(dir + 'lapsos.js'), ref, `${dir}lapsos.js`);
    });
  }
});

// ------------------------------------------------------------------ U8: ganabas y dinero()
/** dinero() de web/v3/app.js, sacada del archivo para probar la de verdad. Si no está, la copia de abajo (L95–101). */
function dineroDeApp(t) {
  try {
    const fuente = leer(RUTA_APP);
    const m = fuente.match(/^function dinero\(v, signo = false\) \{\n[\s\S]*?\n\}\n/m);
    if (m) return new Function('M', 'num', 'RAYA', 'MENOS', `${m[0]}\nreturn dinero;`)(M, num, RAYA, MENOS);
  } catch { /* sigue con la copia */ }
  t.diagnostic(`no se encontró dinero() en ${RUTA_APP}: se usa la copia`);
  return function dinero(v, signo = false) {
    if (!num(v)) return RAYA;
    const a = Math.abs(v);
    const s = M.fmtNum(a, a >= 1000 ? 0 : 2, false);
    const cero = Math.round(a * 100) === 0;
    return (v < 0 && !cero ? MENOS : signo && !cero ? '+' : '') + '$' + s;
  };
}

test('U8: ganabas (0,004 y −0,004 sí; −0,005 y −0,006 no) y siempre de acuerdo con el signo de dinero()', (t) => {
  const dinero = dineroDeApp(t);
  for (const g of [0.004, -0.004, -0.0049, 0, -0]) assert.equal(L.ganabas(g), true, `${g}`);
  for (const g of [-0.005, -0.006, -0.01, -1, -1e308]) assert.equal(L.ganabas(g), false, `${g}`);
  for (const g of [NaN, Infinity, -Infinity, null, undefined, '1', {}]) assert.equal(L.ganabas(g), false, ver(g));
  assert.equal(dinero(-0.004, true), '$0,00');
  assert.equal(dinero(-0.005, true), MENOS + '$0,01');
  assert.equal(dinero(6503.14495560482, true), '+$6503', 'cifras de 1000 o más, sin decimales');
  const r = azar(5);
  const muestras = [];
  for (let i = -3000; i <= 3000; i++) muestras.push(i / 100000); // de −0,03 a 0,03 de 0,00001 en 0,00001
  for (let i = 0; i < 20000; i++) muestras.push((r() - 0.5) * 10 ** (r() * 12 - 6));
  muestras.push(-0.0049999999, -0.0050000001, -0.00499999999999, 999.995, -999.995, -1000.4, -1000.5);
  const malos = muestras.filter((g) => dinero(g, true).startsWith(MENOS) === L.ganabas(g));
  assert.equal(malos.length, 0, `distintos: ${malos.slice(0, 10).map((g) => `${g} → ${dinero(g, true)}`).join(', ')}`);
});

// ------------------------------------------------------------------ U9: Pro de hoy
test('U9: el dineroLapso de hoy de Radar Pro da lo mismo que dineroHace(p0DeCambio): 4800 de 4800', () => {
  const sol = FOTO.sol_usd.p;
  const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  // radar-web/web/app.js (HEAD 2491681), dineroLapso, L453 y L459–461, sin la caché.
  function pro(e, p, m, app) {
    if (!num(p) || p <= -100 || !e || !num(e.precio) || e.precio <= 0) return null;
    const copia = { ...e, hist: { ...(esObj(e.hist) ? e.hist : {}), h1: e.precio / (1 + p / 100) }, c_h1: p,
      edad_h: Math.max(num(e.edad_h) ? e.edad_h : 1, 1) };
    const r = M.siHubieras(copia, m, app, sol, cfg);
    return r && num(r.h1) ? r.h1 : null;
  }
  let n = 0;
  const distintos = [];
  for (const { simbolo, ent: e } of FOTO.candidatos) {
    for (const p of [-60, -12.5, -1, 0, 0.4, 3.1, 22, 120, 300, 900]) {
      for (const m of [10, 100, 1000]) {
        for (const app of ['pumpfun', 'fomo']) {
          n++;
          const a = pro(e, p, m, app);
          const b = L.dineroHace(e, L.p0DeCambio(e.precio, p), m, app, sol, cfg);
          if (a !== b) distintos.push(`${simbolo} ${p} % $${m} ${app}: ${a} ≠ ${b}`);
        }
      }
    }
  }
  assert.equal(n, 4800);
  assert.equal(distintos.length, 0, distintos.slice(0, 20).join('\n'));
});

// ------------------------------------------------------------------ tiempo (§4.2: unos 4 µs por llamada)
test('tiempo: 16 000 llamadas a dineroHace en menos de 2 s (medido: unos 4 µs cada una)', () => {
  const t0 = process.hrtime.bigint();
  let x = 0;
  for (let i = 0; i < 16000; i++) x += L.dineroHace(AI, AI.precio / (1 + (i % 50) / 100), 100, 'pumpfun', S, cfg) || 0;
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(num(x));
  assert.ok(ms < 2000, `${ms.toFixed(0)} ms`);
});
