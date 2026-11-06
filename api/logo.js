// GET /api/logo?u=…&f=…&i=…: el logo de una moneda en 48×48 WebP (ver lib/logos.js). La CDN lo guarda una semana.
// Si el original no carga o no es una imagen, devuelve sus iniciales en SVG: así la web nunca muestra un error.
// Con RADAR_FUENTE=fixtures (npm run dev, las previews y las pruebas) no sale nada a la red (§8.7 de
// spec-radar-pro.md): la firma se comprueba igual, pero responde siempre las iniciales en SVG, sin pedir el original.
//
// En este orden (S2 y S3 de la revisión):
// 1. Solo GET y HEAD (405).
// 2. Solo u, f e i, cada uno una vez (400 «parámetro no válido»). Sin u o sin f: 403.
// 3. La firma cubre u e i (403 «logo no permitido»), y u tiene que poder pedirse (hostSeguro, 403).
// 4. La consulta tiene que ser exactamente la de consultaLogo(): ni otro orden ni otra codificación (400). Así cada
//    logo es una sola entrada del CDN y una sola descarga.
// 5. Sin iniciales (ni el símbolo ni el contrato tienen letras): 404, y la web deja su monograma.
// La descarga (descargarOriginal) comprueba cada redirección y el DNS antes de pedir; sharp no abre imágenes de más
// de 4096 × 4096 px.
import sharp from 'sharp';
import { consultaLogo, descargarOriginal, firmaValida, hostSeguro } from '../lib/logos.js';

const MAXIMO = 3_000_000; // bytes del original
const PIXELES = 4096 * 4096;
const PARAMETROS = new Set(['u', 'f', 'i']);

// La misma condición que modoFixtures() de lib/red.js (sin importarlo: esta función no usa el limitador ni el memo).
const sinRed = () => String(process.env.RADAR_FUENTE || '').trim().toLowerCase() === 'fixtures';

// Las iniciales vienen firmadas; aun así, solo letras y cifras (nada que rompa el SVG).
const inicialesValidas = (i) => /^[\p{L}\p{N}]{1,4}$/u.test(i);

const svgIniciales = (texto) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#131315"/>`
  + `<text x="24" y="30" text-anchor="middle" font-family="Inter,Segoe UI,system-ui,sans-serif" font-size="17" font-weight="600" fill="#a1a1a8">${texto}</text></svg>`;

const CACHE_CORTA = { 'Cache-Control': 'public, max-age=3600', 'Vercel-CDN-Cache-Control': 'max-age=3600' };

function respuestaIniciales(texto) {
  if (!inicialesValidas(texto)) {
    return new Response('sin logo', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CACHE_CORTA } });
  }
  return new Response(svgIniciales(texto), { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', ...CACHE_CORTA } });
}

const rechazo = (status, texto) => new Response(texto, {
  status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' },
});

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const url = new URL(request.url);
    const claves = [...url.searchParams.keys()];
    if (claves.some((k) => !PARAMETROS.has(k)) || new Set(claves).size !== claves.length) return rechazo(400, 'parámetro no válido');
    const origen = url.searchParams.get('u') || '';
    const ini = url.searchParams.get('i') ?? '';
    if (!firmaValida(origen, ini, url.searchParams.get('f') || '') || !hostSeguro(origen)) return rechazo(403, 'logo no permitido');
    if (url.search !== `?${consultaLogo(origen, ini)}`) return rechazo(400, 'parámetro no válido');
    if (sinRed()) return respuestaIniciales(ini);
    try {
      const original = await descargarOriginal(origen, { maximo: MAXIMO, tiempo_ms: 6000 });
      const webp = await sharp(original, { limitInputPixels: PIXELES, failOn: 'none' })
        .rotate().resize(48, 48, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
      return new Response(webp, {
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=86400',
          'Vercel-CDN-Cache-Control': 'max-age=604800, stale-while-revalidate=86400',
        },
      });
    } catch {
      return respuestaIniciales(ini);
    }
  },
};
