// Gráfico de la ficha estilo terminal y «Mi posición» (web/app.js), sin navegador.
// - Cifras del eje compactas en español («$64,1 M», «$720 K») y la cifra grande con unas 3 cifras.
// - Velas: las de 15 min se juntan de hora en hora (7 d) y los precios en vivo mueven la última o abren otra.
// - La pastilla del rango usa la cifra del lapso (la misma que la cabecera); si no la hay, lo que cubre el gráfico.
// - Mi posición: lo que escribe el dueño («37.700», «1,2 M», «0,0006236»), metido · sacado · tienes · ganancia y
//   cuánto tiene que subir para quedar en cero. Se guarda en localStorage dentro de try/catch (por contrato).
// Las funciones se toman del propio app.js por su nombre (como interfaz.test.mjs) y se ejecutan con modelo.js de verdad.
// Uso: node --test pruebas/ui/grafico.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as M from '../../web/modelo.js';

const APP = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../../web/estilos.css', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
const MANIFEST = JSON.parse(readFileSync(new URL('../../web/manifest.webmanifest', import.meta.url), 'utf8'));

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
const NOMBRES = ['NB', 'MENOS', 'RAYA', 'LAPSOS', 'LAPSO', 'num', 'esObj', 'pct', 'dinero', 'decimalesPrecio', 'precioFiable',
  'precio', 'compacto', 'cls', 'lapsoTxt', 'RANGOS', 'RANGO', 'RANGO_DE_LAPSO', 'rangoDe', 'rangoLargo', 'velasOhlc',
  'agruparVelas', 'velasConTicks', 'serieVelas', 'serieVivo', 'cambioRango', 'pasoBonito', 'cifraEje', 'cifraGrande',
  'SUPPLY_PUMP', 'supplyDe', 'leerCifra', 'precioEntrada', 'calcPosicion', 'dineroPos', 'ganTxt', 'textoCero'];

function cargar() {
  const faltan = NOMBRES.filter((n) => !DECL.has(n));
  assert.deepEqual(faltan, [], `app.js ya no declara: ${faltan.join(', ')}`);
  const codigo = `${NOMBRES.map((n) => DECL.get(n)).join('\n')}\n;({ ${NOMBRES.join(', ')} });`;
  const ctx = vm.createContext({ M, prefs: { lapso: 'h1' }, hace: () => 'hace 5 s', Number, Math });
  return vm.runInContext(codigo, ctx);
}
const f = cargar();
const NB = f.NB;
// Lo que sale del contexto aparte se pasa a objetos de aquí para compararlo.
const j = (v) => JSON.parse(JSON.stringify(v));

test('eje: compacto con los decimales que pide el paso, y la cifra grande con unas 3 cifras', () => {
  assert.equal(f.cifraEje(76e6, 2e6, 'cap'), `$76${NB}M`);
  assert.equal(f.cifraEje(64.5e6, 5e5, 'cap'), `$64,5${NB}M`);
  assert.equal(f.cifraEje(720e3, 1e4, 'cap'), `$720${NB}K`);
  assert.equal(f.cifraEje(1.1e6, 1e5, 'cap'), `$1,1${NB}M`);
  assert.equal(f.cifraEje(0.00062, 0.00002, 'precio'), '0,00062');
  assert.equal(f.cifraGrande(64.1e6, 'cap'), `$64,1${NB}M`);
  assert.equal(f.cifraGrande(1.419e6, 'cap'), `$1,42${NB}M`);
  assert.equal(f.cifraGrande(0.0006236, 'precio'), '$0,0006236');
  assert.equal(f.pasoBonito(0.37), 0.5);
  assert.equal(f.pasoBonito(1.9e6), 2e6);
});

test('velas: de hora en hora para 7 d, y los precios en vivo mueven la última o abren otra', () => {
  const v = f.velasOhlc([[120, 1, 2, 0.5, 1.5, 9], [0, 1, 1.2, 0.9, 1, 3], [60, 1, null, null, 1.1, 0], ['x', 1, 1, 1, 1]]);
  assert.deepEqual(j(v), [[0, 1, 1.2, 0.9, 1], [60, 1, 1.1, 1, 1.1], [120, 1, 2, 0.5, 1.5]]);
  assert.deepEqual(j(f.agruparVelas([[3600, 1, 2, 1, 1.5], [4500, 1.5, 3, 0.5, 2]], 3600)), [[3600, 1, 3, 0.5, 2]]);
  const t = f.velasConTicks([[0, 1, 1, 1, 1]], 60, [[30, 1.4], [70, 0.8]]);
  assert.deepEqual(j(t), [[0, 1, 1.4, 1, 1.4], [60, 1.4, 1.4, 0.8, 0.8]]);
  const s = f.serieVelas('h1', { t: 1, puntos: [[1000, 1, 1, 1, 1, 0], [1060, 1, 1, 1, 2, 0]] }, [], 'GeckoTerminal', 1100);
  assert.equal(s.paso, 60);
  assert.equal(s.origen, 'velas de 1 min · GeckoTerminal · hace 5 s');
  assert.equal(f.serieVivo([[1, 1]], 10), null);
  assert.equal(f.rangoDe(null), 'h1');
  assert.equal(f.rangoDe({ rango: 'vivo' }), 'vivo');
  assert.ok(f.rangoLargo('d7') && !f.rangoLargo('h1'));
});

test('pastilla: la cifra del lapso; más joven, «desde que nació»; sin cifra, lo que cubre el gráfico', () => {
  const s = { pts: [[3000, 1], [3600, 1.5]], desde: 0, hasta: 3600, paso: 0 };
  assert.deepEqual(j(f.cambioRango('h1', s, () => ({ p: 12.4, joven: false }))), { ch: 12.4, en: `en 1${NB}h` });
  assert.deepEqual(j(f.cambioRango('h1', s, () => ({ p: 65, joven: true }))), { ch: 65, en: 'desde que nació' });
  assert.deepEqual(j(f.cambioRango('h1', s, () => ({ p: null, joven: false }))), { ch: 50, en: `en 10${NB}min` });
  assert.deepEqual(j(f.cambioRango('vivo', s, () => ({ p: 1, joven: false }))), { ch: 50, en: `en 10${NB}min` });
});

test('capitalización: precio × monedas; las de Pump.fun, 1000 millones exactos', () => {
  const c = { _pump: true, _ent: { mcap: 17580, precio: 0.00001745 } };
  assert.equal(f.supplyDe(c), 1e9);
  const d = { _ent: { mcap: 2e6, precio: 0.5 } };
  assert.equal(f.supplyDe(d), 4e6);
  assert.equal(f.supplyDe({ _ent: { precio: 1 } }), null);
});

test('Mi posición: lo que se escribe, a la española', () => {
  assert.equal(f.leerCifra('37.700'), 37700);
  assert.equal(f.leerCifra('37,7'), 37.7);
  assert.equal(f.leerCifra('1,2 M'), 1.2e6);
  assert.equal(f.leerCifra('720k'), 720000);
  assert.equal(f.leerCifra('$1 200'), 1200);
  assert.equal(f.leerCifra('0,0006236'), 0.0006236);
  assert.equal(f.leerCifra('1.234.567'), 1234567);
  assert.equal(f.leerCifra('1.234,5'), 1234.5);
  assert.equal(f.leerCifra(''), null);
  assert.ok(Number.isNaN(f.leerCifra('abc')));
  assert.ok(Number.isNaN(f.leerCifra('-5')));
});

test('Mi posición: metido, sacado, tienes, ganancia y para quedar en cero (como en la captura)', () => {
  // Metí $37,7 K a capitalización $3,7 M y ahora vale $64,1 M (precio = cap ÷ 1000 millones).
  const p = { metido: 37700, ent: { modo: 'cap', v: 3.7e6 }, sacado: 0, sal: null };
  const q = f.calcPosicion(p, 64.1e6 / 1e9, 1e9);
  assert.equal(Math.round(q.tienes), Math.round(37700 * 64.1 / 3.7));
  assert.equal(f.dineroPos(p.metido), `$37,7${NB}K`);
  assert.equal(f.dineroPos(q.tienes), `$653${NB}K`);
  assert.equal(f.ganTxt(q), `+$615${NB}K (+1632${NB}%)`);
  q.metidoTotal = p.metido;
  assert.match(f.textoCero(q), /^Para quedar en cero podría bajar hasta −94,2/);
  // Perdiendo: metí $100 a precio 6,64 veces el de ahora.
  const r = f.calcPosicion({ metido: 100, ent: { modo: 'precio', v: 6.64 }, sacado: 0 }, 1, null);
  assert.equal(f.ganTxt(r), `${f.MENOS}$84,94 (${f.MENOS}84,9${NB}%)`);
  r.metidoTotal = 100;
  assert.equal(f.textoCero(r), `Para quedar en cero: ×6,6 desde ahora (+564${NB}%).`);
  // Sacó la mitad de las monedas a precio 2: le quedan 50.
  const s = f.calcPosicion({ metido: 100, ent: { modo: 'precio', v: 1 }, sacado: 100, sal: { modo: 'precio', v: 2 } }, 3, null);
  assert.equal(s.quedan, 50);
  assert.equal(s.gan, 150);
  // Sin «Salí a» no se sabe cuántas quedan; en capitalización sin monedas en circulación, tampoco.
  assert.equal(f.calcPosicion({ metido: 100, ent: { modo: 'precio', v: 1 }, sacado: 10, sal: null }, 3, null), null);
  assert.equal(f.calcPosicion({ metido: 100, ent: { modo: 'cap', v: 1e6 }, sacado: 0 }, 3, null), null);
  assert.equal(f.dineroPos(0), '$0');
  assert.equal(f.dineroPos(250), '$250');
});

test('la posición se guarda solo en el dispositivo, dentro de try/catch, y nunca se manda', () => {
  assert.match(DECL.get('guardarPosicion'), /escribirLocal\(POS_CLAVE/);
  assert.match(DECL.get('escribirLocal'), /try \{ localStorage\.setItem/);
  assert.match(APP, /const POS_CLAVE = 'radar2\.posiciones';/);
  assert.ok(!/fetch\(/.test(DECL.get('guardarPosicion') + DECL.get('bloquePosicion')));
  // El aviso legal sigue bajo el veredicto de la ficha.
  assert.match(DECL.get('bloqueVeredicto'), /AVISO_LEGAL/);
});

test('el gráfico se puede tocar sin bloquear el desplazamiento y sus botones miden 44 px en táctil', () => {
  assert.match(CSS, /\.tg-lienzo \{[^}]*touch-action: pan-y;/);
  const tactil = CSS.slice(CSS.lastIndexOf('@media (pointer: coarse) {'));
  assert.match(tactil, /\.tg-rangos button, \.tg-tipo button, \.tg-modo button \{ min-height: 44px; min-width: 44px; \}/);
  assert.match(DECL.get('dibujarLienzo'), /devicePixelRatio/);
});

test('PWA en Android e iOS: manifest válido, iconos que existen e iPhone con su zona segura', () => {
  for (const k of ['id', 'start_url', 'scope', 'name', 'short_name']) assert.ok(MANIFEST[k], k);
  assert.equal(MANIFEST.display, 'standalone');
  const tam = MANIFEST.icons.map((i) => `${i.sizes} ${i.purpose}`);
  for (const t of ['192x192 any', '512x512 any', '512x512 maskable']) assert.ok(tam.includes(t), t);
  for (const i of MANIFEST.icons) readFileSync(new URL(`../../web${i.src}`, import.meta.url));
  assert.match(HTML, /viewport-fit=cover/);
  assert.match(HTML, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(HTML, /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">/);
  assert.match(HTML, /<link rel="apple-touch-icon" href="\/iconos\/apple-touch-icon\.png">/);
  assert.match(HTML, /<meta name="theme-color" content="#000000">/);
  readFileSync(new URL('../../web/iconos/apple-touch-icon.png', import.meta.url));
  assert.match(APP, /Añadir a pantalla de inicio/);
  assert.match(CSS, /\.hoja \{ padding-left: max\(16px, env\(safe-area-inset-left\)\);/);
});
