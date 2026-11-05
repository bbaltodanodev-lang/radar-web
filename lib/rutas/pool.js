// GET /api/pool?c=&p=&trades=0|1 (§2.7): lapsos del pool (m5…h24) de GeckoTerminal y, con trades=1, el último
// minuto de operaciones. CDN: max-age=60, stale-while-revalidate=120, stale-if-error=600; con un bloque en error,
// max-age=min(reintento_s, 10). Si el pool no es de esa moneda: 400; si GT no lo conoce: 404.
import { fichaPool } from '../ficha.js';
import { deResultado, entrada } from '../respuesta.js';
import { ESQUEMAS } from '../../web/nucleo/validar.js';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.pool);
  if (e.respuesta) return e.respuesta;
  const { c, p, trades } = e.valores;
  return deResultado(request, await fichaPool(c, p, trades === 1));
}
