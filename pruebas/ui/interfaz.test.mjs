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
// - La segunda revisión: el gráfico de una moneda joven (D1), los lapsos al ritmo del precio (D2), el hueco del dinero
//   (D3, D12), «calentando» en horas (D8), «≈» (D10), el límite de GeckoTerminal (D14), la cola de avisos (I6), el
//   enlace #seguir= (S7) y los estilos: horizontal, barra, 44 px táctil, foco, Redes, Pump.fun y el porqué (I1–I4,
//   I7, I8, I11).
// Las funciones se toman del propio app.js (no de una copia): se sacan sus declaraciones por nombre y se ejecutan en
// un contexto aparte con modelo.js de verdad. Si una cambia de nombre, la prueba lo dice.
// Uso: node --test pruebas/ui/interfaz.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as M from '../../web/modelo.js';
import * as LP from '../../web/lapsos.js';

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
const NOMBRES = ['NB', 'MENOS', 'RAYA', 'LAPSOS', 'LAPSO', 'LARGOS', 'VER', 'esc', 'num', 'esObj', 'lista', 'cap', 'pct',
  'decimalesPrecio', 'precioFiable', 'precio', 'compacto', 'cls', 'edad', 'segundos', 'duracion', 'edadH', 'wDe',
  'cfgVista', 'precioViejo', 'cambio', 'aprox', 'calcular', 'enFomo', 'cifras', 'salMostrada', 'sinTexto', 'contratoCorto', 'nombreDe', 'nombrar',
  'juntar', 'subtitulo', 'masJoven', 'cambioL', 'CALENTANDO_MAX_MIN', 'motivo', 'dineroLapso', 'FALTAS', 'falta',
  'textoFalta', 'cifraRepetida', 'comprobando', 'verDe', 'lineaVer', 'chip', 'SIN_COT', 'liqFuera', 'APROX', 'sinDinero',
  'ALERTAS_LOCALES', 'mezclarAlertas', 'lapsosDelBuffer', 'COLS_LAPSOS', 'celdaLapso', 'puntosVelas', 'lapsoTxt',
  'haceRango', 'dibujarGrafico'];

function cargar(ahora = 1_800_000_000) {
  const faltan = NOMBRES.filter((n) => !DECL.has(n));
  assert.deepEqual(faltan, [], `app.js ya no declara: ${faltan.join(', ')}`);
  const codigo = `${NOMBRES.map((n) => DECL.get(n)).join('\n')}\n;({ ${NOMBRES.join(', ')} });`;
  const S = { alertas: [], sol: [150, ahora], cfg: null };
  const ctx = vm.createContext({ M, LP, S, prefs: { monto: 100, app: 'pumpfun', lapso: 'h1' }, ahoraServidor: () => ahora, structuredClone });
  S.ficha = { trades: false };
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

// ------------------------------------------------------------------ lo que confirmó la revisión (datos de la ficha)
// Sin las etiquetas y con los espacios normales juntos (el espacio duro de las cifras se queda).
const sinEtiquetas = (h) => h.replace(/<[^>]+>/g, ' ').replace(/[ \t\r\n]+/g, ' ').trim();
const pieDe = (h) => sinEtiquetas(/<div class="g-pie">([\s\S]*?)<\/div>/.exec(h)?.[1] ?? '');
const ejeDe = (h) => [.../<div class="eje num">([\s\S]*?)<\/div>/.exec(h)[1].matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);
const rayaX = (h) => Number(/<path class="ref" d="M([\d.]+) /.exec(h)[1]);

test('D1: más joven que el lapso, el gráfico dice «desde que nació» (o nada) y la raya es su primer precio', () => {
  const f = cargar();
  const NB = f.NB;
  // E: 10 min de vida; el buffer cubre los últimos 8 min de la hora (rango 3600 s).
  const pts = Array.from({ length: 9 }, (_, i) => [1 - (8 - i) / 60, 1 + i * 0.01]);
  const g = { pts, rango: 3600, origen: 'precios de Radar' };
  for (const l of ['h1', 'm15', 'm30']) {
    const h = f.dibujarGrafico(g, l, { p: 65.3, joven: true }, 'Última hora');
    const pie = pieDe(h);
    assert.equal(pie, `La raya punteada es el primer precio, de hace 8${NB}min. +65,3${NB}% desde que nació`, l);
    assert.ok(!pie.includes(`en ${f.LAPSO[l].corto}`), `${l}: nunca «en {lapso}»`);
    assert.equal(rayaX(h), 520, 'la raya sale en el primer punto (hace 8 min), no en el inicio del lapso');
    assert.match(h, new RegExp(`aria-label="Precio, última hora: \\+65,3${NB}% desde que nació"`));
  }
  // Sin la cifra «desde que nació»: ninguna cifra, solo que no existía (y en gris).
  const sin = f.dibujarGrafico(g, 'h1', { p: null, joven: true }, 'Última hora');
  assert.equal(pieDe(sin), `La raya punteada es el primer precio, de hace 8${NB}min. no existía hace 1${NB}h`);
  assert.ok(!/%/.test(pieDe(sin)));
  assert.match(sin, /<div class="grafico ">/);
  // El eje va a la escala del trazo: de «hace 1 h» a «ahora» (el trazo ocupa solo el final).
  assert.deepEqual(ejeDe(sin), [`hace 1${NB}h`, `hace 30${NB}min`, 'ahora']);
});

test('D1: si la serie no llega al inicio del lapso, la cifra no se rotula «en {lapso}» con los extremos del trazo', () => {
  const f = cargar();
  const NB = f.NB;
  const pts = Array.from({ length: 9 }, (_, i) => [1 - (8 - i) / 60, 1 + i * 0.01]);
  const g = { pts, rango: 3600, origen: 'precios de Radar' };
  // Sin la cifra del lapso: lo que de verdad cubre el gráfico.
  assert.equal(pieDe(f.dibujarGrafico(g, 'h1', { p: null, joven: false }, 'Última hora')), `La raya punteada es el primer precio, de hace 8${NB}min. +8,0${NB}% en 8${NB}min`);
  // Con la cifra del lapso (la de la cabecera): esa, y la raya sigue siendo el primer precio.
  assert.equal(pieDe(f.dibujarGrafico(g, 'h1', { p: -3.2, joven: false }, 'Última hora')), `La raya punteada es el primer precio, de hace 8${NB}min. −3,2${NB}% en 1${NB}h`);
  // Con la hora entera (61 velas de 1 min), la raya es el precio de hace {lapso}.
  const vs = Array.from({ length: 61 }, (_, i) => [1_800_000_000 - (60 - i) * 60, 1, 1, 1, 1 + i / 100, 10]);
  const lleno = { pts: f.puntosVelas(vs, 3600), rango: 3600, origen: 'velas de 1 min · GeckoTerminal' };
  const m15 = f.dibujarGrafico(lleno, 'm15', { p: null, joven: false }, 'Última hora');
  assert.equal(rayaX(m15), 450);
  assert.equal(pieDe(m15), `La raya punteada es el precio de hace 15${NB}min. +10,3${NB}% en 15${NB}min`);
  const h1 = f.dibujarGrafico(lleno, 'h1', { p: 60.1, joven: false }, 'Última hora');
  assert.equal(pieDe(h1), `La raya punteada es el precio de hace 1${NB}h. +60,1${NB}% en 1${NB}h`);
  // Las 60 velas de 1 min de una hora (la primera abre hace 59 min) cuentan como la hora entera.
  const h1b = f.dibujarGrafico({ ...lleno, pts: f.puntosVelas(vs.slice(1), 3600) }, 'h1', { p: null, joven: false }, 'Última hora');
  assert.match(pieDe(h1b), /^La raya punteada es el precio de hace 1.h\./);
  // Velas de 1 min reales de una moneda de 10 min (el mismo camino): sin «en 1 h» ni «hace 1 h».
  const joven = f.puntosVelas(vs.slice(-11), 3600);
  const hj = f.dibujarGrafico({ pts: joven, rango: 3600, origen: 'velas de 1 min · GeckoTerminal' }, 'h1', { p: 40, joven: true }, 'Última hora');
  assert.equal(pieDe(hj), `La raya punteada es el primer precio, de hace 10${NB}min. +40,0${NB}% desde que nació`);
});

test('D2: los lapsos del buffer se ponen al día con cada precio; los de una moneda más joven no', () => {
  const f = cargar();
  const c = { contrato: MINT, edad_horas: 48, _ent: { edad_h: 48 }, w: {
    m1: { p: 0.19, f: 'buf', a: 'token', t: 1, aprox: [], ini: false, motivo: null, faltan: null },
    m15: { p: null, f: 'buf', a: 'token', t: 1, aprox: [], ini: false, motivo: 'calentando', faltan: 3 },
    h1: { p: 2, f: 'jup', a: 'token', t: 1, aprox: [], ini: false, motivo: null, faltan: null, vol: 100 },
  } };
  const antes = c.w;
  f.lapsosDelBuffer(c, { m1: -4.8, m5: 1.2, m15: 2.5, m30: null, h1: 7 }, 1_800_000_000);
  assert.notEqual(c.w, antes, 'un `w` nuevo: el de fuente.js no se toca');
  assert.equal(c.w.m1.p, -4.8);
  assert.deepEqual([c.w.m15.p, c.w.m15.motivo, c.w.m15.faltan], [2.5, null, null]);
  assert.equal(c.w.m30, undefined);
  assert.deepEqual([c.w.h1.p, c.w.h1.vol, c.w.h1.f], [7, 100, 'jup'], 'la actividad del bloque no cambia');
  assert.deepEqual([c.w.m5.p, c.w.m5.f], [1.2, 'buf']);
  // Una moneda de 6 min: 1 min sí; 15 min y 1 h siguen en «no existía».
  const j = { contrato: MINT, _ent: { edad_h: 0.1 }, w: { h1: { p: null, motivo: 'no_existia', aprox: [] } } };
  f.lapsosDelBuffer(j, { m1: 1, m15: 3, h1: 9 });
  assert.deepEqual([j.w.m1?.p, j.w.m15, j.w.h1.p, j.w.h1.motivo], [1, undefined, null, 'no_existia']);
  // En la tabla «Lapsos» de la ficha, 5m y 1h dicen lo mismo que la cabecera y la lista (el ent), no lo que traía `w`.
  const d = { contrato: MINT, edad_horas: 48, _ent: { edad_h: 48, c_m5: -7.36 }, w: { m5: { p: -5.2, f: 'buf', aprox: [] } } };
  const col = f.COLS_LAPSOS.find((x) => x[0] === 'p');
  assert.equal(sinEtiquetas(f.celdaLapso(d, 'm5', col, d.w.m5)), `−7,4${f.NB}%`);
});

test('D3 y D12: el hueco del dinero dice «sin liquidez medible» solo si de verdad falta la liquidez', () => {
  const t = 1_800_000_000;
  const f = cargar(t);
  // Una moneda tranquila: Jupiter no manda el cambio de 5 min (vale 0) y la lista dice +0,61 %.
  const ent = { contrato: MINT, precio: 0.001, t_precio: t - 5, t_act: t - 5, edad_h: 100, fase: 'raydium', liq_quote_usd: 83084.19, liq_usd: 166000, hist: { m5: null, h1: 0.00103, h6: null, h24: null }, c_m5: null, c_h1: -3 };
  const c = { contrato: MINT, simbolo: 'GTA', cambio_m5: 0.61, _ent: ent };
  f.calcular(c, t, true);
  assert.equal(c._si.m5, null);
  const esperado = M.siHubieras({ ...ent, c_m5: 0.61 }, 100, c._appCifras, 150, null).m5;
  assert.ok(Number.isFinite(esperado));
  assert.ok(Math.abs(f.dineroLapso(c, 'm5') - esperado) < 1e-9, 'se calcula con el cambio que se enseña');
  assert.equal(f.dineroLapso(c, 'h1'), c._si.h1, 'los demás, los de siHubieras');
  // Con la liquidez del modelo (X) pero sin cifra: no es «sin liquidez medible».
  const conX = { contrato: MINT, simbolo: 'AMD', _ver: 'no', _sal: { veredicto: 'no', X: 83084 }, _est: { mostrado: 'no' }, _ent: { c_h1: 80.4, edad_h: 1000 }, edad_horas: 1000 };
  assert.equal(sinEtiquetas(f.sinDinero(conX, 'h1').e), `sin cifra en $ · +80,4${f.NB}% en 1${f.NB}h`);
  // Sin la liquidez del pool, pero con la de la lista (la que sale en «Datos»): qué falta, sin contradecirse.
  const sinPool = { ...conX, _sal: { veredicto: 'no' }, liquidez: 75000 };
  const sd = f.sinDinero(sinPool, 'h1');
  assert.equal(sinEtiquetas(sd.e), `falta la liquidez del pool · +80,4${f.NB}% en 1${f.NB}h`);
  assert.match(sd.t, /^Falta la liquidez del pool/);
});

test('D8, D10 y D14: «calentando» en horas y minutos, «≈» en Netos y Compras / ventas, y el límite de GeckoTerminal', () => {
  const t = 1_800_000_000;
  const f = cargar(t);
  const NB = f.NB;
  const bl = (motivo, faltan = null) => ({ p: null, motivo, faltan, aprox: [] });
  const c = { contrato: MINT, edad_horas: 48 * 7, _ent: { edad_h: 48 * 7 }, w: { m15: bl('calentando', 9), h6: bl('calentando', 358), h12: bl('calentando', 700), d7: bl('calentando', 10080), m30: bl('limite') } };
  assert.equal(f.motivo(c, 'm15'), `calentando: faltan 9${NB}min`);
  assert.equal(f.motivo(c, 'h6'), `calentando: faltan 5${NB}h 58${NB}min`);
  assert.equal(f.motivo(c, 'h12'), `calentando: faltan 11${NB}h 40${NB}min`);
  assert.equal(f.motivo(c, 'd7'), `sin datos de hace 7${NB}d`);
  assert.equal(f.motivo(c, 'm30'), 'límite de GeckoTerminal');
  f.S.fuentes = { ahora: t - 10, gt: { pausa_s: 50 } };
  assert.equal(f.motivo(c, 'm30'), `límite de GeckoTerminal · 40${NB}s`);
  const b = { p: 0.8, vol: 123, nc: 1, nv: 2, net: -1, bil: 3, aprox: ['bil', 'net', 'nc'] };
  const celda = (k, bb = b) => f.celdaLapso(c, 'm15', f.COLS_LAPSOS.find((x) => x[0] === k), bb);
  assert.match(celda('net'), /≈/);
  assert.match(celda('cv'), /≈/);
  assert.doesNotMatch(celda('net', { ...b, aprox: [] }), /≈/);
});

// ------------------------------------------------------------------ avisos (I6): uno que espera a que se toque no para a los demás
function cargarAvisos() {
  const nombres = ['num', 'AVISO_MS', 'AV', 'COLA_MAX', 'COLA_MAX_IMPORTANTES', 'encolar', 'ponerFijo', 'mostrarFijo',
    'CASA_AVISOS', 'hayAvisos', 'capaAvisos', 'siguienteAviso', 'quitarAviso'];
  const faltan = nombres.filter((n) => !DECL.has(n));
  assert.deepEqual(faltan, [], `app.js ya no declara: ${faltan.join(', ')}`);
  // Una caja de avisos de mentira (un popover con sus nodos en orden), la página y la ficha (un diálogo modal).
  const caja = { hijos: [], abierta: false, parentElement: null };
  const sacar = (n) => { const i = caja.hijos.indexOf(n); if (i >= 0) caja.hijos.splice(i, 1); n.parentElement = null; };
  caja.append = (n) => { sacar(n); caja.hijos.push(n); n.parentElement = caja; };
  caja.matches = (s) => s === ':popover-open' && caja.abierta;
  caja.hidePopover = () => { caja.abierta = false; };
  caja.showPopover = () => { caja.abierta = true; };
  const contenedor = (nombre) => ({ nombre, open: false, matches(s) { return s === ':modal' && this.open; }, append(x) { x.parentElement = this; } });
  const pagina = contenedor('página');
  const ficha = contenedor('ficha');
  caja.parentElement = pagina;
  const nodo = (nombre) => { const n = { nombre, parentElement: null }; n.remove = () => sacar(n); return n; };
  const relojes = [];
  const ctx = vm.createContext({
    $: (s) => (s === '#avisos' ? caja : null), dlg: ficha, aplicarEstilos: () => {},
    setTimeout: (f, ms) => { relojes.push({ f, ms }); return relojes.length; },
    clearTimeout: (id) => { if (relojes[id - 1]) relojes[id - 1].f = null; },
  });
  const f = vm.runInContext(`${nombres.map((n) => DECL.get(n)).join('\n')}\n;({ ${nombres.join(', ')} });`, ctx);
  const vence = () => { const r = relojes.find((x) => x.f); if (r) { const g = r.f; r.f = null; g(); } };
  // Lo que se ve: los nodos de la caja que no están ocultos, con la caja abierta.
  const vista = () => (caja.abierta ? caja.hijos.filter((n) => !n.hidden).map((n) => n.nombre) : []);
  return { ...f, nodo, vence, vista, caja, pagina, ficha };
}

test('I6: un aviso que espera a que se toque no para a los demás, y los importantes nunca se tiran', () => {
  const a = cargarAvisos();
  const importar = a.nodo('Importar 3 ★');
  a.encolar(importar, null);
  assert.deepEqual(a.vista(), ['Importar 3 ★']);
  // «Contrato copiado» sale en el acto; el que espera se oculta mientras tanto (uno a la vez).
  a.encolar(a.nodo('Contrato copiado'), 2000);
  assert.deepEqual(a.vista(), ['Contrato copiado']);
  // Mientras se ve uno con tiempo, los demás esperan su turno; la cola guarda 3 sencillos, pero el Sí de una ★ no se tira.
  a.encolar(a.nodo('Sí: GATO'), 6000, true);
  for (const t of ['c1', 'c2', 'c3', 'c4']) a.encolar(a.nodo(t), 2000);
  assert.deepEqual([...a.AV.cola].map((x) => x.nodo.nombre), ['Sí: GATO', 'c3', 'c4']);
  a.vence();
  assert.deepEqual(a.vista(), ['Sí: GATO']);
  // Un segundo aviso que espera (otra versión) queda detrás del primero, sin tirar ninguno.
  const version = a.nodo('Nueva versión');
  a.encolar(version, null);
  assert.deepEqual(a.vista(), ['Sí: GATO']);
  a.quitarAviso(importar);
  assert.deepEqual(a.vista(), ['Sí: GATO']);
  assert.deepEqual([...a.AV.fijos].map((n) => n.nombre), ['Nueva versión']);
  a.vence();
  a.vence();
  a.vence();
  assert.deepEqual(a.vista(), ['Nueva versión']);
  assert.equal(a.AV.actual, null);
  a.quitarAviso(version);
  assert.deepEqual(a.vista(), []);
  // Con la ficha abierta (un diálogo modal) la caja va dentro de la ficha (si no, sería inerte y un toque la
  // atravesaría); el que espera a que se toque no tapa la ficha, y sale al cerrarla.
  const imp2 = a.nodo('Importar 2 ★');
  a.encolar(imp2, null);
  a.ficha.open = true;
  a.capaAvisos(a.hayAvisos());
  assert.equal(a.caja.parentElement, a.ficha);
  assert.deepEqual(a.vista(), []);
  a.encolar(a.nodo('Contrato copiado'), 2000);
  assert.deepEqual(a.vista(), ['Contrato copiado']);
  a.vence();
  assert.deepEqual(a.vista(), []);
  a.ficha.open = false;
  a.capaAvisos(a.hayAvisos());
  assert.equal(a.caja.parentElement, a.pagina);
  assert.deepEqual(a.vista(), ['Importar 2 ★']);
  a.quitarAviso(imp2);
  assert.deepEqual(a.vista(), []);
  // Diez avisos de riesgo seguidos: se quedan todos (como mucho 10 en la cola).
  a.encolar(a.nodo('r0'), 6000, true);
  for (let i = 1; i <= 12; i++) a.encolar(a.nodo(`r${i}`), 6000, true);
  assert.equal(a.AV.cola.length, 10);
  assert.equal(a.AV.cola[a.AV.cola.length - 1].nodo.nombre, 'r12');
});

// ------------------------------------------------------------------ S7: el enlace #seguir= dice cuántas se importan de verdad
function cargarEnlace({ hash, ya = [] }) {
  const nombres = ['num', 'MAX_SEGUIDAS', 'seguidasAhora', 'revisarEnlaceSeguidas'];
  const faltan = nombres.filter((n) => !DECL.has(n));
  assert.deepEqual(faltan, [], `app.js ya no declara: ${faltan.join(', ')}`);
  const avisos = [];
  const ctx = vm.createContext({
    location: { hash, pathname: '/', search: '' }, history: { state: null, replaceState: () => {} },
    leerCodigoSeguidas: (h) => h.slice('#seguir='.length).split(',').filter(Boolean),
    seguidasNube: () => [...ya], S: { seguidas: new Set() },
    avisoAccion: (titulo, texto, boton) => avisos.push([titulo, texto, boton]), avisoSimple: (t) => avisos.push([t]),
    importarCodigo: () => {},
  });
  vm.runInContext(`${nombres.map((n) => DECL.get(n)).join('\n')}\n;revisarEnlaceSeguidas();`, ctx);
  return avisos.map((a) => [...a]);
}

test('S7: «Importar N ★» cuenta las nuevas que caben, no las que trae el enlace', () => {
  const mil = Array.from({ length: 1000 }, (_, i) => `m${i}`);
  assert.deepEqual(cargarEnlace({ hash: `#seguir=${mil.join(',')}` }), [['Importar 30 de 1000 ★ de este enlace', 'Solo caben 30 más: el máximo es 30 en este dispositivo.', 'Importar 30 ★']]);
  // Con 28 seguidas (2 de ellas en el enlace): caben 2 de las 3 nuevas.
  const ya = Array.from({ length: 28 }, (_, i) => `y${i}`);
  assert.deepEqual(cargarEnlace({ hash: '#seguir=y0,y1,n1,n2,n3', ya }), [['Importar 2 de 3 ★ de este enlace', 'Solo caben 2 más: el máximo es 30 en este dispositivo.', 'Importar 2 ★']]);
  assert.deepEqual(cargarEnlace({ hash: '#seguir=a,b,a,c' }), [['Importar 3 ★ de este enlace', 'Se suman a las que ya sigues en este dispositivo (máximo 30).', 'Importar 3 ★']]);
  const llenas = Array.from({ length: 30 }, (_, i) => `y${i}`);
  assert.deepEqual(cargarEnlace({ hash: '#seguir=n1', ya: llenas }), [['Máximo 30 en este dispositivo']]);
  assert.deepEqual(cargarEnlace({ hash: '#seguir=y0', ya: llenas }), [['Ya sigues todas las de este enlace']]);
  assert.deepEqual(cargarEnlace({ hash: '#seguir=' }), [['El enlace no trae monedas válidas']]);
});

// ------------------------------------------------------------------ estilos (I1, I2, I3, I4, I7, I8 e I11)
const SIN_COMENTARIOS = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
/** El contenido del bloque @media/@container que empieza con `cabeza` (con llaves anidadas). */
function bloque(cabeza) {
  const i = SIN_COMENTARIOS.indexOf(cabeza);
  if (i < 0) return null;
  let j = SIN_COMENTARIOS.indexOf('{', i) + 1;
  const ini = j;
  for (let n = 1; n > 0 && j < SIN_COMENTARIOS.length; j++) { if (SIN_COMENTARIOS[j] === '{') n++; else if (SIN_COMENTARIOS[j] === '}') n--; }
  return SIN_COMENTARIOS.slice(ini, j - 1);
}

test('I1: con el teléfono en horizontal la cabecera sigue fija y la barra de vistas también (44 px)', () => {
  assert.doesNotMatch(SIN_COMENTARIOS, /\.top\s*\{\s*position:\s*relative/, 'la cabecera no deja de ser fija');
  assert.doesNotMatch(SIN_COMENTARIOS, /\.barra\s*\{\s*position:\s*static/, 'la barra no deja de ser fija');
  const b = bloque('@media (max-height: 500px) and (max-width: 47.9375em)');
  assert.ok(b, 'falta el bloque del teléfono en horizontal');
  assert.match(b, /--barra-alto:\s*44px/);
  assert.match(b, /\.barra a \{[^}]*flex-direction:\s*row[^}]*height:\s*44px/);
  // Solo la fila de lapsos se desplaza con la página.
  assert.match(bloque('@media (max-height: 500px) {') ?? '', /\.fila-lapsos \{ position: static; \}/);
  // app.js mide la cabecera fija (--cab-alto) y la fila de títulos de la tabla (--th-alto).
  assert.match(APP, /raiz\.setProperty\('--cab-alto', \(fija \? cabecera\.offsetHeight : 0\) \+ 'px'\)/);
  assert.match(APP, /raiz\.setProperty\('--th-alto', th\.offsetHeight \+ 'px'\)/);
});

test('I2: con la letra al 200 % la barra queda con iconos, pero cada pestaña sigue teniendo nombre', () => {
  const c = bloque('@container (max-width: 3.2rem)');
  assert.ok(c);
  assert.doesNotMatch(c, /display:\s*none/);
  assert.match(c, /\.barra a span \{[^}]*position: absolute;[^}]*clip: rect\(0 0 0 0\)/);
});

test('I3 e I4: 44 px con puntero grueso a cualquier ancho, y lo enfocado nunca queda tapado', () => {
  const t = bloque('@media (pointer: coarse) {');
  assert.ok(t, 'falta el bloque táctil');
  for (const r of [/div\.seg button \{ min-height: var\(--toque\); \}/, /\.nav a, \.estado, \.marca, \.tk, \.orden \{ min-height: 44px; \}/,
    /\.orden \{ min-width: 44px; \}/, /\.cinta-in \{ height: 44px; \}/, /\.f-acc \.btn \{ min-height: 44px; \}/,
    /\.seg\.lapsos button \{ min-height: 44px; min-width: 44px; \}/]) assert.match(t, r);
  // El bloque táctil va después de las medidas del ratón (gana por orden).
  assert.ok(SIN_COMENTARIOS.lastIndexOf('@media (pointer: coarse) {') > SIN_COMENTARIOS.indexOf('.lapsos button { min-width: 0; min-height: 26px;'));
  const html = /\nhtml \{([^}]*)\}/.exec(SIN_COMENTARIOS)?.[1] ?? '';
  assert.match(html, /scroll-padding-top: calc\(var\(--cab-alto\) \+ var\(--lapsos-alto, 0px\) \+ 8px\)/);
  assert.match(html, /scroll-padding-bottom: calc\(var\(--barra-alto\) \+ 8px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(SIN_COMENTARIOS, /tbody :is\(a, button\) \{ scroll-margin-top: calc\(var\(--th-alto, 36px\) \+ 8px\); \}/);
  // Las anclas no bajan dos veces: las secciones solo llevan 4 px.
  const secciones = [...SIN_COMENTARIOS.matchAll(/(?:^|\n)section \{([^}]*)\}/g)].map((m) => m[1]);
  assert.ok(secciones.length >= 1);
  for (const s of secciones) if (/scroll-margin-top/.test(s)) assert.match(s, /scroll-margin-top: 4px/);
});

test('I7, I8 e I11: botones de Redes que pasan de línea, nombre en la 2.ª línea de Pump.fun y el porqué bajo el «—»', () => {
  assert.match(SIN_COMENTARIOS, /\.f-sec \.botones \.btn \{ white-space: normal; max-width: 100%; overflow-wrap: anywhere;/);
  assert.match(SIN_COMENTARIOS, /\.fila \.meta\.pf-meta \{ display: flex; min-width: 0; white-space: nowrap;/);
  assert.match(SIN_COMENTARIOS, /\.pf-nom \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.doesNotMatch(APP, /<span class="nom"/, 'el nombre ya no va en la primera línea');
  assert.match(APP, /<div class="meta pf-meta"/);
  assert.match(SIN_COMENTARIOS, /\.t-lapsos td\.mot small \{ display: block;/);
  assert.match(APP, /Bajo cada «—» del precio va el porqué\./);
});
