// Hora y elección del precio (§2.3 y §3.4 de spec-radar-v2.md; §2.3.1, §2.5 y §3.5 de spec-radar-pro.md).
//
// Traducción fiel de monitor/diseno/generar_ejemplos.py (Vivo.slot_ahora, hora_de_bloque y elegir_precio): mismos
// nombres en camelCase y las mismas operaciones en el mismo orden. La moneda quieta y el arranque (§3.5 de la v2)
// están en aplicarPrecios() de ent.js, que traduce HiloPrecios.aplicar de monitor_v2.py.
//
// Módulo ES puro (sin DOM, sin red y sin node:), compartido por el navegador y las funciones de Vercel.
//
// `vivo` es un objeto con los mismos campos que Vivo de monitor_v2.py (crearVivo()); sus mapas pueden ser objetos
// o Map. Las tuplas de Python son listas: precios[mint] = [precio, t_precio, fuente, block_id], sol = [precio, t,
// c24] y slots = [[slot, t_obs], …].
import { clave, finito, leer, maxPy, minPy, numero, o, obtener, verdadero } from './validar.js';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const ESTABLES = Object.freeze(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);        // USDC, USDT
export const SEG_POR_SLOT = 0.4;
export const RETRASO_DEX_S = 15;
export const MAX_SLOTS = 20;
export const PRECIO_SI = 30;

/** Estado vivo vacío, con los campos de Vivo (§3.4 de la v2) que usan construirEnt y las funciones aplicar*. */
export function crearVivo() {
  const mapa = () => Object.create(null);
  return {
    precios: mapa(), sol: null, slots: [], jup: mapa(), dex: mapa(), shield: mapa(), gt_info: mapa(),
    velas: mapa(), venta: mapa(), ents: mapa(),
  };
}

const observaciones = (obs) => (Array.isArray(obs) ? obs : obs && Array.isArray(obs.slots) ? obs.slots : []);

/** Apunta una observación de slot (contextSlot de una cotización o blockId de SOL), como mucho 20. */
export function observarSlot(vivo, slot, tObs) {
  if (!vivo || !Array.isArray(vivo.slots)) return;
  vivo.slots.push([slot, tObs]);
  while (vivo.slots.length > MAX_SLOTS) vivo.slots.shift();
}

/** Vivo.slot_ahora: máx(slot + (t − t_obs)/0,4) sobre las observaciones de los últimos 10 min; null si no hay.
 *  `obs` es la lista de [slot, t_obs] o el propio vivo. */
export function slotAhora(obs, t) {
  let mejor = null;
  for (const par of observaciones(obs)) {
    if (!Array.isArray(par) || par.length < 2) continue;
    const [s, tObs] = par;
    if (t - tObs <= 600) {
      const estimado = s + (t - tObs) / SEG_POR_SLOT;
      mejor = mejor === null ? estimado : maxPy(mejor, estimado);
    }
  }
  return mejor;
}

/** hora_de_bloque: t1 − (slot_ahora(t1) − blockId) × 0,4, acotada a ≤ t1. Mientras slot_ahora sea null
 *  (arranque) se usa `respaldo` (el blockId más alto del lote); sin nada, t1. */
export function horaDeBloque(obs, t1, blockId, respaldo = null) {
  let actual = slotAhora(obs, t1);
  if (actual === null) actual = respaldo;
  if (actual === null || actual === undefined || finito(blockId) === null) return t1;
  if (typeof actual !== 'number') throw new TypeError('respaldo no numérico');   // como Python
  return minPy(t1, t1 - (actual - blockId) * SEG_POR_SLOT);
}

/** La hora del precio en la nube (§2.3.1 y §2.5): t_resp − Age − (referencia − blockId) × 0,4, acotada a
 *  ≤ t_resp − Age, donde `referencia` es el blockId más alto del lote (search) o el de SOL (price v3) y Age, la
 *  cabecera de la respuesta de Jupiter (0 si no viene). Es horaDeBloque sin observaciones. */
export function horaEnNube(tResp, age, blockId, referencia) {
  const a = numero(age);                                  // la cabecera llega como texto
  const t1 = tResp - (a !== null && a > 0 ? a : 0);
  return horaDeBloque([], t1, blockId, finito(referencia));
}

/** Reanclaje de /api/precios en el navegador (§2.5): delta = (ahora − (slot_ahora − slot_sol) × 0,4) − t_sol, que
 *  se suma a cada t_precio (acotado a ≤ ahora). Sin slot_ahora (o con datos que no son números), 0. */
export function deltaReanclaje(slotSol, tSol, obs, ahora) {
  const actual = slotAhora(obs, ahora);
  if (actual === null || finito(slotSol) === null || finito(tSol) === null || finito(ahora) === null) return 0;
  const delta = (ahora - (actual - slotSol) * SEG_POR_SLOT) - tSol;
  return Number.isFinite(delta) ? delta : 0;
}

export const reanclar = (tPrecio, delta, ahora) => minPy(ahora, tPrecio + delta);

/** elegir_precio: [precio, t_precio, fuente] del precio más reciente y válido entre price v3 («j»), search («s») y
 *  DexScreener («d»). Price v3 se prefiere siempre que tenga precioSi s o menos. null si no hay ninguno válido.
 *  Lanza (como Python) si los datos de vivo no tienen la forma esperada; construirEnt lo atrapa. */
export function elegirPrecio(vivo, mint, ahora, precioSi = PRECIO_SI) {
  const opciones = [];
  const p = leer(vivo.precios, mint);
  if (verdadero(p) && finito(clave(p, 0)) !== null && clave(p, 0) > 0 && finito(clave(p, 1)) !== null) {
    if (ahora - clave(p, 1) <= precioSi) return [clave(p, 0), clave(p, 1), 'j'];
    opciones.push([clave(p, 1), clave(p, 0), 'j']);
  }
  const j = o(leer(vivo.jup, mint), {});
  if (finito(obtener(j, 'precio')) !== null && clave(j, 'precio') > 0 && finito(obtener(j, 't_precio')) !== null) {
    opciones.push([clave(j, 't_precio'), clave(j, 'precio'), 's']);
  }
  const d = o(leer(vivo.dex, mint), {});
  if (finito(obtener(d, 'precio')) !== null && clave(d, 'precio') > 0 && finito(obtener(d, 't_dato')) !== null) {
    opciones.push([clave(d, 't_dato'), clave(d, 'precio'), 'd']);
  }
  if (opciones.length === 0) return null;
  let mejor = opciones[0];                       // a igual hora gana el primero: j, s, d
  for (const op of opciones.slice(1)) if (op[0] > mejor[0]) mejor = op;
  const [t, precio, fuente] = mejor;
  return [precio, t, fuente];
}
