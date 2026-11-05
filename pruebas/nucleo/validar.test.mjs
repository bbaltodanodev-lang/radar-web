// validar.js: las reglas de §2.2 (parámetros de la API) y los números como Python (redondeo, cifras, float(),
// stdev y //). La paridad completa con Python está en pruebas/paridad (P3); aquí, casos fijos.
//
//   node --test pruebas/nucleo/validar.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERRORES, ESQUEMAS, RUTAS, cifras, contiene, desviacionTipica, divEntera, esMint, finito, iterar, numero, obtener,
  primero, redondear, redondearCifras, redondeo, texto, validarBusqueda, validarConsulta, validarLista, validarMonto,
  verdadero,
} from '../../web/nucleo/validar.js';

const A = 'EaxAUcXxNnVwcqm2BBocbows7D1XVY2Q63V38NEypump';
const B = 'GPzpoXpD74E2C4CJNayuoyBqPQJEsPtdse3nhntrpump';
const SOL = 'So11111111111111111111111111111111111111112';
const ok = (valores) => ({ ok: true, valor: valores });
const mal = (error) => ({ ok: false, error });

test('contratos y listas ordenadas (§2.2)', () => {
  assert.ok(esMint(A) && esMint(SOL) && !esMint('0OIl' + A.slice(4)) && !esMint('abc') && !esMint(5) && !esMint(`${A}x`.repeat(2)));
  assert.deepEqual(validarLista([A, B, SOL].sort().join(',')), ok([A, B, SOL].sort()));
  assert.deepEqual(validarLista([B, A].join(',')), mal(ERRORES.orden));
  assert.deepEqual(validarLista([A, A].join(',')), mal(ERRORES.ids));
  assert.deepEqual(validarLista(`${A},x`), mal(ERRORES.ids));
  assert.deepEqual(validarLista(''), mal(ERRORES.ids));
  assert.deepEqual(validarLista(`${A},`), mal(ERRORES.ids));
  const muchos = Array.from({ length: 51 }, (_, i) => `${A.slice(0, 40)}${String(1000 + i)}`.replace(/0/g, '1')).sort();
  assert.deepEqual(validarLista([...new Set(muchos)].slice(0, 31).join(','), 30), mal(ERRORES.ids));
  assert.deepEqual(validarMonto('100'), ok(100));
  assert.deepEqual(validarMonto('100.0'), mal(ERRORES.monto));
  assert.deepEqual(validarMonto('7'), mal(ERRORES.monto));
  assert.deepEqual(validarBusqueda('  gato '), ok('gato'));
  assert.deepEqual(validarBusqueda('$GTA 6'), ok('$GTA 6'));
  assert.deepEqual(validarBusqueda('ñandú'), ok('ñandú'));
  for (const q of ['a', ' a ', 'x'.repeat(45), 'a/b', '<a>', 'a&b', null]) assert.deepEqual(validarBusqueda(q), mal(ERRORES.busqueda), String(q));
});

test('validarConsulta: rutas, parámetros desconocidos o repetidos, requeridos y por defecto', () => {
  const p = (s) => new URLSearchParams(s);
  assert.deepEqual(RUTAS.length, 12);
  assert.deepEqual(validarConsulta(p(`ruta=pool&c=${A}&p=${B}`), ESQUEMAS.pool, { conRuta: true }),
    { ok: true, valor: { ruta: 'pool', c: A, p: B, trades: 0 } });
  assert.deepEqual(validarConsulta(p(`c=${A}&p=${B}&trades=1`), ESQUEMAS.pool).valor.trades, 1);
  assert.deepEqual(validarConsulta(p(`c=${A}&p=${B}&trades=2`), ESQUEMAS.pool), mal(ERRORES.parametro));
  assert.deepEqual(validarConsulta(p(`c=${A}`), ESQUEMAS.pool), mal(ERRORES.pool));
  assert.deepEqual(validarConsulta(p(`c=${A}&p=x`), ESQUEMAS.pool), mal(ERRORES.pool));
  assert.deepEqual(validarConsulta(p(`c=x&p=${B}`), ESQUEMAS.pool), mal(ERRORES.contrato));
  assert.deepEqual(validarConsulta(p(`c=${A}&p=${B}&otro=1`), ESQUEMAS.pool), mal(ERRORES.parametro));
  assert.deepEqual(validarConsulta(p(`c=${A}&c=${A}&p=${B}`), ESQUEMAS.pool), mal(ERRORES.parametro));
  assert.deepEqual(validarConsulta(p(`c=${A}&p=${B}&r=1h`), ESQUEMAS.velas), mal(ERRORES.resolucion));
  assert.deepEqual(validarConsulta(p(`c=${A}&m=100&app=binance`), ESQUEMAS.venta), mal(ERRORES.app));
  assert.deepEqual(validarConsulta(p(`c=${A}&m=100&app=fomo`), ESQUEMAS.venta), ok({ c: A, m: 100, app: 'fomo' }));
  assert.deepEqual(validarConsulta(p(`ids=${[A, SOL].sort().join(',')}`), ESQUEMAS.precios).ok, true);
  assert.deepEqual(validarConsulta(p(`ids=${[SOL, A].join(',')}`), ESQUEMAS.precios), mal(ERRORES.orden));
  assert.deepEqual(validarConsulta(p('q=gato'), ESQUEMAS.buscar), ok({ q: 'gato' }));
  assert.deepEqual(validarConsulta(p(`contrato=${A}&pool=${B}`), ESQUEMAS.moneda_v1), ok({ contrato: A, pool: B }));
  assert.deepEqual(validarConsulta(p(''), ESQUEMAS.estado), ok({}));
  assert.deepEqual(validarConsulta(p('x=1'), ESQUEMAS.estado), mal(ERRORES.parametro));
  // ruta: una sola vez y de la tabla; sin conRuta, «ruta» es un parámetro desconocido
  assert.deepEqual(validarConsulta(p('ruta=estado&ruta=estado'), ESQUEMAS.estado, { conRuta: true }), mal(ERRORES.parametro));
  assert.deepEqual(validarConsulta(p('ruta=nada'), ESQUEMAS.estado, { conRuta: true }), mal(ERRORES.parametro));
  assert.deepEqual(validarConsulta(p(''), ESQUEMAS.estado, { conRuta: true }), mal(ERRORES.parametro));
  assert.deepEqual(validarConsulta(p('ruta=estado'), ESQUEMAS.estado), mal(ERRORES.parametro));
  // también con un objeto (query de Node) y sin lanzar con cosas raras
  assert.deepEqual(validarConsulta({ c: A, m: '25', app: 'pumpfun' }, ESQUEMAS.venta), ok({ c: A, m: 25, app: 'pumpfun' }));
  assert.deepEqual(validarConsulta({ q: ['a1', 'b2'] }, ESQUEMAS.buscar), mal(ERRORES.parametro));
  for (const raro of [null, 5, 'x', [], [[1]], Object.create(null)]) assert.doesNotThrow(() => validarConsulta(raro, ESQUEMAS.pool));
  assert.deepEqual(validarConsulta(p(''), null), mal(ERRORES.parametro));
});

test('redondeo como round() de Python: mitad al par sobre el valor exacto', () => {
  assert.deepEqual([redondear(0.125, 2), redondear(2.675, 2), redondear(-0.125, 2), redondear(0.375, 2)], [0.12, 2.67, -0.12, 0.38]);
  assert.deepEqual([redondear(2.5, 0), redondear(3.5, 0), redondear(1793747451.05, 1), redondear(1e300, 2)], [2, 4, 1793747451, 1e300]);
  assert.ok(Object.is(redondear(-0.001, 2), -0));
  assert.deepEqual([redondearCifras(10.03125), redondearCifras(0.0014222883209244507), redondearCifras(999999.5), redondearCifras(123456789.123)],
    [10.0312, 0.00142229, 1e6, 123457000]);
  assert.deepEqual([redondeo(null, 2), redondeo('x', 2), redondeo(true, 2), cifras(undefined), cifras(NaN)], [null, 'x', true, undefined, NaN]);
});

test('números como Python: float(), _num, _primero, // y stdev', () => {
  assert.deepEqual([' 1_000.5 ', '1e400', 'nan', '.5', '5.', '+1.5', '1__0', '0x10', '', true, false, null, [], '-0'].map(numero),
    [1000.5, null, null, 0.5, 5, 1.5, null, null, null, 1, 0, null, null, -0]);
  assert.deepEqual([finito(1), finito(true), finito('1'), finito(Infinity)], [1, null, null, null]);
  assert.deepEqual([primero(null, 'x', NaN, 3, 4), primero()], [3, null]);
  assert.deepEqual([divEntera(0.3, 0.1), divEntera(7, 0.1), divEntera(-1, 3), divEntera(3600, 150)], [2, 69, -1, 24]);
  assert.ok(Number.isNaN(divEntera(1, 0)));
  assert.equal(desviacionTipica([0.1, 0.2, 0.3, 0.4]), 0.12909944487358058);     // statistics.stdev de Python
  assert.equal(desviacionTipica([1, 1, 1]), 0);
  assert.equal(desviacionTipica([1]), null);
  assert.equal(desviacionTipica([1, NaN]), null);
});

test('semántica de Python para las traducciones', () => {
  assert.deepEqual([verdadero(NaN), verdadero(0), verdadero({}), verdadero([0]), verdadero(''), verdadero('0')], [true, false, false, true, false, true]);
  assert.deepEqual([texto(null), texto(true), texto(5), texto('a')], ['None', 'True', '5', 'a']);
  assert.deepEqual([iterar('ab'), iterar({ x: 1 }), iterar([1, undefined])], [['a', 'b'], ['x'], [1, null]]);
  assert.throws(() => iterar(5));
  assert.deepEqual([contiene('a', 'xay'), contiene('a', ['a']), contiene('a', { a: 1 }), contiene(1, [1])], [true, true, true, true]);
  assert.throws(() => contiene(1, 'abc'));
  assert.throws(() => contiene('a', 5));
  assert.equal(obtener({ a: 1 }, 'b'), null);
  assert.equal(obtener(new Map([['a', 2]]), 'a'), 2);
  assert.throws(() => obtener([], 'a'));
  assert.equal(obtener({}, '__proto__'), null);
});
