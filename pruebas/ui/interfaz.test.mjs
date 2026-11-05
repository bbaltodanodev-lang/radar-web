// Interfaz (web/app.js y web/estilos.css) sin navegador: lo que arregló la revisión de Radar Pro.
// - F1 · Texto al 200 %: los cortes de ancho van en em (en estilos.css y en los matchMedia de app.js, los mismos), así
//   que con la letra al doble la página se reordena como con el zoom; y los anchos fijos que cuentan, en rem.
// - F7 · Una moneda sin símbolo ni nombre se llama por su contrato corto («Xtog…JfHt») y su subtítulo es «23 d»,
//   nunca «?» ni «· 23 d».
// - El hueco grande del dinero solo lleva dólares o «—»: sin liquidez medible, «—» y en pequeño
//   «sin liquidez medible · +80,4 % en 1 h».
// - En Pro solo hay alertas del dispositivo (las de las ★): las del servidor del PC (la demo las trae) no entran.
// - Lo que la v3 del PC aprendió: «Comprobando» mientras se confirma un veredicto, «Aún sin datos del mercado» sin
//   fase y, con Pump.fun elegida, las cifras de una moneda que no se opera ahí van con FOMO («$100 en FOMO…»).
// Las funciones se toman del propio app.js (no de una copia): se sacan sus declaraciones por nombre y se ejecutan en
// un contexto aparte con modelo.js de verdad. Si una cambia de nombre, la prueba lo dice.
// Uso: node --test pruebas/ui/interfaz.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as M from '../../web/modelo.js';

const APP = readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../../web/estilos.css', import.meta.url), 'utf8');

/** Las declaraciones de primer nivel de app.js por nombre: desde «function x(» o «const x =» en la columna 0 hasta la
 *  siguiente línea en la columna 0 que no cierre la anterior («}», «]», «)»). */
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
// En el orden en que se evalúan (las que se usan al declarar van antes).
const NOMBRES = ['NB', 'MENOS', 'RAYA', 'LAPSOS', 'LAPSO', 'VER', 'esc', 'num', 'esObj', 'lista', 'cap', 'pct', 'cls',
  'edad', 'duracion', 'edadH', 'wDe', 'cambio', 'aprox', 'calcular', 'enFomo', 'salMostrada', 'sinTexto',
  'contratoCorto', 'nombreDe', 'nombrar', 'juntar', 'subtitulo', 'masJoven', 'cambioL', 'motivo', 'FALTAS', 'falta',
  'textoFalta', 'cifraRepetida', 'comprobando', 'verDe', 'lineaVer', 'chip', 'SIN_COT', 'APROX', 'sinDinero',
  'ALERTAS_LOCALES', 'mezclarAlertas'];

function cargar(ahora = 1_800_000_000) {
  const faltan = NOMBRES.filter((n) => !DECL.has(n));
  assert.deepEqual(faltan, [], `app.js ya no declara: ${faltan.join(', ')}`);
  const codigo = `${NOMBRES.map((n) => DECL.get(n)).join('\n')}\n;({ ${NOMBRES.join(', ')} });`;
  const S = { alertas: [], sol: [150, ahora], cfg: null };
  const ctx = vm.createContext({ M, S, prefs: { monto: 100, app: 'pumpfun', lapso: 'h1' }, ahoraServidor: () => ahora, structuredClone });
  return { ...vm.runInContext(codigo, ctx), S };
}

const MINT = 'XtogpWjiAgvkemc5gr1auxkh77w3vKgSQN1nxJeJfHt';

test('F7: sin símbolo, el contrato corto; sin nombre, el subtítulo es solo la edad', () => {
  const f = cargar();
  for (const simbolo of ['?', '', '  ', '??', undefined, null]) {
    const c = f.nombrar({ simbolo, nombre: '', contrato: MINT, edad_horas: 23 * 24 });
    assert.equal(c.simbolo, 'Xtog…JfHt', `símbolo ${JSON.stringify(simbolo)}`);
    assert.equal(c._sinSimbolo, true);
    assert.equal(f.subtitulo(c), `23${f.NB}d`);
  }
  const g = f.nombrar({ simbolo: 'GATO', nombre: '?', contrato: MINT, edad_horas: 8 });
  assert.equal(g.simbolo, 'GATO');
  assert.equal(g._sinSimbolo, false);
  assert.equal(g.nombre, '');
  assert.equal(f.subtitulo({ ...g, nombre: 'Leeroy Jenkins' }), `Leeroy Jenkins · 8${f.NB}h`);
  assert.equal(f.subtitulo({ simbolo: 'X', nombre: '' }), '');
  assert.equal(f.nombreDe('?', ''), 'Sin nombre');
  assert.equal(f.juntar('', 'liq. $1 K', '', 'vol. $2 K'), 'liq. $1 K · vol. $2 K');
});

test('hueco del dinero: sin liquidez, «—» y el % en la línea pequeña, nunca un % en el hueco grande', () => {
  const f = cargar();
  const base = { contrato: MINT, simbolo: 'AMD', _ver: 'no', _sal: { veredicto: 'no' }, _est: { mostrado: 'no' }, edad_horas: 45 * 24 };
  const c = { ...base, _ent: { c_h1: 80.4, c_h24: 1621, edad_h: 45 * 24 } };
  const h1 = f.sinDinero(c, 'h1');
  assert.equal(h1.h, f.RAYA);
  assert.ok(!/%/.test(h1.h));
  const texto = h1.e.replace(/<[^>]+>/g, '');
  assert.equal(texto, `sin liquidez medible · +80,4${f.NB}% en 1${f.NB}h`);
  assert.match(h1.t, /^Sin liquidez medible/);
  assert.equal(h1.k, 't3');
  // Un lapso de `w` aproximado lleva «≈» delante del % (en la línea pequeña).
  const c4 = { ...base, _ent: { edad_h: 45 * 24 }, w: { h4: { p: 12.5, a: 'pool', f: 'gt' } } };
  const h4 = f.sinDinero(c4, 'h4');
  assert.equal(h4.h, f.RAYA);
  assert.match(h4.e, /≈/);
  assert.match(h4.e.replace(/<[^>]+>/g, ''), /\+12,5.% en 4.h$/);
  // «Sin datos»: «—» y «sin dato»; más joven que el lapso: «no existía hace 24 h».
  const nd = f.sinDinero({ ...c, _ver: '?', _sal: { veredicto: '?' }, _est: { mostrado: '?' } }, 'h1');
  assert.deepEqual([nd.h, nd.e], [f.RAYA, 'sin dato']);
  const joven = f.sinDinero({ ...base, edad_horas: 2, _ent: { edad_h: 2, c_h24: 300 } }, 'h24');
  assert.deepEqual([joven.h, joven.e], [f.RAYA, `no existía hace 24${f.NB}h`]);
});

test('alertas: solo las del dispositivo (Sí y desplome de las ★), nunca las del servidor del PC', () => {
  const f = cargar();
  const nueva = f.mezclarAlertas([
    { id: 1, t: 10, tipo: 'nueva', nivel: 'aviso', titulo: 'Mini Pekka ($Pekka) nueva, +320.1% en 1 h' },
    { id: 2, t: 20, tipo: 'seguida', nivel: 'aviso', titulo: 'SÍ: GATO', activo: MINT },
    { id: 3, t: 30, tipo: 'riesgo', nivel: 'riesgo', titulo: 'GATO se desploma', activo: MINT },
  ]);
  assert.equal(nueva, true);
  assert.deepEqual(f.S.alertas.map((a) => a.id), [3, 2]);
  assert.equal(f.mezclarAlertas([{ id: 4, t: 40, tipo: 'nueva' }]), false);
});

test('F1: los cortes de ancho van en em, y los de app.js son los mismos que los de estilos.css', () => {
  const sinComentarios = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const medias = [...sinComentarios.matchAll(/@media\s+([^{]+)\{/g)].map((m) => m[1].trim());
  assert.ok(medias.length > 15);
  const enPx = medias.filter((q) => /(min|max)-width:\s*[\d.]+px/.test(q));
  assert.deepEqual(enPx, [], 'un corte de ancho en px no sigue al texto grande');
  const cortesCss = new Set(medias.flatMap((q) => [...q.matchAll(/(?:min|max)-width:\s*([\d.]+em)/g)].map((m) => m[1])));
  const js = [...APP.matchAll(/matchMedia\('\((?:min|max)-width:\s*([^)]+)\)'\)/g)].map((m) => m[1]);
  assert.deepEqual(js.sort(), ['47.9375em', '62.5625em']);
  for (const c of js) assert.ok(cortesCss.has(c), `app.js usa ${c} y estilos.css no`);
  // El teléfono es < 768 px con la letra normal (16 px).
  assert.equal(parseFloat('47.9375') * 16, 767);
  // Los anchos fijos que más cuentan siguen al texto: la ficha, la página y las columnas de la tabla.
  assert.match(CSS, /width: min\(40rem, 100%\)/);
  assert.match(CSS, /--ancho: 92\.5rem/);
  for (const th of ['th-ver', 'th-pre', 'th-g', 'th-cam']) assert.match(CSS, new RegExp(`\\.${th} \\{ width: [\\d.]+rem; \\}`), th);
});

test('F1: la barra de la ficha no recorta su botón principal (pasa de fila en lugar de encogerlo)', () => {
  const regla = (sel) => new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(CSS)?.[1] ?? '';
  assert.match(regla('.f-acc'), /flex-wrap: wrap/);
  assert.match(regla('.f-acc .btn.pri'), /flex: 1 0 auto/);
  assert.ok(!/\.f-acc \.btn\.pri \{ min-width: 0; \}/.test(CSS), 'el principal no puede encogerse por debajo de su texto');
  // «Abrir en Pump.fun» tiene su forma corta para las barras estrechas.
  assert.match(APP, /<span class="larga">Abrir en Pump\.fun<\/span><span class="corta">Pump\.fun<\/span>/);
  // Los tickers no se cortan con «…».
  for (const sel of ['.mv-tk b', '.link-ficha', '.f-tk h3']) assert.ok(!/text-overflow: ellipsis/.test(regla(sel)), sel);
});

test('v3: «Comprobando» mientras se confirma el veredicto nuevo (gris y hueco, no «Sin datos»)', () => {
  const f = cargar();
  const c = { contrato: MINT, simbolo: 'GATO', _ver: '?', _sal: { veredicto: 'espera', regla: 18, linea: 'compras flojas (52 %)' }, _est: { mostrado: '?', pendiente: 'espera' } };
  assert.equal(f.comprobando(c), true);
  assert.deepEqual([...f.verDe(c)], ['nd', 'Comprobando', 'Comprobando']);
  assert.match(f.chip(c), /^<span class="ver nd">.*Comprobando/);
  assert.equal(f.lineaVer(c), 'Datos nuevos: el veredicto vuelve enseguida');
  // Sin un veredicto nuevo en espera es «Sin datos» de verdad.
  const nd = { ...c, _sal: { veredicto: '?', regla: 3, linea: 'sin datos frescos' }, _est: { mostrado: '?', pendiente: null } };
  assert.equal(f.comprobando(nd), false);
  assert.match(f.chip(nd), /Sin datos/);
  assert.equal(f.lineaVer(nd), 'Esperando un precio reciente');
  // Y la línea de «Espera» sigue diciendo lo que le falta.
  const es = { ...c, _ver: 'espera', _est: { mostrado: 'espera', pendiente: null } };
  assert.equal(f.lineaVer(es), 'Le falta: más compras (hoy 52 %)');
});

test('v3: sin fase, «Aún sin datos del mercado»; con fase y sin Pump.fun, cifras con FOMO y «No» al momento', () => {
  const t = 1_800_000_000;
  const f = cargar(t);
  const ent = { precio: 0.001, t_precio: t - 5, t_act: t - 5, edad_h: 30, liq_usd: 50000, hist: { m5: 0.00095, h1: 0.0009, h6: null, h24: null }, c_m5: 5, c_h1: 11 };
  const c = { contrato: MINT, simbolo: 'GATO', _ent: { ...ent, contrato: MINT, fase: null } };
  f.calcular(c, t, true);
  assert.equal(c._ver, '?');
  assert.equal(f.lineaVer(c), 'Aún sin datos del mercado');
  assert.equal(f.enFomo(c), false, 'sin fase no se sabe dónde se opera: se queda con Pump.fun');
  // Llega la fase (Raydium): el veredicto se lee de cero, sin esperar a la histéresis, y las cifras van con FOMO.
  c._ent.fase = 'raydium';
  f.calcular(c, t + 1, true);
  assert.equal(c._ver, 'no');
  assert.equal(f.lineaVer(c), 'No se opera en Pump.fun; en FOMO sí');
  assert.equal(f.enFomo(c), true);
  assert.equal(c._appCifras, 'fomo');
});
