// P6 y P23 · scripts/revisar.mjs (§8.8 de spec-radar-pro.md) sobre árboles de ejemplo en una carpeta temporal:
// cada regla salta cuando debe y no salta con lo que es válido, nunca imprime lo que parece un secreto, y
// --local encuentra el valor del bloque de avisos de un config.json falso (con un tema inventado) sin mostrarlo.
// Los textos que harían saltar las reglas en este mismo archivo se arman por partes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { CSP, revisar } from '../../scripts/revisar.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const SCRIPT = path.join(RAIZ, 'scripts', 'revisar.mjs');
const j = (...p) => p.join('');
const AVISOS = j('nt', 'fy');
const BLOQUE = j('notifi', 'caciones');
const TOKEN = j('gh', 'p_', 'A1b2C3d4'.repeat(4), 'zz99');
const TEMA = j('tema-', 'inventado-', 'k3P9x');
const SOL = j('So', '1'.repeat(40), '2');
const temporales = [];
after(() => Promise.all(temporales.map((d) => rm(d, { recursive: true, force: true }))));

async function limpio() {
  return {
    'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: CSP }] }] }),
    'web/index.html': '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
    'web/google7a5a7a2012528fae.html': 'google-site-verification: google7a5a7a2012528fae.html',
    'web/app.js': [
      "const r = await fetch('/version.json', { cache: 'no-store' });",
      'const enlaces = [`https://pump.fun/coin/${c}`, `https://fomo.family/tokens/solana/${c}`, `https://x.com/search?q=${c}`];',
      "const compartir = 'https://radar-memecoins.vercel.app/#ficha=' + c;",
      "const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');",
      "function ponerLogo(span, meta) { const url = typeof meta.icono === 'string' && meta.icono.startsWith('/api/logo?') ? meta.icono : ''; return url; }",
      '',
    ].join('\n'),
    'web/fuente.js': "export const enlace = (c) => 'https://radar-memecoins.vercel.app/#seguir=' + c;\n",
    'web/directo.js': 'const BASE = { lite: \'https://lite-api.jup.ag\', api: \'https://api.jup.ag\' };\n// Documentación: https://dev.jup.ag/docs (un comentario no cuenta)\n',
    'web/cripto.js': "const B = ['https://api.binance.com', 'https://data-api.binance.vision'];\n",
    'web/nucleo/redes.js': "export const perfil = (u) => `https://x.com/${u}`;\nexport const tg = (n) => 'https://t.me/' + n;\n",
    'web/sw.js': "if (url.hostname === 'fonts.googleapis.com') {}\n",
    'web/demo/estado.json': JSON.stringify({ candidatos: [{ icono: '' }, { icono: '/api/logo?u=a&f=b&i=c' }] }),
    'lib/fuentes.js': [
      "const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';",
      "const ficha = (id) => `https://www.coingecko.com/es/monedas/${id}`;",
      "const ok = (icono) => icono.startsWith('https://');",
      `const SOL = '${SOL}';`,
      '// ----------------------------------------------------------------------------------- separador',
      '',
    ].join('\n'),
    'api/logo.js': "const r = await fetch(origen); const ns = 'https://cualquier.host.example/';\n",
    'LEEME.md': '# Radar\nEl tema de avisos del PC no va aquí.\n',
    'pruebas/datos/fixture.json': JSON.stringify({ hash: 'ab'.repeat(32) }),
    'package-lock.json': JSON.stringify({ integrity: `sha512-${'Q'.repeat(80)}` }),
    '.env.local': `TOKEN=${TOKEN}\nTEMA=${TEMA}\n`,
  };
}

async function arbol(cambios = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'radar-revisar-'));
  temporales.push(dir);
  for (const [rel, contenido] of Object.entries({ ...(await limpio()), ...cambios })) {
    if (contenido === null) continue;
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), contenido);
  }
  return dir;
}

const reglas = (hallazgos) => hallazgos.map((h) => `${h.regla} ${h.archivo.split(':')[0]}`).sort();

test('un árbol limpio no tiene hallazgos (y .env* no se lee)', async () => {
  assert.deepEqual(await revisar(await arbol()), []);
});

describe('regla 1 · URLs de datos', () => {
  const casos = [
    ['host fuera de la lista', { 'lib/x.js': "const u = 'https://api.otra.example/v1';\n" }, ['1 lib/x.js']],
    ['pump.fun en lib/', { 'lib/x.js': 'const u = `https://pump.fun/coin/${c}`;\n' }, ['1 lib/x.js']],
    ['x.com en api/', { 'api/radar.js': "const u = 'https://x.com/search?q=a';\n" }, ['1 api/radar.js']],
    ['subdominio de twitter.com', { 'web/directo.js': "const u = 'https://mobile.twitter.com/a';\n" }, ['1 web/directo.js']],
    ['host que no es literal', { 'lib/x.js': "const u = 'https://' + host + '/a';\nconst v = `https://${host}/b`;\n" }, ['1 lib/x.js', '1 lib/x.js']],
    ['una URL de t.me fuera de redes.js', { 'web/nucleo/otra.js': "export const t = 'https://t.me/a';\n" }, ['1 web/nucleo/otra.js']],
    ['en lib/rutas/', { 'lib/rutas/salud.js': "const u = 'https://example.com';\n" }, ['1 lib/rutas/salud.js']],
  ];
  for (const [nombre, cambios, esperado] of casos) {
    test(nombre, async () => assert.deepEqual(reglas(await revisar(await arbol(cambios))), esperado));
  }
  test('archivos que no son de datos no cuentan (scripts/, app.js tiene su regla)', async () => {
    assert.deepEqual(await revisar(await arbol({ 'scripts/p0.mjs': "const u = 'https://api.otra.example';\n" })), []);
  });
});

describe('regla 2 · web/app.js', () => {
  const casos = [
    ['fetch a la API', "const r = await fetch('/api/estado');\n"],
    ['fetch con plantilla', 'const r = await fetch(`/api/moneda?c=${c}`);\n'],
    ['fetch con variable', 'const r = await window.fetch(url);\n'],
    ['enlace a otro sitio', "const a = 'https://dexscreener.com/solana/x';\n"],
    ['host que no es literal', 'a.href = `https://${nucleo}`;\n'],
  ];
  for (const [nombre, codigo] of casos) {
    test(nombre, async () => assert.deepEqual(reglas(await revisar(await arbol({ 'web/app.js': codigo }))), ['2 web/app.js']));
  }
});

describe('reglas 3 y 4 · API de X y secretos', () => {
  test('la API de X en cualquier archivo', async () => {
    const h = await revisar(await arbol({ 'scripts/x.mjs': `// ${j('https://api.', 'x.com', '/2/tweets')}\n`, 'LEEME.md': j('x.com', '/i/api/graphql') }));
    assert.deepEqual(reglas(h), ['3 LEEME.md', '3 scripts/x.mjs']);
  });

  test('el nombre del servicio de avisos, la clave del bloque y los patrones de claves', async () => {
    const h = await revisar(await arbol({
      'LEEME.md': `Avisos con ${AVISOS.toUpperCase()}.\n`,
      'lib/decision.json': JSON.stringify({ [BLOQUE]: {} }),
      'web/x.css': `/* ${TOKEN} */\n`,
      'pruebas/web/a.test.mjs': `const k = '${j('AK', 'IA', 'ABCDEFGHIJKLMNOP')}';\n`,
      'config/x.yml': `${j('-----', 'BEGIN')} PRIVATE KEY\n`,
    }));
    assert.deepEqual(reglas(h), ['4 LEEME.md', '4 config/x.yml', '4 lib/decision.json', '4 pruebas/web/a.test.mjs', '4 web/x.css']);
  });

  test('cadenas largas: hex de 40 y base64url de 60 saltan; el contrato de SOL, las rayas y pruebas/datos/ no', async () => {
    const h = await revisar(await arbol({
      'lib/a.js': `const k = '${'ab'.repeat(20)}';\n`,
      'web/b.html': `<p>${j('Zq9_', 'x7-K'.repeat(16))}</p>\n`,
      'web/demo/c.json': JSON.stringify({ k: 'cd'.repeat(30) }),
      'pruebas/p0-fixtures/d.json': JSON.stringify({ k: 'ef'.repeat(30) }),
    }));
    assert.deepEqual(reglas(h), ['4 lib/a.js', '4 web/b.html']);
  });

  test('la salida nunca muestra el secreto', async () => {
    const dir = await arbol({ 'lib/c.js': `const t = '${TOKEN}';\n` });
    const r = spawnSync(process.execPath, [SCRIPT, '--raiz', dir], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /regla 4 · lib\/c\.js:1 · token de GitHub/);
    assert.ok(!r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN));
    assert.ok(!r.stdout.includes(TOKEN.slice(4, 20)));
  });
});

describe('reglas 5 a 8', () => {
  test('5 · CSP en una meta o distinta en vercel.json', async () => {
    const h = await revisar(await arbol({
      'web/index.html': '<head><meta http-equiv="Content-Security-Policy" content="default-src *"></head>',
      'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: "default-src 'self'" }] }] }),
    }));
    assert.deepEqual(reglas(h), ['5 vercel.json', '5 web/index.html']);
  });

  test('6 · fetch( en el núcleo (también en redes.js); un comentario no cuenta', async () => {
    const h = await revisar(await arbol({
      'web/nucleo/redes.js': "export const p = (u) => fetch('https://x.com/' + u);\n",
      'web/nucleo/ent.js': '// aquí no hay fetch(…): sin red\nexport const a = 1;\n',
    }));
    assert.deepEqual(reglas(h), ['6 web/nucleo/redes.js']);
  });

  test('7 · falta la verificación de Search Console', async () => {
    assert.deepEqual(reglas(await revisar(await arbol({ 'web/google7a5a7a2012528fae.html': null }))), ['7 web/google7a5a7a2012528fae.html']);
  });

  test('8 · ponerLogo que acepta https y demo con iconos http', async () => {
    const h = await revisar(await arbol({
      'web/app.js': "function ponerLogo(span, meta) {\n  const url = meta.icono.startsWith('https://') ? meta.icono : '';\n  return url;\n}\n",
      'web/demo/estado.json': JSON.stringify({ candidatos: [{ icono: 'https://cdn.example/a.png' }, { otro: { icono: 'http://b' } }] }),
    }));
    assert.deepEqual(reglas(h), ['8 web/app.js', '8 web/demo/estado.json']);
    const detalle = h.find((x) => x.archivo === 'web/demo/estado.json').detalle;
    assert.match(detalle, /^2 iconos/);
  });
});

describe('--local', () => {
  async function local(cambios, config) {
    const dir = await arbol(cambios);
    const monitor = await mkdtemp(path.join(os.tmpdir(), 'radar-monitor-'));
    temporales.push(monitor);
    await mkdir(path.join(monitor, 'nube'), { recursive: true });
    if (config) await writeFile(path.join(monitor, 'config.json'), JSON.stringify(config));
    await writeFile(path.join(monitor, 'nube', 'publicador.py'), 'print("hola")\n');
    return { dir, monitor };
  }
  const correr = (dir, monitor, extra = []) => spawnSync(process.execPath, [SCRIPT, '--local', '--raiz', dir,
    '--config', path.join(monitor, 'config.json'), '--nube', path.join(monitor, 'nube'), ...extra], { encoding: 'utf8' });
  const CONFIG = { decision: { monto: 100 }, [BLOQUE]: { [`${AVISOS}_tema`]: TEMA, corto: 'abc', lista: [j('otro-', 'valor-', 'largo')], activo: true } };

  test('sin el valor en ningún archivo: salida 0', async () => {
    const { dir, monitor } = await local({}, CONFIG);
    const r = correr(dir, monitor);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /sin hallazgos \(2 cadenas/);
    assert.ok(!r.stdout.includes(TEMA));
  });

  test('el valor pegado en un fixture, en lib/ y en monitor/nube/: salida 1, con el archivo y la clave pero nunca el valor', async () => {
    const { dir, monitor } = await local({
      'pruebas/datos/fixtures/x.json': JSON.stringify({ t: TEMA }),
      'lib/decision.json': JSON.stringify({ nota: j('otro-', 'valor-', 'largo') }),
      'web/demo/vivo.txt': `data: ${TEMA}\n`,
    }, CONFIG);
    await writeFile(path.join(monitor, 'nube', 'publicador.py'), `TEMA = "${TEMA}"\n`);
    const r = correr(dir, monitor);
    assert.equal(r.status, 1);
    assert.ok(!r.stdout.includes(TEMA) && !r.stderr.includes(TEMA), 'nunca imprime el valor');
    assert.ok(!r.stdout.includes('otro-valor-largo'));
    for (const esperado of ['radar-web/pruebas/datos/fixtures/x.json', 'radar-web/lib/decision.json', 'radar-web/web/demo/vivo.txt', 'monitor/nube/publicador.py']) {
      assert.ok(r.stdout.includes(esperado), esperado);
    }
    assert.ok(r.stdout.includes(`${BLOQUE}.${AVISOS}_tema`) && r.stdout.includes(`${BLOQUE}.lista[0]`));
    assert.ok(!r.stdout.includes('.env.local'), '.env* no se lee');
  });

  test('sin monitor/config.json (CI u otro PC): salida 0 y lo dice', async () => {
    const { dir, monitor } = await local({}, null);
    const r = correr(dir, monitor);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /no hay monitor\/config\.json/);
  });
});

test('este archivo y revisar.mjs no saltan con sus propias reglas', async () => {
  const dir = await arbol({
    'scripts/revisar.mjs': await readFile(SCRIPT, 'utf8'),
    'pruebas/build/revisar.test.mjs': await readFile(path.join(RAIZ, 'pruebas', 'build', 'revisar.test.mjs'), 'utf8'),
  });
  assert.deepEqual(await revisar(dir), []);
});
