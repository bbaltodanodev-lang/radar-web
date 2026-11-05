// GET /api/velas?c=&p=&r=1m|15m (§2.8): velas de GeckoTerminal con los huecos rellenados. CDN: r=1m max-age=60,
// stale-while-revalidate=120; r=15m max-age=300, stale-while-revalidate=600; con un bloque en error,
// max-age=min(reintento_s, 10).
import { fichaVelas } from '../ficha.js';
import { deResultado, entrada } from '../respuesta.js';
import { ESQUEMAS } from '../../web/nucleo/validar.js';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.velas);
  if (e.respuesta) return e.respuesta;
  const { c, p, r } = e.valores;
  return deResultado(request, await fichaVelas(c, p, r));
}
