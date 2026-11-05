// Prepara dist/ para Vercel (§7.1 de spec-radar-pro.md). Uso: node scripts/build.mjs (también en npm run dev).
// 1. Copia web/ a dist/. web/v1/, web/demo/ y la verificación de Search Console salen tal cual.
// 2. Módulos ES con hash: todos los .js de web/ y web/nucleo/ (salvo sw.js) van a dist/assets/ con el hash de su
//    contenido en el nombre (nucleo/x.js → nucleo.x.<hash>.js). Primero las hojas: cada módulo se escribe con
//    sus importaciones ya cambiadas a los nombres con hash, así que el hash cubre también lo que importa.
//    Solo se admiten importaciones estáticas relativas entre esos módulos; con cualquier otra, el build falla.
//    estilos.css va igual a assets/estilos.<hash>.css, y el HTML de la raíz se reescribe con los nombres nuevos.
// 3. VERSION (qué es: hash de index.html, los nombres con hash, sw.js, config/cadencias.json y pruebas/p0.json)
//    y SERIE (cuál es más nueva: la hora del build). Van a sw.js, a version.json y a la meta radar-version.
//    sw.js recibe además ACTIVOS: los módulos con hash, las fuentes de web/fuentes/ (*.woff2) y los iconos, que
//    guarda al instalarse para abrir sin conexión con su letra (D15 de spec-diseno-v3.md).
// 4. version.json: cadencias, capacidades (de pruebas/p0.json, con las de config/cadencias.json encima),
//    minima_serie y avisos.
// 5. sitemap.xml con la fecha del despliegue.
// Las pruebas (pruebas/build/) llaman a construir() con otra raíz y otra hora.
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERIFICACION = 'google7a5a7a2012528fae.html';
// Las capacidades que salen de pruebas/p0.json (T0). Un null (no se pudo comprobar) cuenta como false.
export const CAPACIDADES_P0 = ['cotizar_directo', 'jup_expone_cupo', 'binance_ventanas', 'binance_data_cors',
  'gt_m15_en_listas', 'gt_velas_15m', 'jup_api_cors'];
// Las cadencias que conoce fuente.js (§5.2 y §7.1). Una clave desconocida solo avisa: puede ser nueva.
export const CADENCIAS = ['precios_s', 'precios_reposo_s', 'respaldo_s', 'estado_s', 'estado_rapido_s',
  'estado_reposo_s', 'venta_s', 'ficha_s', 'seguidas_s', 'grandes_s', 'velas_estrellas_s', 'pausa_min',
  'pausa_larga_min', 'version_s'];
const MARCAS_SW = { version: "const VERSION = 'radar-dev';", serie: 'const SERIE = 0;', activos: 'const ACTIVOS = [];' };

export const hash10 = (datos) => createHash('sha256').update(datos).digest('hex').slice(0, 10);

// JSON con las claves ordenadas y sin espacios: el mismo objeto da siempre el mismo texto (y el mismo hash).
export function jsonCanonico(valor) {
  if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(',')}]`;
  if (valor && typeof valor === 'object') {
    return `{${Object.keys(valor).sort().map((k) => `${JSON.stringify(k)}:${jsonCanonico(valor[k])}`).join(',')}}`;
  }
  return JSON.stringify(valor === undefined ? null : valor);
}

class ErrorBuild extends Error {}
const fallo = (texto) => { throw new ErrorBuild(texto); };

// ------------------------------------------------------------------ lectura de módulos ES
// Recorre el código por piezas (nombres, cadenas, plantillas, expresiones regulares y signos) saltando los
// comentarios. Basta para encontrar las importaciones sin confundirse con «import» dentro de un texto.
const ANTES_DE_REGEX = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<',
  '>', '~', '^', '=>']);
const PALABRAS_ANTES_DE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await']);

export function piezas(codigo, nombre = 'módulo') {
  const lista = [];
  const plantillas = []; // por cada ${ abierto, cuántas llaves hay abiertas dentro
  const n = codigo.length;
  let i = 0;
  const ultima = () => lista[lista.length - 1];
  const linea = (pos) => codigo.slice(0, pos).split('\n').length;
  const leerPlantilla = (desde) => { // desde = posición tras ` o tras la } que cierra un ${
    let j = desde;
    for (;;) {
      if (j >= n) fallo(`${nombre}: plantilla sin cerrar (línea ${linea(desde)})`);
      if (codigo[j] === '\\') { j += 2; continue; }
      if (codigo[j] === '`') return j + 1;
      if (codigo[j] === '$' && codigo[j + 1] === '{') { plantillas.push(0); return j + 2; }
      j++;
    }
  };
  while (i < n) {
    const c = codigo[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || c === ' ' || c === '﻿') { i++; continue; }
    if (c === '/' && codigo[i + 1] === '/') { const fin = codigo.indexOf('\n', i); i = fin < 0 ? n : fin; continue; }
    if (c === '/' && codigo[i + 1] === '*') {
      const fin = codigo.indexOf('*/', i + 2);
      if (fin < 0) fallo(`${nombre}: comentario sin cerrar (línea ${linea(i)})`);
      i = fin + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && codigo[j] !== c) {
        if (codigo[j] === '\\') j++;
        else if (codigo[j] === '\n') fallo(`${nombre}: cadena sin cerrar (línea ${linea(i)})`);
        j++;
      }
      if (j >= n) fallo(`${nombre}: cadena sin cerrar (línea ${linea(i)})`);
      lista.push({ tipo: 'cadena', valor: codigo.slice(i + 1, j), ini: i + 1, fin: j });
      i = j + 1;
      continue;
    }
    if (c === '`') { const fin = leerPlantilla(i + 1); lista.push({ tipo: 'plantilla', ini: i, fin }); i = fin; continue; }
    if (c === '{') { if (plantillas.length) plantillas[plantillas.length - 1]++; lista.push({ tipo: 'signo', valor: c }); i++; continue; }
    if (c === '}') {
      if (plantillas.length && plantillas[plantillas.length - 1] === 0) {
        plantillas.pop();
        const fin = leerPlantilla(i + 1);
        lista.push({ tipo: 'plantilla', ini: i, fin });
        i = fin;
        continue;
      }
      if (plantillas.length) plantillas[plantillas.length - 1]--;
      lista.push({ tipo: 'signo', valor: c });
      i++;
      continue;
    }
    if (/[\p{L}_$]/u.test(c) || c === '\\') {
      let j = i + 1;
      while (j < n && /[\p{L}\p{N}_$‌‍]/u.test(codigo[j])) j++;
      lista.push({ tipo: 'nombre', valor: codigo.slice(i, j), ini: i });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(codigo[i + 1] || ''))) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(codigo[j])) j++;
      lista.push({ tipo: 'numero' });
      i = j;
      continue;
    }
    if (c === '/') {
      const u = ultima();
      const esRegex = !u || (u.tipo === 'signo' && ANTES_DE_REGEX.has(u.valor))
        || (u.tipo === 'nombre' && PALABRAS_ANTES_DE_REGEX.has(u.valor));
      if (esRegex) {
        let j = i + 1;
        let clase = false;
        for (;;) {
          if (j >= n || codigo[j] === '\n') fallo(`${nombre}: expresión regular sin cerrar (línea ${linea(i)})`);
          if (codigo[j] === '\\') { j += 2; continue; }
          if (codigo[j] === '[') clase = true;
          else if (codigo[j] === ']') clase = false;
          else if (codigo[j] === '/' && !clase) break;
          j++;
        }
        j++;
        while (j < n && /[a-z]/i.test(codigo[j])) j++;
        lista.push({ tipo: 'regex' });
        i = j;
        continue;
      }
    }
    if (c === '=' && codigo[i + 1] === '>') { lista.push({ tipo: 'signo', valor: '=>' }); i += 2; continue; }
    if (c === '.' && codigo[i + 1] === '.' && codigo[i + 2] === '.') { lista.push({ tipo: 'signo', valor: '...' }); i += 3; continue; }
    lista.push({ tipo: 'signo', valor: c });
    i++;
  }
  if (plantillas.length) fallo(`${nombre}: plantilla sin cerrar`);
  return lista;
}

// Devuelve las importaciones estáticas ({especificador, ini, fin}: la posición del texto entre comillas).
// Falla con import() dinámico. import.meta se admite (no importa nada).
export function importaciones(codigo, nombre = 'módulo') {
  const p = piezas(codigo, nombre);
  const res = [];
  const esSigno = (t, v) => t && t.tipo === 'signo' && t.valor === v;
  const esNombre = (t, v) => t && t.tipo === 'nombre' && t.valor === v;
  for (let k = 0; k < p.length; k++) {
    const t = p[k];
    if (t.tipo !== 'nombre' || (t.valor !== 'import' && t.valor !== 'export')) continue;
    if (esSigno(p[k - 1], '.') || esSigno(p[k + 1], ':')) continue; // obj.import o { import: … }
    const sig = p[k + 1];
    if (t.valor === 'import') {
      if (esSigno(sig, '(')) fallo(`${nombre}: import() dinámico; solo se admiten importaciones estáticas relativas`);
      if (esSigno(sig, '.')) continue; // import.meta
      let j = k + 1;
      while (j < p.length && p[j].tipo !== 'cadena') {
        const q = p[j];
        if (!(q.tipo === 'nombre' || (q.tipo === 'signo' && ['*', '{', '}', ','].includes(q.valor)))) {
          fallo(`${nombre}: importación que no se entiende`);
        }
        j++;
      }
      if (j >= p.length) fallo(`${nombre}: importación sin ruta`);
      res.push({ especificador: p[j].valor, ini: p[j].ini, fin: p[j].fin });
      continue;
    }
    // export … from '…'
    if (esSigno(sig, '*')) {
      let j = k + 2;
      if (esNombre(p[j], 'as')) j += 2;
      if (!esNombre(p[j], 'from') || p[j + 1]?.tipo !== 'cadena') fallo(`${nombre}: export * sin from`);
      res.push({ especificador: p[j + 1].valor, ini: p[j + 1].ini, fin: p[j + 1].fin });
    } else if (esSigno(sig, '{')) {
      let j = k + 2;
      while (j < p.length && !esSigno(p[j], '}')) j++;
      if (esNombre(p[j + 1], 'from')) {
        if (p[j + 2]?.tipo !== 'cadena') fallo(`${nombre}: export … from sin ruta`);
        res.push({ especificador: p[j + 2].valor, ini: p[j + 2].ini, fin: p[j + 2].fin });
      }
    }
  }
  return res;
}

// ------------------------------------------------------------------ utilidades de archivos
async function existe(ruta) {
  try { await stat(ruta); return true; } catch { return false; }
}

async function leerJson(ruta, porDefecto) {
  let texto;
  try { texto = await readFile(ruta, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return porDefecto; throw e; }
  try { return JSON.parse(texto.replace(/^﻿/, '')); } catch (e) { return fallo(`${ruta}: JSON no válido (${e.message})`); }
}

// ------------------------------------------------------------------ build
export async function construir({ raiz, salida, ahora = Date.now(), avisar = console.warn } = {}) {
  raiz = path.resolve(raiz || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const web = path.join(raiz, 'web');
  const dist = path.resolve(salida || path.join(raiz, 'dist'));
  const avisos = [];
  const aviso = (texto) => { avisos.push(texto); avisar?.(`aviso: ${texto}`); };

  if (!(await existe(path.join(web, 'index.html')))) fallo('falta web/index.html');
  if (!(await existe(path.join(web, VERIFICACION)))) fallo(`falta web/${VERIFICACION} (verificación de Search Console)`);
  if (!(await existe(path.join(web, 'sw.js')))) fallo('falta web/sw.js');

  // Configuración: se valida antes de tocar dist/, para no dejar a medias un build con un freno roto.
  const config = await leerJson(path.join(raiz, 'config', 'cadencias.json'), null);
  if (!config || typeof config !== 'object') fallo('falta config/cadencias.json');
  const cadencias = config.cadencias ?? {};
  if (typeof cadencias !== 'object' || Array.isArray(cadencias)) fallo('cadencias.json: «cadencias» debe ser un objeto');
  for (const [clave, valor] of Object.entries(cadencias)) {
    if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) fallo(`cadencias.json: ${clave} debe ser un número mayor que 0`);
    if (!CADENCIAS.includes(clave)) aviso(`cadencias.json: «${clave}» no es una cadencia conocida`);
  }
  const minimaSerie = config.minima_serie ?? 0;
  if (!Number.isInteger(minimaSerie) || minimaSerie < 0) fallo('cadencias.json: minima_serie debe ser un entero ≥ 0');
  const avisosApp = config.avisos ?? [];
  if (!Array.isArray(avisosApp) || avisosApp.some((a) => typeof a !== 'string' || !a.trim() || a.length > 120)) {
    fallo('cadencias.json: «avisos» debe ser una lista de textos cortos (≤ 120 caracteres)');
  }
  const capConfig = config.capacidades ?? {};
  if (typeof capConfig !== 'object' || Array.isArray(capConfig)) fallo('cadencias.json: «capacidades» debe ser un objeto');
  const jupBase = capConfig.jup_base ?? 'lite';
  if (jupBase !== 'lite' && jupBase !== 'api') fallo('cadencias.json: capacidades.jup_base debe ser "lite" o "api"');
  for (const [clave, valor] of Object.entries(capConfig)) {
    if (clave === 'jup_base') continue;
    if (!CAPACIDADES_P0.includes(clave)) fallo(`cadencias.json: capacidad desconocida «${clave}»`);
    if (typeof valor !== 'boolean') fallo(`cadencias.json: capacidades.${clave} debe ser true o false`);
  }

  const p0 = await leerJson(path.join(raiz, 'pruebas', 'p0.json'), null);
  if (!p0) aviso('falta pruebas/p0.json: todas las capacidades salen en false');
  const capacidades = {};
  for (const clave of CAPACIDADES_P0) capacidades[clave] = capConfig[clave] ?? (p0?.[clave] === true);
  capacidades.jup_base = jupBase;

  const serie = Math.floor(ahora / 1000);
  if (minimaSerie > serie) fallo(`cadencias.json: minima_serie (${minimaSerie}) es mayor que la serie de este build (${serie})`);

  // 1. Copia.
  await rm(dist, { recursive: true, force: true });
  await cp(web, dist, { recursive: true });
  await mkdir(path.join(dist, 'assets'), { recursive: true });
  if (!(await existe(path.join(web, 'v1', 'index.html')))) aviso('no hay web/v1/index.html: /v1/ no se publica (lo crea T4)');

  // 2. Módulos con hash.
  const rels = [];
  for (const carpeta of ['', 'nucleo']) {
    let archivos = [];
    try { archivos = await readdir(path.join(web, carpeta), { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    for (const a of archivos) {
      if (!a.isFile() || !a.name.endsWith('.js')) continue;
      const rel = carpeta ? `${carpeta}/${a.name}` : a.name;
      if (rel === 'sw.js') continue;
      rels.push(rel);
    }
  }
  rels.sort();
  const modulos = new Map();
  for (const rel of rels) {
    const codigo = await readFile(path.join(web, rel), 'utf8');
    const lista = importaciones(codigo, `web/${rel}`).map((imp) => {
      const e = imp.especificador;
      if (!e.startsWith('./') && !e.startsWith('../')) {
        fallo(`web/${rel}: importa «${e}»; solo se admiten rutas relativas (./x.js o ./nucleo/x.js)`);
      }
      const destino = path.posix.normalize(path.posix.join(path.posix.dirname(rel), e));
      if (!rels.includes(destino)) fallo(`web/${rel}: importa «${e}», que no es un módulo de web/ ni de web/nucleo/`);
      return { ...imp, destino };
    });
    modulos.set(rel, { codigo, lista });
  }
  const orden = [];
  const marca = new Map();
  const visitar = (rel, camino) => {
    if (marca.get(rel) === 2) return;
    if (marca.get(rel) === 1) fallo(`ciclo de importaciones: ${[...camino, rel].join(' → ')}`);
    marca.set(rel, 1);
    for (const imp of modulos.get(rel).lista) visitar(imp.destino, [...camino, rel]);
    marca.set(rel, 2);
    orden.push(rel);
  };
  for (const rel of rels) visitar(rel, []);

  const nombres = new Map(); // ruta dentro de web/ → nombre en dist/assets/
  for (const rel of orden) {
    const { lista } = modulos.get(rel);
    let codigo = modulos.get(rel).codigo;
    for (const imp of [...lista].sort((a, b) => b.ini - a.ini)) {
      codigo = codigo.slice(0, imp.ini) + './' + nombres.get(imp.destino) + codigo.slice(imp.fin);
    }
    const nombre = `${rel.replace(/\.js$/, '').replace(/\//g, '.')}.${hash10(codigo)}.js`;
    await writeFile(path.join(dist, 'assets', nombre), codigo);
    nombres.set(rel, nombre);
  }
  for (const a of await readdir(web, { withFileTypes: true })) {
    if (!a.isFile() || !a.name.endsWith('.css')) continue;
    const datos = await readFile(path.join(web, a.name));
    const nombre = `${a.name.replace(/\.css$/, '')}.${hash10(datos)}.css`;
    await writeFile(path.join(dist, 'assets', nombre), datos);
    nombres.set(a.name, nombre);
  }
  // Los originales sin hash no se publican: todo se pide por /assets/.
  for (const rel of nombres.keys()) await rm(path.join(dist, rel), { force: true });
  if (await existe(path.join(dist, 'nucleo'))) await rmdir(path.join(dist, 'nucleo')).catch(() => {});

  // HTML de la raíz (salvo la verificación de Search Console, que se publica byte a byte).
  const reescribirHtml = (html) => html.replace(/(\s(?:src|href)\s*=\s*)(["'])([^"']*)\2/gi, (todo, antes, comilla, valor) => {
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(valor)) return todo;
    const limpio = valor.split(/[?#]/)[0].replace(/^\.\//, '').replace(/^\//, '');
    const nombre = nombres.get(limpio);
    return nombre ? `${antes}${comilla}/assets/${nombre}${comilla}` : todo;
  });
  for (const a of await readdir(dist, { withFileTypes: true })) {
    if (!a.isFile() || !a.name.endsWith('.html') || a.name === VERIFICACION) continue;
    const ruta = path.join(dist, a.name);
    await writeFile(ruta, reescribirHtml(await readFile(ruta, 'utf8')));
  }
  const rutaInicio = path.join(dist, 'index.html');
  const inicio = await readFile(rutaInicio, 'utf8');
  for (const fuente of ['app.js', 'estilos.css']) {
    if (nombres.has(fuente) && !inicio.includes(`/assets/${nombres.get(fuente)}`)) fallo(`index.html no enlaza ${fuente}`);
  }

  // 3. VERSION y SERIE.
  const swFuente = await readFile(path.join(web, 'sw.js'), 'utf8');
  const conHash = [...nombres.values()].sort();
  const version = `radar-${hash10([inicio, conHash.join('\n'), swFuente, jsonCanonico(config), jsonCanonico(p0)].join('\n'))}`;

  const iconos = [];
  try {
    for (const a of await readdir(path.join(web, 'iconos'), { withFileTypes: true })) if (a.isFile()) iconos.push(`/iconos/${a.name}`);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  // Inter y JetBrains Mono (D15): solo los woff2; las licencias (OFL-*.txt) se publican, pero no van a la caché.
  const fuentes = [];
  try {
    for (const a of await readdir(path.join(web, 'fuentes'), { withFileTypes: true })) {
      if (a.isFile() && a.name.endsWith('.woff2')) fuentes.push(`/fuentes/${a.name}`);
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const activos = [...conHash.map((n) => `/assets/${n}`), ...fuentes.sort(), ...iconos.sort()];
  let sw = swFuente;
  for (const [clave, texto] of Object.entries(MARCAS_SW)) {
    if (sw.split(texto).length !== 2) fallo(`web/sw.js debe tener una sola vez «${texto}» (${clave})`);
  }
  sw = sw.replace(MARCAS_SW.version, `const VERSION = '${version}';`)
    .replace(MARCAS_SW.serie, `const SERIE = ${serie};`)
    .replace(MARCAS_SW.activos, `const ACTIVOS = ${JSON.stringify(activos)};`);
  await writeFile(path.join(dist, 'sw.js'), sw);

  // La meta va después de calcular el hash: la página lee de ahí su VERSION y su SERIE.
  const meta = `<meta name="radar-version" content="${version}" data-serie="${serie}">`;
  const reMeta = /<meta\s+name=["']radar-version["'][^>]*>/i;
  let conMeta;
  if (reMeta.test(inicio)) conMeta = inicio.replace(reMeta, meta);
  else if (/<meta\s+charset[^>]*>/i.test(inicio)) conMeta = inicio.replace(/<meta\s+charset[^>]*>/i, (m) => `${m}\n${meta}`);
  else if (/<\/head>/i.test(inicio)) conMeta = inicio.replace(/<\/head>/i, `${meta}\n</head>`);
  else fallo('index.html sin <head>');
  await writeFile(rutaInicio, conMeta);

  // 4. version.json.
  const fecha = new Date(serie * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const datosVersion = { version, serie, minima_serie: minimaSerie, fecha, cadencias, capacidades, avisos: avisosApp };
  await writeFile(path.join(dist, 'version.json'), `${JSON.stringify(datosVersion)}\n`);

  // 5. Fecha del sitemap: el día del despliegue.
  const mapa = path.join(dist, 'sitemap.xml');
  if (await existe(mapa)) await writeFile(mapa, (await readFile(mapa, 'utf8')).replaceAll('__FECHA__', fecha.slice(0, 10)));
  else aviso('no hay web/sitemap.xml');

  return { dist, version, serie, nombres: Object.fromEntries(nombres), activos, avisos, versionJson: datosVersion };
}

function esPrincipal() {
  if (!process.argv[1]) return false;
  const yo = fileURLToPath(import.meta.url);
  const llamado = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? yo.toLowerCase() === llamado.toLowerCase() : yo === llamado;
}

if (esPrincipal()) {
  try {
    const r = await construir();
    console.log(`dist/ listo: ${Object.keys(r.nombres).length} archivos con hash · ${r.version} · serie ${r.serie}`);
  } catch (e) {
    if (!(e instanceof ErrorBuild)) throw e;
    console.error(`build: ${e.message}`);
    process.exit(1);
  }
}

