// GET /api/logo?u=…&f=…&i=…: el logo de una moneda en 48×48 WebP (ver lib/logos.js). La CDN lo guarda una semana.
// Si el original no carga o no es una imagen, devuelve sus iniciales en SVG: así la web nunca muestra un error.
// Con RADAR_FUENTE=fixtures (npm run dev, las previews y las pruebas) no sale nada a la red (§8.7 de
// spec-radar-pro.md): la firma se comprueba igual, pero responde siempre las iniciales en SVG, sin pedir el original.
import sharp from 'sharp';
import { firmaValida, iniciales } from '../lib/logos.js';

const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RadarWeb/1.0';
const MAXIMO = 3_000_000; // bytes del original

// La misma condición que modoFixtures() de lib/red.js (sin importarlo: esta función no usa el limitador ni el memo).
const sinRed = () => String(process.env.RADAR_FUENTE || '').trim().toLowerCase() === 'fixtures';

// Solo https y nombres de dominio públicos (nada de IP sueltas ni nombres internos).
function seguro(direccion) {
  try {
    const { protocol, hostname } = new URL(direccion);
    return protocol === 'https:' && hostname.includes('.')
      && !/^(\d+\.\d+\.\d+\.\d+|\[.*\]|.*\.(local|internal|localhost))$/i.test(hostname);
  } catch {
    return false;
  }
}

async function leer(respuesta) {
  if (Number(respuesta.headers.get('content-length')) > MAXIMO) throw new Error('demasiado grande');
  const lector = respuesta.body.getReader();
  const partes = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.length;
    if (total > MAXIMO) {
      await lector.cancel();
      throw new Error('demasiado grande');
    }
    partes.push(value);
  }
  return Buffer.concat(partes);
}

const svgIniciales = (texto) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#131315"/>`
  + `<text x="24" y="30" text-anchor="middle" font-family="Inter,Segoe UI,system-ui,sans-serif" font-size="17" font-weight="600" fill="#a1a1a8">${iniciales(texto) || '?'}</text></svg>`;

const respuestaIniciales = (texto) => new Response(svgIniciales(texto), {
  headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'Vercel-CDN-Cache-Control': 'max-age=3600' },
});

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const url = new URL(request.url);
    const origen = url.searchParams.get('u') || '';
    if (!firmaValida(origen, url.searchParams.get('f') || '') || !seguro(origen)) {
      return new Response('logo no permitido', { status: 403, headers: { 'Cache-Control': 'no-cache' } });
    }
    if (sinRed()) return respuestaIniciales(url.searchParams.get('i'));
    try {
      const r = await fetch(origen, {
        headers: { 'User-Agent': AGENTE, Accept: 'image/avif,image/webp,image/png,image/*;q=0.8,*/*;q=0.5' },
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok || !seguro(r.url)) throw new Error(`respondió ${r.status}`);
      const original = await leer(r);
      const webp = await sharp(original, { limitInputPixels: 50_000_000, failOn: 'none' })
        .rotate().resize(48, 48, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
      return new Response(webp, {
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=86400',
          'Vercel-CDN-Cache-Control': 'max-age=604800, stale-while-revalidate=86400',
        },
      });
    } catch (e) {
      return respuestaIniciales(url.searchParams.get('i'));
    }
  },
};
