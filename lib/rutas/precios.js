// GET /api/precios?ids= (§2.5): precios de respaldo de price v3, con la hora de cada uno contra el bloque de SOL.
// CDN: max-age=5, stale-while-revalidate=5, stale-if-error=60.
//
// - ids: 1–50 contratos ordenados y sin repetir. La lista canónica (SOL + los 49 primeros del universo) va con la
//   prioridad P0 del limitador de Jupiter; las extras (≤ 5 ids, sin SOL) con P4.
// - t_precio = t_resp − Age − (blockId de SOL − blockId) × 0,4, acotado a ≤ t_resp − Age. Si la lista no trae SOL
//   y cabe, se pide también (no cuesta otra llamada) para tener su bloque; si no, la referencia es el bloque más alto.
// - slot_sol y t_sol dejan al navegador reanclar las horas con su slot_ahora. Un id que Jupiter omite no sale en m.
import * as jupiter from '../jupiter.js';
import { CDN, entrada, json, sinDatos } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { horaEnNube, SOL_MINT } from '../../web/nucleo/precio.js';
import { cifras, ESQUEMAS, maxPy, numero, redondeo } from '../../web/nucleo/validar.js';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.precios);
  if (e.respuesta) return e.respuesta;
  const ids = e.valores.ids;
  const canonica = ids.includes(SOL_MINT) || ids.length > 5;
  const pedidos = ids.includes(SOL_MINT) || ids.length >= 50 ? ids : [...ids, SOL_MINT].sort();
  let r;
  try {
    r = await jupiter.precios(pedidos, { prioridad: canonica ? jupiter.PRIORIDAD_JUP.precios : jupiter.PRIORIDAD_JUP.extras,
      presupuesto: { hasta: ahora() + 5 } });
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
