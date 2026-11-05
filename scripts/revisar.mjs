// Revisión antes de publicar (§8.8 de spec-radar-pro.md). Uso: node scripts/revisar.mjs (también en CI).
// Sale con 1 si encuentra algo de esto:
// 1. URLs de datos: en api/, lib/, web/nucleo/, web/fuente.js, web/directo.js, web/cripto.js, web/almacen.js y
//    web/sw.js, una URL literal (dentro de una cadena o una plantilla; los comentarios no cuentan) cuyo host no esté
//    en la lista blanca de §8.4 ni en la de enlaces. Siempre falla pump.fun, fomo.family, x.com, twitter.com o un
//    subdominio suyo. web/nucleo/redes.js puede construir URLs de x.com y t.me, pero sin fetch(; api/logo.js no
//    se revisa (pide la URL firmada, D17).
// 2. web/app.js: fetch( solo con '/version.json' (todo lo demás va por fuente.js, §6.1), y URLs absolutas solo de
//    enlaces a pump.fun, fomo.family y x.com (y a la propia web, para compartir).
// 3. En cualquier archivo: la API de X.
// 4. Secretos en los archivos de texto: el nombre del servicio de avisos del PC, la clave del bloque de avisos de
//    monitor/config.json, patrones de claves y cadenas largas en hexadecimal o base64url.
// 5. index.html con su propia CSP en una meta, o vercel.json sin la CSP exacta de §8.2.
// 6. fetch( en web/nucleo/.
// 7. Que falte la verificación de Search Console.
// 8. web/app.js con un ponerLogo que acepte iconos que no sean /api/logo?…, o web/demo/estado.json con iconos http.
// Nunca imprime lo que parece un secreto: solo el archivo, la línea y qué regla saltó.
//
// node scripts/revisar.mjs --local (solo en el PC del dueño, nunca en CI): lee en memoria el bloque de avisos de
// ../monitor/config.json y busca cada una de sus cadenas de ≥ 8 caracteres en radar-web/ y en ../monitor/nube/.
// Solo dice el archivo y la clave que coincidió, nunca el valor; no escribe nada. Sin config.json, sale con 0.
// Opciones (para las pruebas): --raiz <carpeta>, --config <archivo>, --nube <carpeta>.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { piezas } from './build.mjs';

// Los textos que se buscan se arman por partes, para que este archivo no salte con sus propias reglas.
const j = (...partes) => partes.join('');
const AVISOS_PC = j('nt', 'fy');
const BLOQUE_AVISOS = j('notifi', 'caciones');

export const HOSTS_DATOS = ['lite-api.jup.ag', 'api.jup.ag', 'api.dexscreener.com', 'api.geckoterminal.com',
  'api.coingecko.com', 'api.binance.com', 'data-api.binance.vision', 'fapi.binance.com', 'query1.finance.yahoo.com'];
// Enlaces que el código escribe pero nunca pide: la ficha de CoinGecko y la propia web (compartir, ★ por enlace).
export const HOSTS_ENLACES = ['www.coingecko.com', 'radar-memecoins.vercel.app'];
const PROHIBIDOS = ['pump.fun', 'fomo.family', 'x.com', 'twitter.com'];
const ENLACES_APP = ['pump.fun', 'fomo.family', 'x.com', 'radar-memecoins.vercel.app'];
const SVG = 'http://www.w3.org/2000/svg';
// La de §8.2 sin Google Fonts: Inter y JetBrains Mono van autoalojadas en /fuentes/ (D15 de spec-diseno-v3.md).
export const CSP ="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://lite-api.jup.ag https://api.jup.ag https://api.binance.com https://data-api.binance.vision; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests";
const VERIFICACION = 'google7a5a7a2012528fae.html';

const TEXTO = new Set(['.js', '.mjs', '.cjs', '.json', '.html', '.css', '.md', '.txt', '.yml', '.yaml', '.xml', '.webmanifest']);
const CARPETAS_FUERA = new Set(['.git', 'node_modules', 'dist', '.vercel', '.claude']);
// Datos de terceros o hashes públicos: aquí no se buscan cadenas largas (sí todo lo demás).
const SIN_LARGAS = ['pruebas/datos/', 'pruebas/p0-fixtures/', 'web/demo/', 'package-lock.json'];
const API_X = [j('api.', 'x.com'), j('api.', 'twitter.com'), j('x.com', '/i/api')];
const PATRONES = [
  ['token de GitHub', new RegExp(j('gh', 'p_'))],
  ['token de GitHub', new RegExp(j('github', '_pat_'))],
  ['token de Slack', new RegExp(j('xo', 'x[abp]-'))],
  ['clave de AWS', new RegExp(j('AK', 'IA[0-9A-Z]{16}'))],
  ['clave privada', new RegExp(j('-----', 'BEGIN'))],
  ['clave de Stripe', new RegExp(j('sk', '_live_'))],
];
// Con bordes: el contrato de SOL (So111…112) tiene 41 dígitos seguidos, pero no es una cadena hexadecimal suelta.
const HEX = /(?<![A-Za-z0-9])[A-Fa-f0-9]{40,}(?![A-Za-z0-9])/;
// Una raya de separación (// ------) no es un secreto: se piden al menos 20 letras o cifras.
const B64 = /[A-Za-z0-9_-]{60,}/g;
const esB64 = (texto) => [...texto.matchAll(B64)].find((m) => (m[0].match(/[A-Za-z0-9]/g) || []).length >= 20) || null;

// ------------------------------------------------------------------ utilidades
async function existe(ruta) {
  try { await stat(ruta); return true; } catch { return false; }
}

// Todos los archivos bajo una carpeta, como rutas relativas con «/». Nunca entra en .env* ni en las carpetas de fuera.
export async function recorrer(raiz) {
  const res = [];
  const visitar = async (rel) => {
    let entradas;
    try { entradas = await readdir(path.join(raiz, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.startsWith('.env')) continue;
      if (e.isDirectory()) { if (!CARPETAS_FUERA.has(e.name)) await visitar(r); } else if (e.isFile()) res.push(r);
    }
  };
  await visitar('');
  return res.sort();
}

const lineaDe = (texto, pos) => texto.slice(0, pos).split('\n').length;

// Las URLs que hay dentro de cadenas y plantillas, con su host (vacío si el host no es literal) y su línea.
// Una cadena que es solo el protocolo ('https://') es una comprobación (startsWith), salvo que se le sume algo.
export function urlsLiterales(codigo, nombre) {
  let trozos;
  try {
    const p = piezas(codigo, nombre);
    trozos = p.map((t, k) => ({ t, sigue: p[k + 1] })).filter(({ t }) => t.tipo === 'cadena' || t.tipo === 'plantilla')
      .map(({ t, sigue }) => ({ texto: codigo.slice(t.ini, t.fin), ini: t.ini, sumado: sigue?.tipo === 'signo' && sigue.valor === '+' }));
  } catch {
    trozos = [{ texto: codigo, ini: 0, sumado: true }]; // no se pudo leer: se revisa el texto entero
  }
  const res = [];
  for (const { texto, ini, sumado } of trozos) {
    for (const m of texto.matchAll(/https?:\/\/([^\s'"`<>()\\]*)/gi)) {
      const resto = m[1];
      if (!resto && !sumado && m.index + m[0].length === texto.length) continue; // solo el protocolo
      const host = resto.startsWith('${') ? '' : resto.split(/[/?#:$]/)[0].toLowerCase();
      res.push({ url: m[0], host, linea: lineaDe(codigo, ini + m.index) });
    }
  }
  return res;
}

const deDominio = (host, lista) => lista.some((d) => host === d || host.endsWith(`.${d}`));

// Las llamadas a fetch( con su primer argumento (la pieza que sigue al paréntesis).
function llamadasFetch(codigo, nombre) {
  const p = piezas(codigo, nombre);
  const res = [];
  for (let k = 0; k < p.length; k++) {
    if (p[k].tipo !== 'nombre' || p[k].valor !== 'fetch') continue;
    if (!(p[k + 1]?.tipo === 'signo' && p[k + 1].valor === '(')) continue;
    const antes = p[k - 1];
    if (antes?.tipo === 'signo' && antes.valor === '.') {
      const objeto = p[k - 2];
      if (!(objeto?.tipo === 'nombre' && ['window', 'self', 'globalThis'].includes(objeto.valor))) continue;
    }
    res.push({ argumento: p[k + 2], linea: lineaDe(codigo, p[k].ini) });
  }
  return res;
}

// El cuerpo de una función (de «function nombre» o «nombre =» a su llave de cierre), sin entender todo JS.
function cuerpoDe(codigo, nombre) {
  const m = new RegExp(`(?:function\\s+${nombre}\\b|\\b${nombre}\\s*=)`).exec(codigo);
  if (!m) return null;
  const abre = codigo.indexOf('{', m.index);
  if (abre < 0) return null;
  let nivel = 0;
  for (let i = abre; i < codigo.length; i++) {
    const c = codigo[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < codigo.length && codigo[i] !== c; i++) if (codigo[i] === '\\') i++;
    } else if (c === '{') nivel++;
    else if (c === '}' && --nivel === 0) return codigo.slice(abre, i + 1);
  }
  return null;
}

function iconosHttp(valor, cuenta = { n: 0 }) {
  if (Array.isArray(valor)) for (const v of valor) iconosHttp(v, cuenta);
  else if (valor && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor)) {
      if (k === 'icono' && typeof v === 'string' && /^http/i.test(v)) cuenta.n++;
      else iconosHttp(v, cuenta);
    }
  }
  return cuenta.n;
}

// ------------------------------------------------------------------ revisión normal
export async function revisar(raiz) {
  const hallazgos = [];
  const anotar = (regla, archivo, detalle) => hallazgos.push({ regla, archivo, detalle });
  const archivos = await recorrer(raiz);
  const leer = (rel) => readFile(path.join(raiz, rel), 'utf8');

  // 1. URLs de datos.
  const codigoDeDatos = archivos.filter((r) => /\.(m?js)$/.test(r) && (
    r.startsWith('api/') || r.startsWith('lib/') || r.startsWith('web/nucleo/')
    || ['web/fuente.js', 'web/directo.js', 'web/cripto.js', 'web/almacen.js', 'web/sw.js'].includes(r)));
  for (const rel of codigoDeDatos) {
    if (rel === 'api/logo.js') continue; // D17: pide la URL firmada que llega de /api/estado
    const codigo = await leer(rel);
    const esRedes = rel === 'web/nucleo/redes.js';
    for (const u of urlsLiterales(codigo, rel)) {
      if (u.url === SVG) continue;
      if (esRedes && (deDominio(u.host, ['x.com', 't.me']))) continue;
      if (!u.host) anotar(1, `${rel}:${u.linea}`, 'URL con un host que no es literal');
      else if (deDominio(u.host, PROHIBIDOS)) anotar(1, `${rel}:${u.linea}`, `URL de ${u.host}: solo se enlaza desde la interfaz`);
      else if (!HOSTS_DATOS.includes(u.host) && !HOSTS_ENLACES.includes(u.host)) anotar(1, `${rel}:${u.linea}`, `host fuera de la lista blanca: ${u.host}`);
    }
  }

  // 2. web/app.js.
  if (archivos.includes('web/app.js')) {
    const codigo = await leer('web/app.js');
    try {
      for (const f of llamadasFetch(codigo, 'web/app.js')) {
        if (!(f.argumento?.tipo === 'cadena' && f.argumento.valor === '/version.json')) {
          anotar(2, `web/app.js:${f.linea}`, "fetch( que no es fetch('/version.json'): los datos van por fuente.js");
        }
      }
    } catch (e) {
      anotar(2, 'web/app.js', `no se pudo leer: ${e.message}`);
    }
    for (const u of urlsLiterales(codigo, 'web/app.js')) {
      if (u.url === SVG) continue;
      if (!u.host) anotar(2, `web/app.js:${u.linea}`, 'URL absoluta con un host que no es literal');
      else if (!deDominio(u.host, ENLACES_APP)) anotar(2, `web/app.js:${u.linea}`, `URL absoluta de ${u.host}: solo enlaces a Pump.fun, FOMO y X`);
    }
  }

  // 3 y 4. Todos los archivos de texto.
  for (const rel of archivos) {
    if (!TEXTO.has(path.extname(rel).toLowerCase())) continue;
    const texto = await leer(rel);
    const minus = texto.toLowerCase();
    for (const patron of API_X) {
      const pos = minus.indexOf(patron);
      if (pos >= 0) anotar(3, `${rel}:${lineaDe(texto, pos)}`, 'la API de X');
    }
    const pos = minus.indexOf(AVISOS_PC);
    if (pos >= 0) anotar(4, `${rel}:${lineaDe(texto, pos)}`, 'el nombre del servicio de avisos del PC');
    const clave = new RegExp(`["']${BLOQUE_AVISOS}["']`).exec(texto);
    if (clave) anotar(4, `${rel}:${lineaDe(texto, clave.index)}`, 'la clave del bloque de avisos de config.json');
    for (const [nombre, re] of PATRONES) {
      const m = re.exec(texto);
      if (m) anotar(4, `${rel}:${lineaDe(texto, m.index)}`, nombre);
    }
    if (!SIN_LARGAS.some((x) => rel === x || rel.startsWith(x))) {
      for (const [nombre, m] of [['cadena hexadecimal de ≥ 40', HEX.exec(texto)], ['cadena base64url de ≥ 60', esB64(texto)]]) {
        if (m) anotar(4, `${rel}:${lineaDe(texto, m.index)}`, `${nombre} (${m[0].length} caracteres)`);
      }
    }
  }

  // 5. CSP.
  if (archivos.includes('web/index.html')) {
    const html = await leer('web/index.html');
    if (/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy/i.test(html)) anotar(5, 'web/index.html', 'CSP en una meta: va en la cabecera (vercel.json)');
  }
  try {
    const vercel = JSON.parse(await leer('vercel.json'));
    const todas = (vercel.headers || []).find((h) => h.source === '/(.*)');
    const csp = todas?.headers?.find((h) => h.key.toLowerCase() === 'content-security-policy')?.value;
    if (csp !== CSP) anotar(5, 'vercel.json', 'la CSP no es la de §8.2');
  } catch {
    anotar(5, 'vercel.json', 'falta o no es JSON válido');
  }

  // 6. fetch( en el núcleo.
  for (const rel of archivos.filter((r) => r.startsWith('web/nucleo/') && /\.m?js$/.test(r))) {
    try {
      for (const f of llamadasFetch(await leer(rel), rel)) anotar(6, `${rel}:${f.linea}`, 'fetch( en el núcleo (sin red)');
    } catch (e) {
      anotar(6, rel, `no se pudo leer: ${e.message}`);
    }
  }

  // 7. Search Console.
  if (!archivos.includes(`web/${VERIFICACION}`)) anotar(7, `web/${VERIFICACION}`, 'falta la verificación de Search Console');

  // 8. Logos.
  if (archivos.includes('web/app.js')) {
    const cuerpo = cuerpoDe(await leer('web/app.js'), 'ponerLogo');
    if (cuerpo !== null) {
      const soloPropios = /startsWith\(\s*(['"])\/api\/logo\?\1\s*\)/.test(cuerpo);
      const aceptaOtros = /startsWith\(\s*['"`]https?:/.test(cuerpo) || /['"`]https?:\/\//.test(cuerpo);
      if (!soloPropios || aceptaOtros) anotar(8, 'web/app.js', 'ponerLogo debe aceptar solo iconos que empiecen por /api/logo?');
    }
  }
  if (archivos.includes('web/demo/estado.json')) {
    try {
      const n = iconosHttp(JSON.parse(await leer('web/demo/estado.json')));
      if (n) anotar(8, 'web/demo/estado.json', `${n} iconos que empiezan por http (deben ir vacíos)`);
    } catch {
      anotar(8, 'web/demo/estado.json', 'no es JSON válido');
    }
  }
  return hallazgos;
}

// ------------------------------------------------------------------ --local
// Las cadenas (≥ 8 caracteres) del bloque, con la ruta de su clave. Solo en memoria.
function cadenas(valor, clave, res) {
  if (typeof valor === 'string') { if (valor.length >= 8) res.push({ clave, valor }); }
  else if (Array.isArray(valor)) valor.forEach((v, i) => cadenas(v, `${clave}[${i}]`, res));
  else if (valor && typeof valor === 'object') for (const [k, v] of Object.entries(valor)) cadenas(v, `${clave}.${k}`, res);
  return res;
}

export async function revisarLocal({ raiz, config, nube }) {
  let texto;
  try {
    texto = await readFile(config, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { sinConfig: true, hallazgos: [] };
    throw e;
  }
  let bloque;
  try {
    bloque = JSON.parse(texto.replace(/^﻿/, ''))[BLOQUE_AVISOS];
  } catch {
    return { hallazgos: [{ regla: 'local', archivo: 'monitor/config.json', detalle: 'no es JSON válido' }] };
  } finally {
    texto = null;
  }
  const buscadas = cadenas(bloque, BLOQUE_AVISOS, []);
  bloque = null;
  const hallazgos = [];
  const lugares = [{ base: raiz, nombre: 'radar-web' }];
  if (nube && (await existe(nube))) lugares.push({ base: nube, nombre: 'monitor/nube' });
  for (const { base, nombre } of lugares) {
    for (const rel of await recorrer(base)) {
      let datos;
      try {
        const ruta = path.join(base, rel);
        if ((await stat(ruta)).size > 50_000_000) continue;
        datos = await readFile(ruta);
      } catch { continue; }
      if (datos.subarray(0, 8192).includes(0)) continue; // binario
      const contenido = datos.toString('utf8');
      for (const b of buscadas) {
        if (contenido.includes(b.valor)) hallazgos.push({ regla: 'local', archivo: `${nombre}/${rel}`, detalle: `aparece el valor de ${b.clave}` });
      }
    }
  }
  return { hallazgos, buscadas: buscadas.length, revisados: lugares.map((l) => l.nombre) };
}

// ------------------------------------------------------------------ principal
function opcion(args, nombre) {
  const i = args.indexOf(nombre);
  return i >= 0 ? args[i + 1] : undefined;
}

function esPrincipal() {
  if (!process.argv[1]) return false;
  const yo = fileURLToPath(import.meta.url);
  const llamado = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? yo.toLowerCase() === llamado.toLowerCase() : yo === llamado;
}

if (esPrincipal()) {
  const args = process.argv.slice(2);
  const raiz = path.resolve(opcion(args, '--raiz') || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  if (args.includes('--local')) {
    const config = path.resolve(opcion(args, '--config') || path.join(raiz, '..', 'monitor', 'config.json'));
    const nube = path.resolve(opcion(args, '--nube') || path.join(raiz, '..', 'monitor', 'nube'));
    const r = await revisarLocal({ raiz, config, nube });
    if (r.sinConfig) {
      console.log('revisar --local: no hay monitor/config.json (CI u otro PC): no hay nada que comparar.');
      process.exit(0);
    }
    for (const h of r.hallazgos) console.log(`revisar --local · ${h.archivo} · ${h.detalle}`);
    if (r.hallazgos.length) {
      console.log(`revisar --local: ${r.hallazgos.length} hallazgos. El valor no se muestra: quítalo de esos archivos.`);
      process.exit(1);
    }
    console.log(`revisar --local: sin hallazgos (${r.buscadas} cadenas del bloque de avisos buscadas en ${r.revisados.join(' y ')}).`);
  } else {
    const hallazgos = await revisar(raiz);
    for (const h of hallazgos) console.log(`revisar · regla ${h.regla} · ${h.archivo} · ${h.detalle}`);
    if (hallazgos.length) {
      console.log(`revisar: ${hallazgos.length} hallazgos.`);
      process.exit(1);
    }
    console.log('revisar: sin hallazgos.');
  }
}
