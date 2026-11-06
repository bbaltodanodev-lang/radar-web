// GET /api/precios?ids= (§2.5): precios de respaldo de price v3, con la hora de cada uno contra el bloque de SOL.
// CDN: max-age=5, stale-while-revalidate=5, stale-if-error=60.
//
// - ids: 1–50 contratos ordenados y sin repetir. La prioridad del limitador de Jupiter no la elige quien pide (S1/N5
//   de la revisión: con «lleva SOL o más de 5 ids», cualquier lista inventada se llevaba la P0 y dejaba sin hueco a
//   search del universo y a Shield). La decide tipoListaPrecios() de lib/estado.js:
//   · la canónica del último estado de la instancia (SOL + los 49 primeros) → P0;
//   · más de 5 ids, todos de estados recientes (la canónica de un estado algo anterior o de otra instancia) → se
//     responde con la llamada de la canónica actual (P0, la misma clave del memo para todas): los ids que ya no están
//     en ella no salen en m. Así ninguna lista distinta gasta otra llamada a Jupiter;
//   · ≤ 5 ids (extras: la ficha y las ★ fuera de la canónica) → P4, con su propia llamada;
//   · más de 5 ids sin estado reciente en la instancia (recién arrancada) → P4, con su propia llamada (si lleva SOL);
//   · cualquier otra lista de más de 5 → 400 «ids no válidos», sin llamar a nadie.
// - t_precio = t_resp − Age − (blockId de SOL − blockId) × 0,4, acotado a ≤ t_resp − Age. Si la lista no trae SOL,
//   se pide también (no cuesta otra llamada) para tener su bloque.
// - slot_sol y t_sol dejan al navegador reanclar las horas con su slot_ahora. Un id que Jupiter omite no sale en m.
import { tipoListaPrecios } from '../estado.js';
import * as jupiter from '../jupiter.js';
import { CDN, entrada, error, json, sinDatos } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { horaEnNube, SOL_MINT } from '../../web/nucleo/precio.js';
import { cifras, ESQUEMAS, maxPy, numero, redondeo } from '../../web/nucleo/validar.js';

export const EXTRAS_MAX = 5;

/** Qué se le pide a Jupiter para una lista y con qué prioridad → {pedidos, prioridad} o null (400). */
export function planPrecios(ids, t = ahora()) {
  const { tipo, canonica } = tipoListaPrecios(ids, t);
  if (tipo === 'canonica' || (tipo === 'conocida' && ids.length > EXTRAS_MAX)) {
    return { pedidos: canonica, prioridad: jupiter.PRIORIDAD_JUP.precios };
  }
  if (ids.length <= EXTRAS_MAX) {
    return { pedidos: ids.includes(SOL_MINT) ? ids : [...ids, SOL_MINT].sort(), prioridad: jupiter.PRIORIDAD_JUP.extras };
  }
  if (tipo === 'sin_estado' && ids.includes(SOL_MINT)) return { pedidos: ids, prioridad: jupiter.PRIORIDAD_JUP.extras };
  return null;
}

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.precios);
  if (e.respuesta) return e.respuesta;
  const ids = e.valores.ids;
  const plan = planPrecios(ids);
  if (!plan) return error(400, 'ids no válidos', { request });
  let r;
  try {
    r = await jupiter.precios(plan.pedidos, { prioridad: plan.prioridad, presupuesto: { hasta: ahora() + 5 } });
  } catch (err) {
    return sinDatos(request, err && err.limite ? err.reintento_s : 20);
  }
  const { datos, t_resp, age } = r;
  const sol = datos[SOL_MINT] && typeof datos[SOL_MINT] === 'object' ? datos[SOL_MINT] : null;
  const bloques = Object.values(datos).map((d) => numero(d?.blockId)).filter((b) => b !== null);
  const slotSol = sol ? numero(sol.blockId) : null;
  const referencia = slotSol ?? (bloques.length ? bloques.reduce(maxPy) : null);
  const pSol = sol ? numero(sol.usdPrice) : null;
  const tSol = slotSol !== null ? horaEnNube(t_resp, age, slotSol, referencia) : null;
  const m = {};
  for (const id of ids) {
    if (id === SOL_MINT) continue;
    const d = datos[id];
    const p = numero(d?.usdPrice), b = numero(d?.blockId);
    if (p === null || p <= 0 || b === null) continue;
    m[id] = [cifras(p), redondeo(horaEnNube(t_resp, age, b, referencia), 1), 'j', null, null];
  }
  return json({
    v: 1,
    ahora: Math.ceil(ahora() * 10) / 10,
    sol: pSol !== null && pSol > 0 && tSol !== null ? [cifras(pSol), redondeo(tSol, 1)] : null,
    slot_sol: slotSol,
    t_sol: tSol !== null ? redondeo(tSol, 1) : null,
    m,
  }, { request, cdn: CDN.precios });
}
