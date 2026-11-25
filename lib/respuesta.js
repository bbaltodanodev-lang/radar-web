// Respuestas de la API (§2.1, §2.2 y §8.4 de spec-radar-pro.md): JSON saneado y sin espacios, gzip propio, ETag,
// cabeceras de caché y errores.
//
// - Al navegador siempre le llega Cache-Control: public, max-age=0, must-revalidate (salvo /api/hora: no-store). La
//   caché del CDN va en Vercel-CDN-Cache-Control.
// - Toda respuesta lleva Content-Type JSON, X-Content-Type-Options, Server-Timing (ms en terceros y total) y
//   X-Radar-Instancia. X-Robots-Tag: noindex lo pone vercel.json.
// - Con Accept-Encoding: gzip, el cuerpo va comprimido aquí (nivel 6) con Content-Encoding y Vary (P0-8 dirá si el
//   CDN guarda la variante comprimida).
// - ETag + If-None-Match → 304 sin cuerpo. HEAD → las mismas cabeceras, sin cuerpo.
import { gzipSync } from 'node:zlib';
import { sanearJson } from '../web/nucleo/ent.js';
import { validarConsulta } from '../web/nucleo/validar.js';
import { contextoActual, INSTANCIA } from './registro.js';
import { ahora } from './reloj.js';

// Vercel-CDN-Cache-Control de cada ruta con un 200 (tabla de §2.1).
export const CDN = Object.freeze({
  estado: 'max-age=10, stale-while-revalidate=10, stale-if-error=600',
  precios: 'max-age=5, stale-while-revalidate=5, stale-if-error=60',
  moneda: 'max-age=30, stale-while-revalidate=60, stale-if-error=600',
  moneda_pendiente: 'max-age=5',
  moneda_v1: 'max-age=120, stale-while-revalidate=600',
  pool: 'max-age=60, stale-while-revalidate=120, stale-if-error=600',
  velas_1m: 'max-age=60, stale-while-revalidate=120',
  velas_15m: 'max-age=300, stale-while-revalidate=600',
  seguidas: 'max-age=30, stale-while-revalidate=60',
  buscar: 'max-age=60, stale-while-revalidate=300',
  venta: 'max-age=30, stale-while-revalidate=30',
  grandes: 'max-age=10, stale-while-revalidate=20',
  salud: 'max-age=10',
  no_encontrada: 'max-age=60',
});

/** Una respuesta con un bloque en error: max-age = min(reintento_s, 10), sin stale-while-revalidate (§2.1). */
export const cdnCorto = (reintento_s) => `max-age=${Math.max(1, Math.min(10, Math.ceil(Number(reintento_s) || 10)))}`;

const NAVEGADOR = 'public, max-age=0, must-revalidate';

function serverTiming() {
  const c = contextoActual();
  if (!c) return 'up;dur=0, total;dur=0';
  const total = Math.max(0, (ahora() - c.inicio) * 1000);
  return `up;dur=${Math.round(c.ms_up)}, total;dur=${Math.round(total)}`;
}

// Accept-Encoding con gzip (o *) y sin q=0.
function aceptaGzip(request) {
  const valor = request?.headers?.get('accept-encoding') || '';
  return valor.split(',').some((parte) => {
    const [nombre, ...parametros] = parte.split(';').map((x) => x.trim().toLowerCase());
    if (nombre !== 'gzip' && nombre !== '*') return false;
    const q = parametros.find((p) => p.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
}

function coincideEtag(request, etag) {
  const pedido = request?.headers?.get('if-none-match');
  if (!pedido || !etag) return false;
  if (pedido.trim() === '*') return true;
  return pedido.split(',').map((x) => x.trim().replace(/^W\//, '')).includes(etag);
}

function cabecerasBase({ cdn = null, noStore = false, etag = null, extra = {} } = {}) {
  const h = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': noStore ? 'no-store' : NAVEGADOR,
    Vary: 'Accept-Encoding',
    'Server-Timing': serverTiming(),
    'X-Radar-Instancia': INSTANCIA.id,
  });
  if (cdn && !noStore) h.set('Vercel-CDN-Cache-Control', cdn);
  if (etag) h.set('ETag', etag);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null) h.set(k, String(v));
  return h;
}

function cuerpo(request, datos, h) {
  const texto = JSON.stringify(datos);
  if (aceptaGzip(request)) {
    h.set('Content-Encoding', 'gzip');
    return gzipSync(Buffer.from(texto, 'utf8'), { level: 6 });
  }
  return texto;
}

/** 200 (u otro código) con `datos` en JSON. cdn: valor de Vercel-CDN-Cache-Control; etag: con If-None-Match, 304. */
export function json(datos, { request = null, status = 200, cdn = null, etag = null, noStore = false, cabeceras = {} } = {}) {
  const h = cabecerasBase({ cdn, noStore, etag, extra: cabeceras });
  if (etag && coincideEtag(request, etag)) return new Response(null, { status: 304, headers: h });
  const b = cuerpo(request, sanearJson(datos), h);
  return new Response(request?.method === 'HEAD' ? null : b, { status, headers: h });
}

/** {"error": texto} con su código real (§2.2). 404 se cachea 60 s; 503 lleva Retry-After y no se cachea. */
export function error(codigo, texto, { request = null, cdn = null, retry = null, allow = null } = {}) {
  const extra = {};
  if (retry !== null) extra['Retry-After'] = Math.max(1, Math.ceil(retry));
  if (allow) extra.Allow = allow;
  const cdnFinal = cdn || (codigo === 404 ? CDN.no_encontrada : null);
  const h = cabecerasBase({ cdn: cdnFinal, noStore: codigo === 503 || codigo === 405 || codigo === 429, extra });
  const b = cuerpo(request, { error: texto }, h);
  return new Response(request?.method === 'HEAD' ? null : b, { status: codigo, headers: h });
}

/** null si el método está permitido; si no, el 405 con Allow. */
export function metodo(request, permitidos = ['GET', 'HEAD']) {
  if (permitidos.includes(request.method)) return null;
  return error(405, 'método no permitido', { request, allow: permitidos.join(', ') });
}

/** 503 «sin datos, reintenta en N s» (no se cachea). */
export const sinDatos = (request, reintento_s = 20) => error(503, `sin datos, reintenta en ${Math.max(1, Math.ceil(reintento_s))} s`,
  { request, retry: reintento_s });

/** Lo común al principio de cada ruta: el método y los parámetros (§2.2, con `ruta` como la pone el rewrite).
 *  → {valores} o {respuesta} (el 405 o el 400 ya armados). */
export function entrada(request, url, esquema, { permitidos = ['GET', 'HEAD'] } = {}) {
  const m = metodo(request, permitidos);
  if (m) return { respuesta: m };
  const v = validarConsulta(url.searchParams, esquema, { conRuta: true });
  if (!v.ok) return { respuesta: error(400, v.error, { request }) };
  return { valores: v.valor };
}

/** El resultado de una función de lib/ficha.js ({status, datos, cdn} o {status, error}) como respuesta. */
export function deResultado(request, r) {
  if (r.status === 200) return json(r.datos, { request, cdn: r.cdn });
  if (r.status === 503) return sinDatos(request, r.reintento_s ?? 20);
  return error(r.status, r.error, { request });
}
