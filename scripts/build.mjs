// Prepara dist/ para Vercel: copia web/ y pone un hash en el nombre de app.js y estilos.css. Así el navegador
// los guarda un año (vercel.json) y cada despliegue los cambia solo, sin quedarse nunca con una versión vieja.
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';

const raiz = new URL('../', import.meta.url);
const web = new URL('web/', raiz);
const dist = new URL('dist/', raiz);
const hash = (datos) => createHash('sha256').update(datos).digest('hex').slice(0, 10);

await rm(dist, { recursive: true, force: true });
await cp(web, dist, { recursive: true });
await mkdir(new URL('assets/', dist), { recursive: true });

const nombres = {};
for (const archivo of ['app.js', 'estilos.css']) {
  const datos = await readFile(new URL(archivo, web));
  const punto = archivo.lastIndexOf('.');
  const nuevo = `/assets/${archivo.slice(0, punto)}.${hash(datos)}${archivo.slice(punto)}`;
  await writeFile(new URL('.' + nuevo, dist), datos);
  await rm(new URL(archivo, dist));
  nombres['/' + archivo] = nuevo;
}
const conHash = (texto) => texto.replace(/(["'])(\/(?:app\.js|estilos\.css))\1/g, (_, comilla, ruta) => comilla + nombres[ruta] + comilla);

for (const archivo of (await readdir(dist)).filter((f) => f.endsWith('.html'))) {
  const url = new URL(archivo, dist);
  await writeFile(url, conHash(await readFile(url, 'utf8')));
}
const inicio = await readFile(new URL('index.html', dist), 'utf8');
if (!Object.values(nombres).every((n) => inicio.includes(n))) throw new Error('index.html no enlaza app.js o estilos.css');

// Service worker: los nombres nuevos y una versión que cambia con cualquier cambio de la interfaz.
const swUrl = new URL('sw.js', dist);
let sw = conHash(await readFile(swUrl, 'utf8'));
const version = `radar-${hash(inicio + sw)}`;
if (!sw.includes("const VERSION = 'radar-dev';")) throw new Error('sw.js sin VERSION');
sw = sw.replace("const VERSION = 'radar-dev';", `const VERSION = '${version}';`);
await writeFile(swUrl, sw);

// Fecha del sitemap: el día del despliegue.
const mapa = new URL('sitemap.xml', dist);
await writeFile(mapa, (await readFile(mapa, 'utf8')).replace('__FECHA__', new Date().toISOString().slice(0, 10)));

console.log(`dist/ listo: ${Object.values(nombres).join(', ')} · ${version}`);
