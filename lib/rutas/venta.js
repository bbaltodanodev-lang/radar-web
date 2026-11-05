// GET /api/venta?c=&m=&app= (§2.11): la cotización de respaldo de la v2 (compra SOL→c y venta c→SOL de m USD, con
// slippageBps=300 y, con app=pumpfun en una moneda de Pump.fun, dexes=Pump.fun,Pump.fun%20Amm). Solo lectura: nunca
// se firma ni se envía nada. CDN: max-age=30, stale-while-revalidate=30; con error, max-age=min(reintento_s, 10).
//
// - El precio de SOL sale del memo (el de /api/estado); si no hay, 1 llamada a price v3 (P4).
// - «Es de Pump.fun» con esPump() de modelo.js sobre el ent del memo (/api/estado o /api/moneda); sin ent, por el
//   sufijo «pump» del contrato.
// - Sin ruta de compra: venta_ok null; sin ruta de venta: venta_ok false. La trampa (idaVueltaPool) la calcula el
//   navegador con su ent, como en la v2.
import { esPump } from '../../web/modelo.js';
import { SOL_MINT } from '../../web/nucleo/precio.js';
import { ESQUEMAS, numero, redondeo } from '../../web/nucleo/validar.js';
import * as jupiter from '../jupiter.js';
import { leerMemo, memo } from '../memo.js';
import { bloqueError } from '../red.js';
import { CDN, cdnCorto, entrada, json } from '../respuesta.js';
import { ahora } from '../reloj.js';

const DEXES_PUMP = 'Pump.fun,Pump.fun%20Amm';

async function precioSol(presupuesto) {
  const guardado = leerMemo('sol:usd', 300);
  if (guardado && Number.isFinite(guardado.valor?.p) && guardado.valor.p > 0) return guardado.valor.p;
  const r = await jupiter.precios([SOL_MINT], { prioridad: jupiter.PRIORIDAD_JUP.venta, presupuesto });
  const p = numero(r.datos?.[SOL_MINT]?.usdPrice);
  return p !== null && p > 0 ? p : null;
}

const enteroPositivo = (x) => (typeof x === 'string' && /^[1-9][0-9]{0,30}$/.test(x)) || (Number.isSafeInteger(x) && x > 0);

/** Cotiza la ida y la vuelta. Lanza ErrorLimite (o un 5xx) si no hay hueco: así el memo no guarda el límite 30 s. */
export async function cotizarVenta(c, m, app, { presupuesto_s = 5 } = {}) {
  const presupuesto = { hasta: ahora() + presupuesto_s };
  const salida = { t: null, r: null, ruta: [], venta_ok: null, slot: null, error: null };
  const sol = await precioSol(presupuesto);
  if (sol === null) return { ...salida, error: { causa: 'sin datos', reintento_s: 5 } };
  const lamports = Math.round(m / sol * 1e9);
  const ent = leerMemo(`ent:${c}`, 600)?.valor;
  const pump = app === 'pumpfun' && (ent ? esPump(ent) : c.endsWith('pump'));
  const dexes = pump ? DEXES_PUMP : null;
  let compra = null;
  try {
    compra = (await jupiter.cotizar(SOL_MINT, c, lamports, { dexes, presupuesto })).json;
  } catch (e) {
    if (e && (e.limite || e.pendiente || e.reintentable || !e.status)) throw e;
    compra = null;                                      // otro 4xx: sin ruta
  }
  const entrada = numero(compra?.inAmount);
  const sale = compra?.outAmount;
  if (!entrada || entrada <= 0 || !enteroPositivo(sale)) {
    return { ...salida, error: { causa: pump ? 'sin ruta en Pump.fun' : 'sin ruta', reintento_s: 30 } };
  }
  const ruta = (Array.isArray(compra.routePlan) ? compra.routePlan : [])
    .map((paso) => String(paso?.swapInfo?.label || '')).slice(0, 6);
  let venta = null, tVenta = ahora();
  try {
    const rv = await jupiter.cotizar(c, SOL_MINT, String(sale), { dexes, presupuesto, espera_max_ms: 3000 });
    venta = rv.json;
    tVenta = rv.t1;
  } catch (e) {
    if (e && (e.limite || e.pendiente || e.reintentable || !e.status)) throw e;
  }
  const vuelta = numero(venta?.outAmount);
  const ok = vuelta !== null && vuelta > 0;
  return {
    t: redondeo(tVenta, 1),
    r: ok ? redondeo(vuelta / entrada, 6) : null,
    ruta,
    venta_ok: ok,
    slot: numero(venta?.contextSlot) ?? numero(compra?.contextSlot),
    error: ok ? null : { causa: 'sin ruta de venta', reintento_s: 30 },
  };
}

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.venta);
  if (e.respuesta) return e.respuesta;
  const { c, m, app } = e.valores;
  let r;
  try {
    r = await memo(`venta:${c}:${m}:${app}`, 30, () => cotizarVenta(c, m, app), { viejo_s: 0, espera_error_s: 5 });
  } catch (err) {
    r = { t: null, r: null, ruta: [], venta_ok: null, slot: null, error: bloqueError(err, 10) };
  }
  const datos = { v: 1, ahora: Math.ceil(ahora() * 10) / 10, c, m, app, ...r };
  return json(datos, { request, cdn: r.error ? cdnCorto(r.error.reintento_s) : CDN.venta });
}
