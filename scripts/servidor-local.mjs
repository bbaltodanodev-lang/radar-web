// Servidor de prueba: sirve dist/ y las funciones de api/ como Vercel, con las cabeceras de vercel.json.
// Uso: npm run dev  →  http://localhost:3000 (otro puerto: node scripts/servidor-local.mjs 3017).
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = new URL('../', import.meta.url);
const dist = new URL('dist/', raiz);
const config = JSON.parse(await readFile(new URL('vercel.json', raiz), 'utf8'));
const reglas = config.headers.map((r) => ({ re: new RegExp(`^${r.source}$`), cabeceras: r.headers }));
const funciones = { '/api/estado': '../api/estado.js', '/api/moneda': '../api/moneda.js', '/api/logo': '../api/logo.js' };
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};
const puerto = Number(process.argv[2] || process.env.PORT) || 3000;

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${puerto}`);
  const cabeceras = { 'cache-control': 'public, max-age=0, must-revalidate' };
  for (const regla of reglas) {
    if (!regla.re.test(url.pathname)) continue;
    // En http://localhost no hay https al que subir las peticiones.
    for (const { key, value } of regla.cabeceras) cabeceras[key.toLowerCase()] = value.replace('; upgrade-insecure-requests', '');
  }
  try {
    if (funciones[url.pathname]) {
      const { default: funcion } = await import(new URL(funciones[url.pathname], import.meta.url));
      const r = await funcion.fetch(new Request(url, { method: req.method }));
      r.headers.forEach((valor, clave) => { cabeceras[clave] = valor; });
      res.writeHead(r.status, cabeceras);
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    const ruta = decodeURIComponent(url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
    const archivo = new URL('.' + ruta, dist);
    if (!fileURLToPath(archivo).startsWith(fileURLToPath(dist))) throw Object.assign(new Error('fuera de dist'), { code: 'ENOENT' });
    const datos = await readFile(archivo);
    res.writeHead(200, { 'content-type': TIPOS[extname(ruta)] || 'application/octet-stream', ...cabeceras });
    res.end(datos);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EISDIR') {
      res.writeHead(404, { ...cabeceras, 'content-type': TIPOS['.html'] });
      res.end(await readFile(new URL('404.html', dist)));
    } else {
      console.error(e);
      res.writeHead(500);
      res.end('error');
    }
  }
}).listen(puerto, () => console.log(`Radar en http://localhost:${puerto}`));
