// Servidor de prueba: sirve dist/ y las funciones de api/ como Vercel (§8.2 de spec-radar-pro.md).
// - Cabeceras y rewrites de vercel.json (el rewrite de /api/<ruta> → /api/radar?ruta=<ruta>, con la consulta
//   original), en el orden de Vercel: primero los archivos (dist/ y las funciones de api/) y después los rewrites.
// - Respeta .vercelignore: una función ignorada (api/estado.js y api/moneda.js) no se sirve, como en Vercel.
// - Funciones: api/radar.js, api/logo.js y api/push/… si existen. Cada una se carga una vez, como una instancia.
// - RADAR_FUENTE=fixtures por defecto: las funciones no salen a la red. Tampoco /api/logo: con fixtures responde las
//   iniciales en SVG sin pedir el logo original (api/logo.js). Con RADAR_FUENTE=red, sí salen.
// Uso: npm run dev → http://localhost:3000. Otro puerto: PORT=3105 (o node scripts/servidor-local.mjs 3105).
// Escucha solo en 127.0.0.1; para abrirlo desde el teléfono en el wifi de casa, HOST=0.0.0.0.
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};
const SIN_PASAR = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'upgrade', 'expect']);

// «source» de vercel.json (sintaxis de path-to-regexp) → expresión regular. Los grupos (…) van tal cual, :nombre y
// :nombre(…) son parámetros con nombre y el resto se toma literal.
export function patronVercel(source) {
  let re = '';
  let i = 0;
  const leerGrupo = (desde) => {
    let nivel = 0;
    let j = desde;
    for (; j < source.length; j++) {
      if (source[j] === '\\') { j++; continue; }
      if (source[j] === '(') nivel++;
      else if (source[j] === ')' && --nivel === 0) return j + 1;
    }
    throw new Error(`grupo sin cerrar en «${source}»`);
  };
  while (i < source.length) {
    const c = source[i];
    if (c === '(') {
      const fin = leerGrupo(i);
      re += source.slice(i, fin);
      i = fin;
    } else if (c === ':' && /[A-Za-z_]/.test(source[i + 1] || '')) {
      let j = i + 1;
      while (j < source.length && /\w/.test(source[j])) j++;
      const nombre = source.slice(i + 1, j);
      if (source[j] === '(') {
        const fin = leerGrupo(j);
        re += `(?<${nombre}>${source.slice(j + 1, fin - 1)})`;
        i = fin;
      } else {
        re += `(?<${nombre}>[^/]+)`;
        i = j;
      }
    } else if ('?*+'.includes(c) && i > 0 && (source[i - 1] === ')' || /\w/.test(source[i - 1]))) {
      re += c; // modificador del grupo o parámetro anterior
      i++;
    } else {
      re += c.replace(/[.+*?^${}|[\]\\]/g, '\\$&');
      i++;
    }
  }
  return new RegExp(`^${re}$`);
}

// .vercelignore (sintaxis de .gitignore, lo que se usa aquí): devuelve rutaRelativa → ¿ignorada?
export function leerIgnorados(texto) {
  const reglas = [];
  for (let linea of texto.split(/\r?\n/)) {
    linea = linea.trim();
    if (!linea || linea.startsWith('#')) continue;
    const negar = linea.startsWith('!');
    if (negar) linea = linea.slice(1);
    const soloCarpeta = linea.endsWith('/');
    if (soloCarpeta) linea = linea.slice(0, -1);
    const anclada = linea.includes('/');
    linea = linea.replace(/^\//, '');
    const escapar = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const cuerpo = linea.split('**').map((a) => a.split('*').map((b) => b.split('?').map(escapar).join('[^/]')).join('[^/]*')).join('.*');
    reglas.push({ re: new RegExp(`${anclada ? '^' : '(^|/)'}${cuerpo}${soloCarpeta ? '/' : '(/|$)'}`), negar });
  }
  return (rel) => {
    let ignorada = false;
    for (const r of reglas) if (r.re.test(rel)) ignorada = !r.negar;
    return ignorada;
  };
}

async function esArchivo(ruta) {
  try { return (await stat(ruta)).isFile(); } catch { return false; }
}

const leerCuerpo = (req) => new Promise((resolver, rechazar) => {
  const partes = [];
  req.on('data', (p) => partes.push(p));
  req.on('end', () => resolver(Buffer.concat(partes)));
  req.on('error', rechazar);
});

export async function crearServidor({ raiz, dist, avisar = console.warn } = {}) {
  raiz = path.resolve(raiz || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  dist = path.resolve(dist || path.join(raiz, 'dist'));
  process.env.RADAR_FUENTE ??= 'fixtures'; // antes de cargar ninguna función
  const config = JSON.parse(await readFile(path.join(raiz, 'vercel.json'), 'utf8'));
  const reglas = (config.headers || []).map((r) => ({ re: patronVercel(r.source), cabeceras: r.headers }));
  const rewrites = (config.rewrites || []).map((r) => ({ re: patronVercel(r.source), destino: r.destination }));
  const duracion = Object.values(config.functions || {})[0]?.maxDuration || 10;
  let ignorada = () => false;
  try { ignorada = leerIgnorados(await readFile(path.join(raiz, '.vercelignore'), 'utf8')); } catch { /* sin .vercelignore */ }
  if (!(await esArchivo(path.join(dist, 'index.html')))) avisar?.('aviso: no hay dist/index.html; ejecuta antes node scripts/build.mjs');
  if (!(await esArchivo(path.join(raiz, 'api', 'radar.js')))) avisar?.('aviso: todavía no hay api/radar.js: las rutas de datos (/api/estado…) darán 404');
  const funciones = new Map();

  // Función de Vercel para una ruta (/api/radar → api/radar.js), si existe y no está en .vercelignore.
  async function funcion(pathname) {
    if (!pathname.startsWith('/api/') || pathname.includes('..')) return null;
    const rel = `${pathname.slice(1).replace(/\/$/, '')}.js`;
    if (ignorada(rel) || !(await esArchivo(path.join(raiz, rel)))) return null;
    if (!funciones.has(rel)) funciones.set(rel, import(pathToFileURL(path.join(raiz, rel)).href));
    return (await funciones.get(rel)).default;
  }

  async function estatico(pathname) {
    let ruta;
    try { ruta = decodeURIComponent(pathname); } catch { return null; }
    const archivo = path.join(dist, ruta);
    if (archivo !== dist && !archivo.startsWith(dist + path.sep)) return null;
    for (const candidato of [archivo, path.join(archivo, 'index.html')]) {
      if (await esArchivo(candidato)) return candidato;
    }
    return null;
  }

  return createServer(async (req, res) => {
    const host = req.headers.host || 'localhost';
    const url = new URL(req.url, `http://${host}`);
    const cabeceras = { 'cache-control': 'public, max-age=0, must-revalidate' };
    for (const regla of reglas) {
      if (!regla.re.test(url.pathname)) continue;
      // En http://localhost no hay https al que subir las peticiones.
      for (const { key, value } of regla.cabeceras) cabeceras[key.toLowerCase()] = value.replace('; upgrade-insecure-requests', '');
    }
    try {
      // 1. Archivos: estáticos de dist/ y funciones de api/.
      let destino = url;
      let fn = await funcion(url.pathname);
      const archivo = fn ? null : await estatico(url.pathname);
      // 2. Rewrites, solo si no hubo archivo.
      if (!fn && !archivo) {
        for (const r of rewrites) {
          const m = r.re.exec(url.pathname);
          if (!m) continue;
          const nuevo = new URL(r.destino.replace(/:(\w+)/g, (_, n) => encodeURIComponent(m.groups?.[n] ?? '')), url);
          for (const [k, v] of url.searchParams) nuevo.searchParams.append(k, v);
          destino = nuevo;
          fn = await funcion(nuevo.pathname);
          break;
        }
      }
      if (fn) {
        const entrada = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (!SIN_PASAR.has(k)) entrada.set(k, Array.isArray(v) ? v.join(', ') : v);
        const conCuerpo = req.method !== 'GET' && req.method !== 'HEAD';
        const peticion = new Request(destino, { method: req.method, headers: entrada, body: conCuerpo ? await leerCuerpo(req) : undefined });
        let reloj;
        const limite = new Promise((resolver) => {
          reloj = setTimeout(() => resolver(new Response('FUNCTION_INVOCATION_TIMEOUT', { status: 504 })), duracion * 1000);
        });
        const r = await Promise.race([fn.fetch(peticion), limite]);
        clearTimeout(reloj);
        r.headers.forEach((valor, clave) => { cabeceras[clave] = valor; });
        const cuerpo = req.method === 'HEAD' ? null : Buffer.from(await r.arrayBuffer());
        res.writeHead(r.status, cabeceras);
        res.end(cuerpo);
        return;
      }
      if (archivo) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { ...cabeceras, allow: 'GET, HEAD' });
          res.end();
          return;
        }
        const datos = await readFile(archivo);
        const etag = `"${createHash('sha1').update(datos).digest('hex').slice(0, 16)}"`;
        const tipo = TIPOS[path.extname(archivo).toLowerCase()] || 'application/octet-stream';
        const comunes = { 'content-type': tipo, ...cabeceras, etag };
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, comunes);
          res.end();
          return;
        }
        res.writeHead(200, comunes);
        res.end(req.method === 'HEAD' ? null : datos);
        return;
      }
      const pagina = path.join(dist, '404.html');
      res.writeHead(404, { ...cabeceras, 'content-type': TIPOS['.html'] });
      res.end(req.method === 'HEAD' || !(await esArchivo(pagina)) ? null : await readFile(pagina));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('error');
    }
  });
}

function esPrincipal() {
  if (!process.argv[1]) return false;
  const yo = fileURLToPath(import.meta.url);
  const llamado = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? yo.toLowerCase() === llamado.toLowerCase() : yo === llamado;
}

if (esPrincipal()) {
  const puerto = Number(process.argv[2] || process.env.PORT) || 3000;
  const anfitrion = process.env.HOST || '127.0.0.1';
  const servidor = await crearServidor();
  servidor.listen(puerto, anfitrion, () => {
    console.log(`Radar en http://localhost:${puerto} (RADAR_FUENTE=${process.env.RADAR_FUENTE || 'red'})`);
  });
}
