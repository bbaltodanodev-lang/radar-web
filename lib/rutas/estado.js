// GET /api/estado (§2.3): la foto del universo. CDN: max-age=10, stale-while-revalidate=10, stale-if-error=600.
// ETag "r-<int(generado × 1000)>" y 304 con If-None-Match. La construcción se comparte 5 s dentro de la instancia
// (dos MISS a la vez hacen una sola) y, si falla, vale la anterior de ≤ 120 s. Sin universo: 503.
import { construirEstado } from '../estado.js';
import { memo } from '../memo.js';
import { CDN, entrada, json, sinDatos } from '../respuesta.js';
import { ESQUEMAS } from '../../web/nucleo/validar.js';

export const etagDe = (estado) => `"r-${Math.trunc(estado.generado * 1000)}"`;

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.estado);
  if (e.respuesta) return e.respuesta;
  let estado;
  try {
    estado = await memo('estado:construido', 5, () => construirEstado(), { viejo_s: 120, espera_error_s: 5 });
  } catch {
    return sinDatos(request, 20);
  }
  return json(estado, { request, cdn: CDN.estado, etag: etagDe(estado) });
}
