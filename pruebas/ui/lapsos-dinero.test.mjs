// «Si hubieras metido» con los 10 lapsos en Radar Pro (spec-lapsos-dinero.md §1.5, §2.4, §4.3 y §8.4), sin navegador.
// Toma las funciones de web/app.js por su nombre (como interfaz.test.mjs) y las ejecuta con modelo.js y lapsos.js de
// verdad, con las monedas de la foto de lapsos (pruebas/datos/lapsos/estado-lapsos.json) y los precios de entonces
// inventados de §5. Lo que necesita un navegador (anchos, 44 px, texto al 200 %) se mira con Edge sin interfaz a mano.
// - I1: 10 lapsos en el orden de §1.1, el elegido con aria-current; la rejilla de 5 × 2, la lista del teléfono y el
//   texto grande en estilos.css.
// - I2 e I12: cada cifra es dineroLapso (las de §5.1 y §5.2 al centavo) con $10, $100 y $1000; la frase «tendrías»
//   solo del lapso elegido, monto + ganancia, y nada si ese lapso no tiene cifra.
// - I6 e I10: los motivos de §2.4 («no existía», «precio sin actualizar», «calentando: faltan 3 min», «cargando…» y
//   nunca «abre la ficha» en la ficha) y ningún texto técnico.
// - I7: una moneda que no se opera en Pump.fun, con Pump.fun elegida: «en FOMO» y las cifras de FOMO.
// - I9: la ficha de una grande tiene la columna «Con $100», sin comisiones.
// - I11: el orden L16 de «Lo que más se mueve».
// Uso: node --test pruebas/ui/lapsos-dinero.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as M from '../../web/modelo.js';
import * as LP from '../../web/lapsos.js';

const APP = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../../web/estilos.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const FOTO = JSON.parse(readFileSync(new URL('../datos/lapsos/estado-lapsos.json', import.meta.url), 'utf8'));

function declaraciones(codigo) {
  const out = new Map();
  const lineas = codigo.split('\n');
  const inicio = /^(?:async\s+)?function\s+(\w+)\s*\(|^const\s+(\w+)\s*=/;
  for (let i = 0; i < lineas.length; i++) {
    const m = inicio.exec(lineas[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lineas.length && (lineas[j] === '' ? false : /^[\s}\])]/.test(lineas[j]))) j++;
    out.set(m[1] || m[2], lineas.slice(i, j).join('\n'));
  }
  return out;
}
const DECL = declaraciones(APP);
const NOMBRES = ['NB', 'MENOS', 'RAYA', 'PLAT', 'LAPSOS', 'LAPSO', 'VER', 'esc', 'num', 'esObj', 'cap', 'pct', 'dinero',
  'montoTxt', 'cls', 'segundos', 'duracion', 'edadH', 'clave', 'wDe', 'cfgVista', 'precioViejo', 'cambio', 'aprox', 'calcular',
  'enFomo', 'appCifras', 'cifras', 'salMostrada', 'masJoven', 'cambioL', 'CALENTANDO_MAX_MIN', 'FICHA_CARGANDO_MS',
  'fichaCargando', 'motivo', 'dineroLapso', 'comprobando', 'SIN_COT', 'liqFuera', 'APROX', 'sinDinero', 'cifraVoz',
  'res10', 'fraseTendrias', 'ordenarMovers', 'mitadCon', 'motivoMayoritario'];

const T = Math.ceil(FOTO.sol_usd.t);   // «ahora»: unos segundos después de los precios de la foto
const SOL = FOTO.sol_usd.p;            // 90,1003 (§5)

function cargar() {
  const faltan = NOMBRES.filter((n) => !DECL.has(n));
  assert.deepEqual(faltan, [], `app.js ya no declara: ${faltan.join(', ')}`);
  const S = { sol: [SOL, T], cfg: null, monedas: [], ficha: null };
  const prefs = { monto: 100, app: 'pumpfun', lapso: 'h1' };
  const ctx = vm.createContext({ M, LP, S, prefs, ahoraServidor: () => T, structuredClone, Date });
  return { ...vm.runInContext(`${NOMBRES.map((n) => DECL.get(n)).join('\n')}\n;({ ${NOMBRES.join(', ')} });`, ctx), S, prefs };
}

// Precios de entonces inventados de §5 (1, 15 y 30 min, 4 h, 12 h y 7 d): pasan a `w` como cambio en %, como en Pro.
const ENTONCES = {
  AI: { m1: 0.0002326, m15: 0.0001914, m30: 0.0002538, h4: 0.0001062, h12: 0.00005838, d7: null },
  TRUMP: { m1: 1.201, m15: 1.198, m30: 1.195, h4: 1.219, h12: 1.173, d7: 1.31 },
};
function moneda(f, simbolo, { tPrecio = 5 } = {}) {
  const { ent } = FOTO.candidatos.find((c) => c.simbolo === simbolo);
  const e = structuredClone(ent);
  e.t_precio = T - tPrecio;
  const w = {};
  for (const [l, p0] of Object.entries(ENTONCES[simbolo] || {})) {
    w[l] = p0 === null ? { p: null, motivo: 'no_existia', aprox: [] } : { p: LP.cambioPct(e.precio, p0), f: 'buf', a: 'token', aprox: [] };
  }
  const c = { contrato: e.contrato, simbolo, edad_horas: e.edad_h, _ent: e, w };
  f.calcular(c, T, true);
  return c;
}
const texto = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
const lis = (html) => [...html.matchAll(/<li([^>]*)>([\s\S]*?)<\/li>/g)].map((m) => ({ attrs: m[1], txt: texto(m[2]) }));

test('I1: 10 lapsos en orden, de corto a largo, y el elegido con aria-current', () => {
  const f = cargar();
  const c = moneda(f, 'AI');
  for (const l of LP.LAPSOS.map((x) => x.id)) {
    f.prefs.lapso = l;
    const li = lis(f.res10(c));
    assert.equal(li.length, 10);
    assert.deepEqual(li.map((x) => x.txt.match(/^Hace (.+?)[−+—$]/)?.[1] ?? x.txt.slice(5, 12)), LP.LAPSOS.map((x) => x.corto));
    assert.deepEqual(li.map((x, i) => [i, x.attrs.includes('aria-current="true"')]).filter((x) => x[1]).map((x) => x[0]), [LP.LAPSOS.findIndex((x) => x.id === l)]);
  }
  assert.doesNotMatch(APP, /function res4\(|class="res4/, 'res4 y res5 ya no existen');
});

test('I1: rejilla de 5 × 2, 2 columnas con el texto grande y lista de 10 filas en el teléfono (§1.5)', () => {
  assert.match(CSS, /\.res10-caja \{ container: res \/ inline-size; \}/);
  assert.match(CSS, /\.res10 \{[^}]*grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(CSS, /@container res \(max-width: 31\.99rem\) \{ \.res10 \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \} \}/);
  const i = CSS.indexOf('.res10 { grid-template-columns: max-content max-content minmax(0, 1fr); }');
  assert.ok(i > CSS.indexOf('@container res (max-width: 31.99rem)'), 'la lista del teléfono va después y gana');
  assert.match(CSS, /\.res10 > li \{ grid-column: 1 \/ -1; display: grid; grid-template-columns: subgrid;/);
  assert.match(CSS, /@container res \(max-width: 16\.99rem\)/);
  assert.match(CSS, /\.res10 strong \{[^}]*white-space: nowrap;/);
  assert.doesNotMatch(CSS, /\.res10[^{]*\{[^}]*text-overflow: ellipsis/, 'nunca «…»');
  // Fila de lapsos del teléfono: botones de 48 × 44 con el chip de 32 px en su span, sin ::before (§1.2).
  assert.match(CSS, /\.fila-lapsos \.seg\.lapsos button \{ flex: none; min-width: 48px; min-height: 44px;/);
  assert.match(CSS, /\.fila-lapsos \.seg\.lapsos button > span \{[^}]*height: 32px;/);
  assert.doesNotMatch(CSS, /\.fila-lapsos \.seg\.lapsos button::before/);
  assert.match(APP, /data-lapso="\$\{l\.id\}" aria-label="\$\{l\.corto\.replace\(NB, ' '\)\}"><span>\$\{l\.chip\}<\/span><\/button>/);
  // Tarjeta: palabras en Inter y cifras en mono (§1.3).
  assert.match(CSS, /\.mv-pl em \{ display: block; font-style: normal; font-size: \.6875rem; color: var\(--tx3\); overflow-wrap: break-word; \}/);
});

test('I2: las cifras de §5.1 (AI, Pump.fun, $100) y los montos de 1 h, recalculados con el monto', () => {
  const f = cargar();
  const c = moneda(f, 'AI');
  const esperado = { m1: -3.00, m15: 17.74, m30: -11.06, h1: 52.22, h4: 111.04, h12: 280.21 };
  for (const [l, g] of Object.entries(esperado)) assert.ok(Math.abs(f.dineroLapso(c, l) - g) < 0.006, `${l}: ${f.dineroLapso(c, l)}`);
  const li = lis(f.res10(c));
  assert.match(li[5].txt, /^Hace 4 h\+\$111,04ganabas · \+120 %$/);
  assert.match(li[9].txt, /no existía hace 7 d/);
  assert.match(li[0].attrs, /aria-label="Hace 1 min: perdías 3,00 dólares \(\+0,4 %\); tendrías 97,00"/);
  for (const [m, g] of [[10, 4.93], [1000, 375.79]]) {
    f.prefs.monto = m;
    f.calcular(c, T, true);
    assert.ok(Math.abs(f.dineroLapso(c, 'h1') - g) < 0.006, `$${m}: ${f.dineroLapso(c, 'h1')}`);
    // los lapsos nuevos también siguen al monto (la caché lleva el monto en la clave)
    assert.ok(Math.abs(f.dineroLapso(c, 'h4') - LP.dineroHace(c._ent, ENTONCES.AI.h4, m, 'pumpfun', SOL, null)) < 1e-6);
  }
});

test('I12: «tendrías» solo del lapso elegido, monto + ganancia, y nada sin cifra', () => {
  const f = cargar();
  const c = moneda(f, 'AI');
  f.prefs.lapso = 'h1';
  assert.equal(texto(f.fraseTendrias(c)), 'Con $100 hace 1 h, hoy tendrías $152,22.');
  f.prefs.lapso = 'h4';
  assert.equal(texto(f.fraseTendrias(c)), 'Con $100 hace 4 h, hoy tendrías $211,04.');
  f.prefs.lapso = 'd7';
  assert.equal(f.fraseTendrias(c), '');
});

test('I7: con Pump.fun elegida, una moneda que no se opera ahí va con FOMO (§5.2)', () => {
  const f = cargar();
  const c = moneda(f, 'TRUMP');
  assert.equal(f.enFomo(c), true);
  const esperado = { m1: -4.19, m15: -3.95, m30: -3.71, h4: -5.62, h12: -1.89, d7: -12.22 };
  for (const [l, g] of Object.entries(esperado)) assert.ok(Math.abs(f.dineroLapso(c, l) - g) < 0.006, `${l}: ${f.dineroLapso(c, l)}`);
  f.prefs.lapso = 'h4';
  assert.equal(texto(f.fraseTendrias(c)), 'Con $100 en FOMO hace 4 h, hoy tendrías $94,38.');
  assert.match(APP, /con todas las comisiones de \$\{PLAT\[appCifras\(c\)\]\}/);
});

test('I6 e I10: motivos de §2.4 en la ficha, sin «abre la ficha» ni textos técnicos', () => {
  const f = cargar();
  // 1 min con el precio de hace 40 s: «precio sin actualizar»; los demás lapsos siguen
  const viejo = moneda(f, 'AI', { tPrecio: 40 });
  assert.equal(f.cambio(viejo, 'm1'), null);
  assert.equal(f.dineroLapso(viejo, 'm1'), null);
  assert.equal(f.motivo(viejo, 'm1'), 'precio sin actualizar');
  assert.notEqual(f.dineroLapso(viejo, 'm15'), null);
  // calentando con textoFaltan y «abre la ficha» → «cargando…» y luego «sin datos» en la ficha
  const c = moneda(f, 'AI');
  c.w.m15 = { p: null, motivo: 'calentando', faltan: 3, aprox: [] };
  c.w.h12 = { p: null, motivo: 'ficha', aprox: [] };
  assert.equal(f.motivo(c, 'm15'), 'calentando: faltan 3 min');
  c.w.m30 = { p: null, motivo: 'calentando', faltan: 160, aprox: [] };
  assert.equal(f.motivo(c, 'm30'), 'calentando: faltan 2 h 40 min');
  assert.equal(f.motivo(c, 'h12'), 'abre la ficha');
  f.S.ficha = { k: c.contrato, datos: null, tAbre: Date.now() };
  assert.equal(f.motivo(c, 'h12', true), 'cargando…');
  f.S.ficha = { k: c.contrato, datos: {}, tAbre: Date.now() - 60000 };
  assert.equal(f.motivo(c, 'h12', true), 'sin datos');
  const html = f.res10(c);
  const t = texto(html);
  assert.doesNotMatch(t, /abre la ficha/);
  for (const malo of ['límite', 'error', '429', 'timeout', 'fetch', 'null', 'NaN', 'undefined']) assert.ok(!t.includes(malo), malo);
  assert.doesNotMatch(t, /faltan (?:9\d|\d{3,}) min/);
  // el «—» lleva el motivo en title y en aria-label
  assert.match(html, /title="Sin datos" aria-label="—: Sin datos">—<\/strong>/);
});

test('I11: orden L16: Sí, con cifra en el lapso, sin cifra y al final las que no existían', () => {
  const f = cargar();
  f.prefs.lapso = 'h4';
  const mk = (k, ver, p, edad, p24 = 1) => ({ contrato: k, _ver: ver, edad_horas: edad, _ent: { edad_h: edad, c_h24: p24 }, w: { h4: { p, aprox: [] } } });
  const l = [mk('joven', 'no', null, 2, 90), mk('sin', 'espera', null, 100, 50), mk('poco', 'no', 3, 100), mk('si', 'si', null, 100), mk('mucho', 'no', -40, 100)];
  assert.deepEqual(f.ordenarMovers(l).map((c) => c.contrato), ['si', 'mucho', 'poco', 'sin', 'joven']);
});

test('Encabezado de la tabla: el motivo que más se repite entre las que no tienen dato (§1.4)', () => {
  const f = cargar();
  const mk = (k, w) => ({ contrato: k, edad_horas: 100, _ent: { edad_h: 100 }, w: { h12: w } });
  f.S.monedas = [mk('a', { p: null, motivo: 'ficha', aprox: [] }), mk('b', { p: null, motivo: 'ficha', aprox: [] }),
    mk('c', { p: null, motivo: 'calentando', faltan: 30, aprox: [] }), mk('d', { p: 2, aprox: [] })];
  assert.equal(f.mitadCon((c) => Number.isFinite(f.cambio(c, 'h12'))), false);
  assert.equal(f.motivoMayoritario('h12'), 'abre la ficha');
  f.S.monedas = [mk('c', { p: null, motivo: 'calentando', faltan: 30, aprox: [] }), mk('e', { p: null, motivo: 'calentando', faltan: 3, aprox: [] })];
  assert.equal(f.motivoMayoritario('h12'), 'calentando');
  assert.doesNotMatch(APP, /<small> · abre la ficha<\/small>/);
});

test('I9: la ficha de una grande tiene «Con $100», sin comisiones (§1.6)', () => {
  assert.match(APP, /const g = LP\.sinComisiones\(m, p\);/);
  assert.match(APP, /<th scope="col">Precio<\/th><th scope="col">Con \$\{esc\(montoTxt\(\)\)\}<\/th><th scope="col">Volumen \(USDT\)<\/th>/);
  assert.match(APP, /Lapsos<span class="t3">Binance · «Con \$\{esc\(montoTxt\(\)\)\}», sin comisiones<\/span>/);
  assert.equal(LP.sinComisiones(100, 0.42), 0.42);
  assert.equal(LP.sinComisiones(250, 3.2), 8);
});

test('El dinero sale de lapsos.js y duracion() ya no dice «3 h 60 min»', () => {
  const f = cargar();
  assert.match(APP, /^import \* as LP from '\.\/lapsos\.js';$/m);
  assert.match(APP, /LP\.dineroHace\(e, LP\.p0DeCambio\(e\.precio, p\)/);
  assert.equal(f.duracion(3 * 3600 + 59 * 60 + 50), `4${f.NB}h`);
  assert.equal(f.duracion(14100), `3${f.NB}h 55${f.NB}min`);
  // velas de 15 min también cuando a 4 h, 12 h o 7 d les falta el precio (§2.2)
  assert.match(APP, /const faltanLargos = \(c\) => !!c && LP\.SOLO_FICHA\.some\(\(l\) => !masJoven\(c, l\) && !num\(wDe\(c, l\)\?\.p\)\);/);
  assert.match(APP, /velas15: LARGOS\.has\(prefs\.lapso\) \|\| rangoLargo\(rangoDe\(f\)\) \|\| faltanLargos\(c\)/);
});
