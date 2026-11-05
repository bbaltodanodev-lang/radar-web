// GET /api/hora (§2.13): la hora del servidor, sin caché (Cache-Control: no-store, sin Vercel-CDN-Cache-Control).
// El navegador la pide 3 veces al abrir y cada 10 min, y toma el desfase de la muestra con menor rtt.
import { entrada, json } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { ESQUEMAS } from '../../web/nucleo/validar.js';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.hora);
  if (e.respuesta) return e.respuesta;
  return json({ ahora: Math.round(ahora() * 1000) / 1000 }, { request, noStore: true });
}
