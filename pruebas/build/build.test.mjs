// P7 · Build (§7.1 y §11.5 de spec-radar-pro.md): hashes, importaciones reescritas que resuelven, VERSION y SERIE
// en sw.js, la meta radar-version, VERSION distinta al cambiar una cadencia, version.json válido, vercel.json con
// los rewrites, sitemap con fecha y v1/ presente. Construye árboles de ejemplo en una carpeta temporal; al final
// revisa también el dist/ real si ya existe (en CI, npm run test:build va después de node scripts/build.mjs).
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { CADENCIAS, construir, hash10, importaciones, jsonCanonico } from '../../scripts/build.mjs';
import { CSP } from '../../scripts/revisar.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const AHORA = Date.UTC(2026, 10, 20, 18, 0, 0, 123); // 20-11-2026 18:00:00.123 UTC
const temporales = [];
after(() => Promise.all(temporales.map((d) => rm(d, { recursive: true, force: true }))));

const P0 = {
  cotizar_directo: true, jup_expone_cupo: null, binance_ventanas: true, binance_data_cors: false,
  gt_m15_en_listas: true, gt_velas_15m: true, jup_api_cors: true, binance_faltan: [], detalles: { x: 1 },
};
const CONFIG = { cadencias: { precios_s: 5, estado_s: 30, version_s: 600 }, capacidades: { jup_base: 'lite' }, minima_serie: 0, avisos: [] };

async function base() {
  return {
    'web/index.html': ['<!doctype html>', '<html lang="es">', '<head>', '<meta charset="utf-8">',
      '<title>Radar</title>', '<link rel="canonical" href="https://radar-memecoins.vercel.app/">',
      '<link rel="manifest" href="manifest.webmanifest">', '<link rel="stylesheet" href="estilos.css">',
      '<link rel="modulepreload" href="/modelo.js">', '</head>', '<body>',
      '<script type="module" src="app.js"></script>', '</body>', '</html>', ''].join('\n'),
    'web/404.html': '<!doctype html><html><head><link rel="stylesheet" href="/estilos.css"></head><body>404</body></html>\n',
    'web/app.js': ["import * as modelo from './modelo.js';", "import { conectar } from './fuente.js';",
      "// import('./nada.js') en un comentario no cuenta", 'const texto = "import x from \'./falso.js\'";',
      'console.log(modelo, conectar, texto, import.meta.url);', ''].join('\n'),
    'web/fuente.js': ["import { construirEnt } from './nucleo/ent.js';", "export { normalizarX } from './nucleo/redes.js';",
      'export function conectar() { return construirEnt(); }', ''].join('\n'),
    'web/modelo.js': 'export const CONFIG = { a: 1 };\n',
    'web/nucleo/ent.js': ["import { normalizarX } from './redes.js';",
      "export const construirEnt = () => normalizarX('x') + `plantilla ${1 + 2} con / y 'comillas'` + /\\/'/.source;", ''].join('\n'),
    'web/nucleo/redes.js': "export const normalizarX = (v) => (/^https?:\\/\\/x\\.com\\//.test(v) ? v : null);\n",
    'web/estilos.css': 'body{margin:0}\n',
    'web/sw.js': await readFile(path.join(RAIZ, 'web', 'sw.js'), 'utf8'),
    'web/sitemap.xml': '<urlset><url><loc>https://radar-memecoins.vercel.app/</loc><lastmod>__FECHA__</lastmod></url></urlset>\n',
    'web/robots.txt': 'User-agent: *\n',
    'web/manifest.webmanifest': '{"id":"/"}\n',
    'web/google7a5a7a2012528fae.html': await readFile(path.join(RAIZ, 'web', 'google7a5a7a2012528fae.html')),
    'web/iconos/icono-192.png': 'png',
    'web/fuentes/inter-v20.woff2': 'woff2',
    'web/fuentes/OFL-Inter.txt': 'licencia',
    'web/v1/index.html': '<!doctype html><link rel="stylesheet" href="/v1/estilos.css"><script src="/v1/app.js" defer></script>\n',
    'web/v1/app.js': 'console.log("v1");\n',
    'web/v1/estilos.css': 'p{}\n',
    'web/demo/estado.json': '{"candidatos":[]}\n',
    'config/cadencias.json': JSON.stringify(CONFIG, null, 2),
    'pruebas/p0.json': JSON.stringify(P0, null, 2),
  };
}

async function arbol(cambios = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'radar-build-'));
  temporales.push(dir);
  const archivos = { ...(await base()), ...cambios };
  for (const [rel, contenido] of Object.entries(archivos)) {
    if (contenido === null) continue;
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), contenido);
  }
  return dir;
}

const construirEn = (dir, opciones = {}) => construir({ raiz: dir, ahora: AHORA, avisar: null, ...opciones });
const leer = (dir, rel) => readFile(path.join(dir, 'dist', rel), 'utf8');

describe('módulos con hash', () => {
  test('cada módulo y la hoja de estilos van a assets/ con el hash de su contenido', async () => {
    const dir = await arbol();
    const r = await construirEn(dir);
    assert.deepEqual(Object.keys(r.nombres).sort(), ['app.js', 'estilos.css', 'fuente.js', 'modelo.js', 'nucleo/ent.js', 'nucleo/redes.js']);
    assert.match(r.nombres['nucleo/ent.js'], /^nucleo\.ent\.[0-9a-f]{10}\.js$/);
    assert.match(r.nombres['estilos.css'], /^estilos\.[0-9a-f]{10}\.css$/);
    for (const nombre of Object.values(r.nombres)) {
      const datos = await readFile(path.join(dir, 'dist', 'assets', nombre));
      assert.equal(nombre.split('.').at(-2), hash10(datos), `${nombre}: el hash es el de su contenido`);
    }
    // Los originales sin hash no se publican.
    const raizDist = await readdir(path.join(dir, 'dist'));
    for (const fuera of ['app.js', 'fuente.js', 'modelo.js', 'estilos.css', 'nucleo']) assert.ok(!raizDist.includes(fuera), fuera);
  });

  test('las importaciones se reescriben a los nombres con hash y todas resuelven', async () => {
    const dir = await arbol();
    const r = await construirEn(dir);
    const assets = await readdir(path.join(dir, 'dist', 'assets'));
    for (const nombre of assets.filter((n) => n.endsWith('.js'))) {
      const codigo = await readFile(path.join(dir, 'dist', 'assets', nombre), 'utf8');
      for (const imp of importaciones(codigo, nombre)) {
        assert.match(imp.especificador, /^\.\/[\w.]+\.[0-9a-f]{10}\.js$/, `${nombre} importa ${imp.especificador}`);
        assert.ok(assets.includes(imp.especificador.slice(2)), `${nombre}: ${imp.especificador} existe`);
      }
    }
    const app = await leer(dir, `assets/${r.nombres['app.js']}`);
    assert.ok(app.includes(`from './${r.nombres['fuente.js']}'`));
    assert.ok(app.includes(`from './${r.nombres['modelo.js']}'`));
    assert.ok(app.includes('"import x from \'./falso.js\'"'), 'el texto de una cadena no se toca');
    assert.ok(app.includes("import('./nada.js') en un comentario"), 'los comentarios no se tocan');
    const fuente = await leer(dir, `assets/${r.nombres['fuente.js']}`);
    assert.ok(fuente.includes(`from './${r.nombres['nucleo/redes.js']}'`), 'export … from también se reescribe');
  });

  test('las hojas van primero: cambiar un módulo del núcleo cambia el hash de todos los que lo importan', async () => {
    const a = await construirEn(await arbol());
    const b = await construirEn(await arbol({ 'web/nucleo/redes.js': 'export const normalizarX = (v) => v;\n' }));
    for (const rel of ['nucleo/redes.js', 'nucleo/ent.js', 'fuente.js', 'app.js']) assert.notEqual(a.nombres[rel], b.nombres[rel], rel);
    for (const rel of ['modelo.js', 'estilos.css']) assert.equal(a.nombres[rel], b.nombres[rel], rel);
    assert.notEqual(a.version, b.version);
  });

  test('analizador: import estático, export … from, import.meta y nada de lo que hay en textos o comentarios', () => {
    const codigo = [
      "import a from './a.js';", "import { b,\n  c } from './b.js';", "import './c.js';", "import * as d from './d.js';",
      "export * from './e.js';", "export { f } from './f.js';", "export { g };", 'const g = 1;',
      "const s = 'import x from \"./no.js\"';", "// import y from './no2.js'", '/* export * from "./no3.js" */',
      'const t = `${import.meta.url} import z from "./no4.js"`;', 'const r = /import\\(/g;', 'const o = { import: 1 };',
    ].join('\n');
    assert.deepEqual(importaciones(codigo).map((i) => i.especificador), ['./a.js', './b.js', './c.js', './d.js', './e.js', './f.js']);
    assert.throws(() => importaciones("const m = await import('./x.js');"), /dinámico/);
  });
});

describe('VERSION, SERIE y version.json', () => {
  test('sw.js, la meta de index.html y version.json llevan la VERSION y la SERIE', async () => {
    const dir = await arbol();
    const r = await construirEn(dir);
    assert.match(r.version, /^radar-[0-9a-f]{10}$/);
    assert.equal(r.serie, Math.floor(AHORA / 1000));
    const sw = await leer(dir, 'sw.js');
    assert.ok(sw.includes(`const VERSION = '${r.version}';`));
    assert.ok(sw.includes(`const SERIE = ${r.serie};`));
    assert.ok(!sw.includes("'radar-dev'") && !sw.includes('const SERIE = 0;') && !sw.includes('const ACTIVOS = [];'));
    const activos = JSON.parse(/const ACTIVOS = (\[.*\]);/.exec(sw)[1]);
    assert.ok(activos.includes(`/assets/${r.nombres['app.js']}`) && activos.includes(`/assets/${r.nombres['nucleo/ent.js']}`));
    assert.ok(activos.includes('/iconos/icono-192.png'));
    assert.ok(activos.includes('/fuentes/inter-v20.woff2'), 'la letra va a la caché de la PWA (D15)');
    assert.ok(!activos.some((a) => a.endsWith('.txt')), 'las licencias no');
    const html = await leer(dir, 'index.html');
    assert.ok(html.includes(`<meta name="radar-version" content="${r.version}" data-serie="${r.serie}">`));
    assert.equal(html.match(/name="radar-version"/g).length, 1);

    const v = JSON.parse(await leer(dir, 'version.json'));
    assert.deepEqual(Object.keys(v), ['version', 'serie', 'minima_serie', 'fecha', 'cadencias', 'capacidades', 'avisos']);
    assert.equal(v.version, r.version);
    assert.equal(v.serie, r.serie);
    assert.equal(v.minima_serie, 0);
    assert.equal(v.fecha, '2026-11-20T18:00:00Z');
    assert.deepEqual(v.cadencias, CONFIG.cadencias);
    assert.deepEqual(v.capacidades, {
      cotizar_directo: true, jup_expone_cupo: false, binance_ventanas: true, binance_data_cors: false,
      gt_m15_en_listas: true, gt_velas_15m: true, jup_api_cors: true, jup_base: 'lite',
    }, 'null cuenta como false; binance_faltan y detalles no son capacidades');
    assert.deepEqual(v.avisos, []);
  });

  test('una meta radar-version que ya esté en index.html se sustituye (no se duplica)', async () => {
    const b = await base();
    const dir = await arbol({ 'web/index.html': b['web/index.html'].replace('<title>', '<meta name="radar-version" content="radar-dev" data-serie="0">\n<title>') });
    const r = await construirEn(dir);
    const html = await leer(dir, 'index.html');
    assert.equal(html.match(/name="radar-version"/g).length, 1);
    assert.ok(html.includes(`content="${r.version}" data-serie="${r.serie}"`));
  });

  test('cambiar una cadencia o p0.json cambia la VERSION; volver a construir lo mismo, no (solo la SERIE)', async () => {
    const a = await construirEn(await arbol());
    const otraHora = await construirEn(await arbol(), { ahora: AHORA + 3_600_000 });
    assert.equal(otraHora.version, a.version, 'la SERIE no entra en el hash');
    assert.equal(otraHora.serie, a.serie + 3600);
    const cadencia = await construirEn(await arbol({ 'config/cadencias.json': JSON.stringify({ ...CONFIG, cadencias: { ...CONFIG.cadencias, estado_s: 60 } }) }));
    assert.notEqual(cadencia.version, a.version);
    const p0 = await construirEn(await arbol({ 'pruebas/p0.json': JSON.stringify({ ...P0, binance_data_cors: true }) }));
    assert.notEqual(p0.version, a.version);
    // El JSON canónico no depende del orden de las claves ni de los espacios.
    const reordenado = { avisos: [], minima_serie: 0, capacidades: { jup_base: 'lite' }, cadencias: { version_s: 600, estado_s: 30, precios_s: 5 } };
    const mismo = await construirEn(await arbol({ 'config/cadencias.json': JSON.stringify(reordenado) }));
    assert.equal(mismo.version, a.version);
  });

  test('las capacidades de config/cadencias.json mandan sobre p0.json (jup_base y los interruptores)', async () => {
    const config = { ...CONFIG, capacidades: { jup_base: 'api', cotizar_directo: false } };
    const dir = await arbol({ 'config/cadencias.json': JSON.stringify(config) });
    await construirEn(dir);
    const v = JSON.parse(await leer(dir, 'version.json'));
    assert.equal(v.capacidades.jup_base, 'api');
    assert.equal(v.capacidades.cotizar_directo, false);
  });

  test('minima_serie y avisos salen de config/cadencias.json', async () => {
    const config = { ...CONFIG, minima_serie: 1793000000, avisos: ['Radar en modo ahorro'] };
    const dir = await arbol({ 'config/cadencias.json': JSON.stringify(config) });
    await construirEn(dir);
    const v = JSON.parse(await leer(dir, 'version.json'));
    assert.equal(v.minima_serie, 1793000000);
    assert.deepEqual(v.avisos, ['Radar en modo ahorro']);
  });

  test('jsonCanonico ordena las claves y no deja espacios', () => {
    assert.equal(jsonCanonico({ b: 1, a: [{ d: 2, c: null }] }), '{"a":[{"c":null,"d":2}],"b":1}');
  });
});

describe('HTML, copias y sitemap', () => {
  test('index.html y 404.html enlazan los nombres con hash; lo externo no se toca', async () => {
    const dir = await arbol();
    const r = await construirEn(dir);
    const html = await leer(dir, 'index.html');
    assert.ok(html.includes(`<script type="module" src="/assets/${r.nombres['app.js']}">`));
    assert.ok(html.includes(`href="/assets/${r.nombres['estilos.css']}"`));
    assert.ok(html.includes(`href="/assets/${r.nombres['modelo.js']}"`), 'modulepreload');
    assert.ok(html.includes('href="https://radar-memecoins.vercel.app/"') && html.includes('href="manifest.webmanifest"'));
    assert.ok((await leer(dir, '404.html')).includes(`href="/assets/${r.nombres['estilos.css']}"`));
  });

  test('v1/, demo/ y la verificación de Search Console salen tal cual', async () => {
    const dir = await arbol();
    await construirEn(dir);
    const b = await base();
    for (const rel of ['web/v1/index.html', 'web/v1/app.js', 'web/v1/estilos.css', 'web/demo/estado.json']) {
      assert.equal(await leer(dir, rel.slice(4)), b[rel], rel);
    }
    const g = await readFile(path.join(dir, 'dist', 'google7a5a7a2012528fae.html'));
    assert.ok(g.equals(b['web/google7a5a7a2012528fae.html']), 'verificación byte a byte');
  });

  test('sitemap.xml con la fecha del despliegue', async () => {
    const dir = await arbol();
    await construirEn(dir);
    assert.ok((await leer(dir, 'sitemap.xml')).includes('<lastmod>2026-11-20</lastmod>'));
  });
});

describe('el build falla cuando debe', () => {
  const casos = [
    ['import() dinámico', { 'web/app.js': "const m = await import('./modelo.js');\n" }, /dinámico/],
    ['importación de un paquete', { 'web/app.js': "import x from 'react';\n" }, /relativas/],
    ['importación fuera de web/', { 'web/nucleo/ent.js': "import x from '../../lib/util.js';\n" }, /no es un módulo/],
    ['ciclo', { 'web/nucleo/redes.js': "import { construirEnt } from './ent.js';\nexport const normalizarX = () => construirEnt;\n" }, /ciclo/],
    ['sin verificación de Search Console', { 'web/google7a5a7a2012528fae.html': null }, /Search Console/],
    ['index.html sin app.js', { 'web/index.html': '<!doctype html><html><head><link rel="stylesheet" href="estilos.css"></head><body></body></html>' }, /no enlaza app\.js/],
    ['sw.js sin las marcas', { 'web/sw.js': 'self.addEventListener("fetch", () => {});\n' }, /sw\.js debe tener/],
    ['cadencia en 0', { 'config/cadencias.json': JSON.stringify({ ...CONFIG, cadencias: { estado_s: 0 } }) }, /estado_s/],
    ['jup_base desconocida', { 'config/cadencias.json': JSON.stringify({ ...CONFIG, capacidades: { jup_base: 'otra' } }) }, /jup_base/],
    ['capacidad desconocida', { 'config/cadencias.json': JSON.stringify({ ...CONFIG, capacidades: { inventada: true } }) }, /desconocida/],
    ['minima_serie mayor que la serie', { 'config/cadencias.json': JSON.stringify({ ...CONFIG, minima_serie: Math.floor(AHORA / 1000) + 1 }) }, /minima_serie/],
    ['aviso demasiado largo', { 'config/cadencias.json': JSON.stringify({ ...CONFIG, avisos: ['x'.repeat(121)] }) }, /avisos/],
    ['sin cadencias.json', { 'config/cadencias.json': null }, /cadencias\.json/],
  ];
  for (const [nombre, cambios, error] of casos) {
    test(nombre, async () => {
      await assert.rejects(construirEn(await arbol(cambios)), error);
    });
  }

  test('sin web/v1/ solo avisa', async () => {
    const avisos = [];
    const r = await construirEn(await arbol({ 'web/v1/index.html': null }), { avisar: (t) => avisos.push(t) });
    assert.ok(r.avisos.some((a) => a.includes('v1')));
    assert.equal(avisos.length, r.avisos.length);
  });
});

describe('configuración del repo', () => {
  test('vercel.json: rewrites, funciones, CSP y cabeceras de caché (§8.2)', async () => {
    const v = JSON.parse(await readFile(path.join(RAIZ, 'vercel.json'), 'utf8'));
    assert.equal(v.buildCommand, 'node scripts/build.mjs');
    assert.equal(v.outputDirectory, 'dist');
    assert.deepEqual(v.regions, ['gru1']);
    assert.deepEqual(Object.keys(v.functions), ['api/*.js']);
    assert.equal(v.functions['api/*.js'].maxDuration, 10);
    assert.deepEqual(v.rewrites, [{
      source: '/api/:ruta(estado|precios|moneda|pool|velas|seguidas|buscar|venta|grandes|hora|salud|seguir)',
      destination: '/api/radar?ruta=:ruta',
    }]);
    const regla = (source) => v.headers.find((h) => h.source === source)?.headers ?? [];
    const valor = (source, key) => regla(source).find((h) => h.key === key)?.value;
    assert.equal(valor('/(.*)', 'Content-Security-Policy'), CSP);
    // D15 de la v3: la letra va en /fuentes/, así que la CSP no deja pedir nada a Google Fonts.
    assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(CSP), 'sin Google Fonts');
    assert.ok(CSP.includes("style-src 'self';") && CSP.includes("font-src 'self';"));
    assert.ok(CSP.endsWith('; upgrade-insecure-requests'));
    assert.equal(valor('/(.*)', 'Referrer-Policy'), 'no-referrer');
    assert.equal(valor('/(.*)', 'Strict-Transport-Security'), 'max-age=63072000; includeSubDomains');
    assert.equal(valor('/(.*)', 'X-Content-Type-Options'), 'nosniff');
    assert.equal(valor('/(.*)', 'X-Frame-Options'), 'DENY');
    assert.equal(valor('/(.*)', 'Cross-Origin-Opener-Policy'), 'same-origin');
    assert.equal(valor('/(assets|fuentes)/(.*)', 'Cache-Control'), 'public, max-age=31536000, immutable');
    assert.equal(valor('/(sw.js|version.json)', 'Cache-Control'), 'public, max-age=0, must-revalidate');
    assert.equal(valor('/v1/(.*)', 'X-Robots-Tag'), 'noindex');
    assert.equal(valor('/api/(.*)', 'X-Robots-Tag'), 'noindex');
    assert.equal(v.crons, undefined);
  });

  test('vercel.json: includeFiles cubre todo lo que las funciones leen con fs (new URL(literal, import.meta.url))', async () => {
    const v = JSON.parse(await readFile(path.join(RAIZ, 'vercel.json'), 'utf8'));
    const patron = v.functions['api/*.js'].includeFiles;
    assert.equal(typeof patron, 'string');
    // Glob de Vercel con llaves de un nivel, ** y *.
    const llaves = /^\{(.*)\}$/.exec(patron);
    const partes = llaves ? llaves[1].split(',') : [patron];
    const escapar = (t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    const res = partes.map((g) => new RegExp(`^${g.split('**').map((a) => a.split('*').map(escapar).join('[^/]*')).join('.*')}$`));
    const cubre = (rel) => res.some((re) => re.test(rel));
    assert.ok(cubre('dist/version.json') && cubre('lib/grandes.json') && !cubre('lib/sub/x.json') && !cubre('web/app.js'));
    const leidos = [];
    for (const carpeta of ['api', 'lib', 'lib/rutas']) {
      for (const n of (await readdir(path.join(RAIZ, carpeta))).filter((x) => x.endsWith('.js'))) {
        const codigo = await readFile(path.join(RAIZ, carpeta, n), 'utf8');
        for (const m of codigo.matchAll(/new URL\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*\)/g)) {
          leidos.push(path.posix.normalize(path.posix.join(carpeta, m[2])));
        }
      }
    }
    assert.ok(leidos.length >= 20, `se encontraron ${leidos.length} lecturas`);
    for (const rel of ['lib/decision.json', 'pruebas/p0.json', 'dist/version.json', 'lib/grandes.json']) assert.ok(leidos.includes(rel), rel);
    for (const rel of leidos) assert.ok(cubre(rel), `${rel} no está en includeFiles de vercel.json`);
  });

  test('config/cadencias.json trae las 14 cadencias de §7.1, jup_base «lite» y minima_serie 0', async () => {
    const c = JSON.parse(await readFile(path.join(RAIZ, 'config', 'cadencias.json'), 'utf8'));
    assert.deepEqual(Object.keys(c.cadencias).sort(), [...CADENCIAS].sort());
    assert.deepEqual(c.cadencias, {
      precios_s: 5, precios_reposo_s: 30, respaldo_s: 6, estado_s: 30, estado_rapido_s: 15, estado_reposo_s: 60,
      venta_s: 45, ficha_s: 30, seguidas_s: 60, grandes_s: 3, velas_estrellas_s: 120, pausa_min: 12, pausa_larga_min: 60, version_s: 600,
    });
    assert.equal(c.capacidades.jup_base, 'lite');
    assert.equal(c.minima_serie, 0);
  });

  test('.vercelignore saca api/estado.js y api/moneda.js del despliegue (F0-9 por defecto), sin borrarlos', async () => {
    const lineas = (await readFile(path.join(RAIZ, '.vercelignore'), 'utf8')).split('\n').map((l) => l.trim());
    assert.ok(lineas.includes('api/estado.js') && lineas.includes('api/moneda.js'));
    await readFile(path.join(RAIZ, 'api', 'estado.js'));
    await readFile(path.join(RAIZ, 'api', 'moneda.js'));
  });

  test('package.json: scripts, engines y solo sharp 0.35.5', async () => {
    const p = JSON.parse(await readFile(path.join(RAIZ, 'package.json'), 'utf8'));
    assert.deepEqual(p.scripts, {
      build: 'node scripts/build.mjs', dev: 'node scripts/build.mjs && node scripts/servidor-local.mjs',
      test: 'node scripts/pruebas.mjs', 'test:build': 'node scripts/pruebas.mjs build', revisar: 'node scripts/revisar.mjs', p0: 'node scripts/p0.mjs',
    });
    assert.deepEqual(p.engines, { node: '24.x' });
    assert.deepEqual(p.dependencies, { sharp: '0.35.5' });
    assert.equal(p.devDependencies, undefined);
  });

  test('robots.txt y sitemap.xml (§9)', async () => {
    const robots = await readFile(path.join(RAIZ, 'web', 'robots.txt'), 'utf8');
    for (const linea of ['User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /v1/', 'Sitemap: https://radar-memecoins.vercel.app/sitemap.xml']) {
      assert.ok(robots.split('\n').includes(linea), linea);
    }
    const mapa = await readFile(path.join(RAIZ, 'web', 'sitemap.xml'), 'utf8');
    assert.equal(mapa.match(/<loc>/g).length, 1);
    assert.ok(mapa.includes('<loc>https://radar-memecoins.vercel.app/</loc>') && mapa.includes('__FECHA__'));
  });
});

describe('dist/ real', async () => {
  let v = null;
  try { v = JSON.parse(await readFile(path.join(RAIZ, 'dist', 'version.json'), 'utf8')); } catch { /* sin build */ }
  test('version.json, sw.js e index.html del último build', { skip: v ? false : 'no hay dist/version.json: ejecuta antes node scripts/build.mjs' }, async () => {
    assert.match(v.version, /^radar-[0-9a-f]{10}$/);
    assert.ok(Number.isInteger(v.serie) && v.serie > 1_700_000_000);
    assert.ok(Number.isInteger(v.minima_serie) && v.minima_serie <= v.serie);
    assert.ok(v.capacidades.jup_base === 'lite' || v.capacidades.jup_base === 'api');
    const sw = await readFile(path.join(RAIZ, 'dist', 'sw.js'), 'utf8');
    assert.ok(sw.includes(`const VERSION = '${v.version}';`) && sw.includes(`const SERIE = ${v.serie};`));
    const activos = JSON.parse(/const ACTIVOS = (\[.*\]);/.exec(sw)[1]);
    for (const letra of ['/fuentes/inter-v20.woff2', '/fuentes/jetbrains-mono-v24.woff2']) assert.ok(activos.includes(letra), letra);
    const html = await readFile(path.join(RAIZ, 'dist', 'index.html'), 'utf8');
    assert.ok(html.includes(`<meta name="radar-version" content="${v.version}" data-serie="${v.serie}">`));
    assert.match(html, /src="\/assets\/app\.[0-9a-f]{10}\.js"/);
    assert.match(html, /href="\/assets\/estilos\.[0-9a-f]{10}\.css"/);
    const g = await readFile(path.join(RAIZ, 'dist', 'google7a5a7a2012528fae.html'));
    assert.ok(g.equals(await readFile(path.join(RAIZ, 'web', 'google7a5a7a2012528fae.html'))));
    assert.ok(!(await readFile(path.join(RAIZ, 'dist', 'sitemap.xml'), 'utf8')).includes('__FECHA__'));
  });
});
