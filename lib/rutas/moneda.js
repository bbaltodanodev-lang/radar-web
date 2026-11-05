// GET /api/moneda (§2.6):
// - ?c=<contrato>: la ficha v2 (lib/ficha.js → fichaMoneda). CDN: max-age=30, stale-while-revalidate=60,
//   stale-if-error=600; con «pendiente», max-age=5; con un bloque en error, max-age=min(reintento_s, 10).
// - ?contrato=&pool=: la ficha de la primera web pública (/v1/), con los mismos campos que antes; ahora pasa por el
//   limitador de GeckoTerminal y sin el tope propio de 30 fichas por minuto. pool puede ir vacío (así la pide /v1/).
//   CDN: max-age=120, stale-while-revalidate=600, como antes. Si no se puede armar, {contrato, sin_datos: true}
//   (también como antes), cacheado 10 s.
import { detalleMoneda } from '../fuentes.js';
import { fichaMoneda } from '../ficha.js';
import { CDN, cdnCorto, deResultado, entrada, error, json } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { ERRORES, ESQUEMAS, validarMint } from '../../web/nucleo/validar.js';

// La ficha v1 admite pool vacío (la primera web lo manda así si no lo sabe).
const ESQUEMA_V1 = {
  contrato: ESQUEMAS.moneda_v1.contrato,
  pool: { requerido: false, validar: (t) => (t === undefined || t === '' ? { ok: true, valor: '' } : validarMint(t, ERRORES.pool)) },
};

export async function responder(request, url) {
  const v1 = url.searchParams.has('contrato');
  const e = entrada(request, url, v1 ? ESQUEMA_V1 : ESQUEMAS.moneda);
  if (e.respuesta) return e.respuesta;
  if (!v1) return deResultado(request, await fichaMoneda(e.valores.c));
  const { contrato, pool } = e.valores;
  let detalle;
  try {
    detalle = await detalleMoneda(contrato, pool, { presupuesto: { hasta: ahora() + 6 } });
  } catch {
    return json({ contrato, sin_datos: true }, { request, cdn: cdnCorto(10) });
  }
  if (detalle.error) return error(400, detalle.error, { request });
  return json(detalle, { request, cdn: CDN.moneda_v1 });
}
