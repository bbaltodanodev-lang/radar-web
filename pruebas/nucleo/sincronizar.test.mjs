// scripts/sincronizar.mjs (§11.3 T1 paso 1, P32): copias byte a byte, --verificar y --decision con un monitor
// falso. La prueba de --decision usa un config.json falso que trae, además de «decision», el bloque de avisos del
// PC con un valor inventado: ese bloque nunca se copia ni se imprime.
//
//   node --test pruebas/nucleo/sincronizar.test.mjs
//
// Usa carpetas fijas dentro de la carpeta temporal del sistema y las vuelve a escribir en cada ejecución (no borra
// nada).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EJEMPLOS, FIXTURES_PRO, principal } from '../../scripts/sincronizar.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/sincronizar.mjs', import.meta.url));
const BASE = join(tmpdir(), 'radar-pro-prueba-sincronizar');
const BLOQUE = ['notifica', 'ciones'].join('');             // el nombre del bloque, sin escribirlo tal cual
const SECRETO = 'valor-inventado-que-no-debe-salir-7f3k';

function escribir(ruta, contenido) {
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, contenido);
}

/** Un monitor falso con todo lo que se copia, y un config.json con «decision» (salvo con decision: null) y el
 *  bloque de avisos. */
function monitorFalso(nombre, { decision = { monto_aviso: 25, app_aviso: 'fomo' }, sinPro = [] } = {}) {
  const m = join(BASE, nombre, 'monitor');
  escribir(join(m, 'web', 'v2', 'modelo.js'), '// modelo falso\nexport const x = 1;\n');
  escribir(join(m, 'web', 'v3', 'lapsos.js'), '// lapsos falso\nexport const y = 2;\n');
  escribir(join(m, 'pruebas', 'datos', 'estado-lapsos.json'), '{"sol_usd":{"p":1},"candidatos":[]}\n');
  escribir(join(m, 'diseno', 'fixtures', 'a.json'), '{"a":1}');
  escribir(join(m, 'diseno', 'fixtures', 'b.json'), '[1,2]');
  for (const e of EJEMPLOS) escribir(join(m, 'diseno', 'ejemplos', e), `ejemplo ${e}\n`);
  for (const [, origen] of FIXTURES_PRO) {
    if (!sinPro.includes(origen)) escribir(join(m, 'diseno', 'fixtures-pro', origen), `{"de":"${origen}"}`);
  }
  const config = { vivo: { activo: true } };
  if (decision !== null) config.decision = decision;
  config[BLOQUE] = { tema: SECRETO, otro: { clave: SECRETO } };
  escribir(join(m, 'config.json'), JSON.stringify(config, null, 2));
  const raiz = join(BASE, nombre, 'radar-web');
  mkdirSync(join(raiz, 'lib'), { recursive: true });
  return { m, raiz };
}

function capturar() {
  const lineas = [];
  return { lineas, salida: { log: (t) => lineas.push(String(t)), error: (t) => lineas.push(String(t)) } };
}

test('copia byte a byte, con los nombres de la tabla de T1, y solo escribe lo que cambió', async () => {
  const { m, raiz } = monitorFalso('copia');
  const c = capturar();
  assert.equal(await principal(['--monitor', m, '--raiz', raiz], c.salida), 0);
  assert.deepEqual(readFileSync(join(raiz, 'web', 'modelo.js')), readFileSync(join(m, 'web', 'v2', 'modelo.js')));
  assert.deepEqual(readFileSync(join(raiz, 'web', 'lapsos.js')), readFileSync(join(m, 'web', 'v3', 'lapsos.js')));
  assert.deepEqual(readFileSync(join(raiz, 'pruebas', 'datos', 'lapsos', 'estado-lapsos.json')), readFileSync(join(m, 'pruebas', 'datos', 'estado-lapsos.json')));
  assert.equal(readFileSync(join(raiz, 'pruebas', 'datos', 'fixtures', 'b.json'), 'utf8'), '[1,2]');
  assert.equal(readFileSync(join(raiz, 'pruebas', 'datos', 'ejemplos', 'vivo.txt'), 'utf8'), 'ejemplo vivo.txt\n');
  assert.equal(readFileSync(join(raiz, 'pruebas', 'datos', 'fixtures-pro', 'gt_trades.json'), 'utf8'), '{"de":"07b_gt_trades_trend.body"}');
  assert.equal(readFileSync(join(raiz, 'pruebas', 'datos', 'fixtures-pro', 'jup_price_b.json'), 'utf8'), '{"de":"13_jup_price2.body"}');
  assert.equal(FIXTURES_PRO.length, 14);
  const d = capturar();
  assert.equal(await principal(['--monitor', m, '--raiz', raiz], d.salida), 0);
  assert.match(d.lineas.join('\n'), /0 copiados, 22 sin cambios/);    // 1 + 2 (lapsos) + 2 + 3 + 14
  assert.ok(!existsSync(join(raiz, 'lib', 'decision.json')));          // sin --decision no se toca
});

test('si falta un fixture de Radar Pro se usa el de P0-9 (pruebas/p0-fixtures); si tampoco está, sale con 1', async () => {
  const { m, raiz } = monitorFalso('p0', { sinPro: ['01_jup_trending.body', '10_cg_bitcoin.body'] });
  escribir(join(raiz, 'pruebas', 'p0-fixtures', 'jup_toptrending_1h.json'), '{"de":"p0"}');
  const c = capturar();
  assert.equal(await principal(['--monitor', m, '--raiz', raiz], c.salida), 1);
  assert.equal(readFileSync(join(raiz, 'pruebas', 'datos', 'fixtures-pro', 'jup_toptrending_1h.json'), 'utf8'), '{"de":"p0"}');
  assert.match(c.lineas.join('\n'), /falta en el monitor: .*10_cg_bitcoin\.body/);
});

test('--verificar: 0 si todo coincide; 1 si una copia difiere o falta', async () => {
  const { m, raiz } = monitorFalso('verificar');
  await principal(['--monitor', m, '--raiz', raiz], capturar().salida);
  assert.equal(await principal(['--verificar', '--monitor', m, '--raiz', raiz], capturar().salida), 0);
  escribir(join(raiz, 'web', 'modelo.js'), '// cambiado a mano\n');
  const c = capturar();
  assert.equal(await principal(['--verificar', '--monitor', m, '--raiz', raiz], c.salida), 1);
  assert.match(c.lineas.join('\n'), /difiere del original: .*modelo\.js/);
  escribir(join(raiz, 'web', 'lapsos.js'), '// lapsos cambiado a mano\n');
  const l = capturar();
  assert.equal(await principal(['--verificar', '--monitor', m, '--raiz', raiz], l.salida), 1);
  assert.match(l.lineas.join('\n'), /difiere del original: .*lapsos\.js/);
  await principal(['--monitor', m, '--raiz', raiz], capturar().salida);
  assert.equal(await principal(['--verificar', '--monitor', m, '--raiz', raiz], capturar().salida), 0);
  assert.equal(await principal(['--verificar', '--monitor', join(BASE, 'no-existe'), '--raiz', raiz], capturar().salida), 1);
  assert.equal(await principal(['--verificar', '--decision'], capturar().salida), 2);
  assert.equal(await principal(['--otra'], capturar().salida), 2);
});

test('--decision: escribe solo el bloque «decision»; el bloque de avisos nunca sale', async () => {
  const { m, raiz } = monitorFalso('decision');
  const c = capturar();
  assert.equal(await principal(['--decision', '--monitor', m, '--raiz', raiz], c.salida), 0);
  const texto = readFileSync(join(raiz, 'lib', 'decision.json'), 'utf8');
  assert.equal(texto, '{\n  "monto_aviso": 25,\n  "app_aviso": "fomo"\n}\n');
  assert.ok(!texto.includes(SECRETO) && !texto.includes(BLOQUE));
  assert.ok(!c.lineas.join('\n').includes(SECRETO) && !c.lineas.join('\n').includes(BLOQUE));
  // --verificar compara la copia y solo avisa si ya no coincide (sin mostrar nada del config)
  await principal(['--monitor', m, '--raiz', raiz], capturar().salida);
  escribir(join(raiz, 'lib', 'decision.json'), '{"monto_aviso": 1}\n');
  const v = capturar();
  assert.equal(await principal(['--verificar', '--monitor', m, '--raiz', raiz], v.salida), 0);
  assert.match(v.lineas.join('\n'), /aviso: lib\/decision\.json no coincide/);
  assert.ok(!v.lineas.join('\n').includes(SECRETO));
  // también desde la línea de órdenes
  const r = spawnSync(process.execPath, [SCRIPT, '--decision', '--monitor', m, '--raiz', raiz], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.ok(!(r.stdout + r.stderr).includes(SECRETO));
  assert.equal(readFileSync(join(raiz, 'lib', 'decision.json'), 'utf8'), texto);
});

test('--decision sin bloque «decision», con un bloque que no es un objeto o con un JSON roto: no escribe nada', async () => {
  const sin = monitorFalso('sin-bloque-decision', { decision: null });
  const c = capturar();
  assert.equal(await principal(['--decision', '--monitor', sin.m, '--raiz', sin.raiz], c.salida), 0);
  assert.ok(!existsSync(join(sin.raiz, 'lib', 'decision.json')));
  assert.match(c.lineas.join('\n'), /no tiene bloque «decision»; no escribo nada/);

  const lista = monitorFalso('decision-lista', { decision: [1, 2] });
  assert.equal(await principal(['--decision', '--monitor', lista.m, '--raiz', lista.raiz], capturar().salida), 1);
  assert.ok(!existsSync(join(lista.raiz, 'lib', 'decision.json')));

  const roto = monitorFalso('json-roto');
  escribir(join(roto.m, 'config.json'), `{"decision": {"monto_aviso": 1}, "${BLOQUE}": {"tema": "${SECRETO}"}, ]`);
  const r = capturar();
  assert.equal(await principal(['--decision', '--monitor', roto.m, '--raiz', roto.raiz], r.salida), 1);
  assert.ok(!r.lineas.join('\n').includes(SECRETO), 'el error no cita el archivo');
  assert.ok(!existsSync(join(roto.raiz, 'lib', 'decision.json')));

  const nada = monitorFalso('sin-config');
  escribir(join(nada.m, 'config.json'), '');
  assert.equal(await principal(['--decision', '--monitor', join(BASE, 'no-existe'), '--raiz', nada.raiz], capturar().salida), 1);
});
