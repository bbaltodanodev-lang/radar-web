// Jupiter desde la nube (§2.3.1, §2.5, §2.6, §2.10, §2.11 y §5.4 de spec-radar-pro.md). Sin JUP_API_KEY usa
// lite-api.jup.ag con el limitador sin clave (4 cada 10 s); con ella, api.jup.ag (9 cada 10 s, D21).
//
// Prioridades del limitador (0 es la más alta): precios de respaldo canónicos 0, search del universo 1, Shield 2,
// search de la ficha y de las ★ 3, precios extra y cotizaciones 4, listas 5, búsqueda por texto 6.
//
// Una respuesta 200 vacía o con otra forma (`[]`, `{}`, `null`) de una lista o de price v3 es un error (N6 de la
// revisión): así el memo sirve la última copia buena, como con un 503, en vez de guardar «nada» como dato bueno.
import { createHash } from 'node:crypto';
import { memo } from './memo.js';
import { baseJupiter, ErrorFuente, pedir } from './red.js';

export const PRIORIDAD_JUP = Object.freeze({ precios: 0, universo: 1, shield: 2, ficha: 3, extras: 4, venta: 4, listas: 5,
  buscar: 6 });
// Las cuatro listas de §2.3.1: [categoría, intervalo, límite].
export const LISTAS = Object.freeze([['toptrending', '1h', 100], ['toporganicscore', '1h', 100], ['toptraded', '1h', 100],
  ['toptrending', '5m', 50]]);

const huella = (texto) => createHash('sha1').update(texto).digest('base64url').slice(0, 16);
const comoLista = (json) => (Array.isArray(json) ? json : []);

// La lista de una respuesta que tiene que traer algo; si no, ErrorFuente.
function listaLlena(r) {
  if (!Array.isArray(r.json) || !r.json.length) throw new ErrorFuente('jup', r.status, 'respuesta vacía');
  return r.json;
}

/** Una lista de Jupiter (memo de 120 s, P5) → {tokens, t}, con t = t_resp − Age. Vacía: ErrorFuente. */
export function lista(categoria, intervalo, limite, { presupuesto = null } = {}) {
  return memo(`jup:lista:${categoria}:${intervalo}`, 120, async () => {
    const r = await pedir(`${baseJupiter()}/tokens/v2/${categoria}/${intervalo}?limit=${limite}`,
      { prioridad: PRIORIDAD_JUP.listas, presupuesto });
    return { tokens: listaLlena(r), t: r.t1 - r.age };
  });
}

/** Las cuatro listas, cada una {tokens, t} o null si no hay ni copia. */
export async function listas({ presupuesto = null } = {}) {
  const r = await Promise.allSettled(LISTAS.map(([c, i, l]) => lista(c, i, l, { presupuesto })));
  return r.map((x) => (x.status === 'fulfilled' ? x.value : null));
}

/** tokens/v2/search con una lista de contratos → {tokens, t1, t_resp, age} (t1 = t_resp − Age, §2.3.1). La clave del
 *  memo es la lista sin repetir y en orden. viejo_s: hasta cuándo vale la copia si falla (120 s en /api/estado). */
export function search(mints, { prioridad = PRIORIDAD_JUP.universo, memo_s = 5, viejo_s = 120, espera_error_s = 10,
  presupuesto = null, espera_max_ms = 1000 } = {}) {
  const ids = [...new Set(mints)].sort();
  return memo(`jup:search:${huella(ids.join(','))}`, memo_s, async () => {
    const r = await pedir(`${baseJupiter()}/tokens/v2/search?query=${ids.join(',')}`, { prioridad, presupuesto, espera_max_ms });
    return { tokens: comoLista(r.json), t1: r.t1 - r.age, t_resp: r.t1, age: r.age };
  }, { viejo_s, espera_error_s });
}

/** Búsqueda por texto (/api/buscar; memo de 60 s, P6) → la lista de tokens. */
export function buscarTexto(q, { presupuesto = null } = {}) {
  return memo(`jup:buscar:${q.toLowerCase()}`, 60, async () => {
    const r = await pedir(`${baseJupiter()}/tokens/v2/search?query=${encodeURIComponent(q)}`,
      { prioridad: PRIORIDAD_JUP.buscar, presupuesto });
    return comoLista(r.json);
  });
}

/** ultra/v1/shield de un lote (≤ 20) → {warnings, t}. Sin memo: quien llama guarda cada moneda (§2.3.1). */
export async function shield(mints, { presupuesto = null, espera_max_ms = 1000 } = {}) {
  const r = await pedir(`${baseJupiter()}/ultra/v1/shield?mints=${mints.join(',')}`,
    { prioridad: PRIORIDAD_JUP.shield, presupuesto, espera_max_ms });
  const avisos = r.json && typeof r.json === 'object' && r.json.warnings && typeof r.json.warnings === 'object' ? r.json.warnings : {};
  return { warnings: avisos, t: r.t1 };
}

/** price/v3 (memo de 5 s por lista) → {datos, t_resp, age}. Sin ningún precio: ErrorFuente. */
export function precios(ids, { prioridad = PRIORIDAD_JUP.precios, presupuesto = null } = {}) {
  const lista = [...ids];
  return memo(`jup:precios:${huella(lista.join(','))}`, 5, async () => {
    const r = await pedir(`${baseJupiter()}/price/v3?ids=${lista.join(',')}`, { prioridad, presupuesto });
    const datos = r.json && typeof r.json === 'object' && !Array.isArray(r.json) ? r.json : {};
    // Quien llama siempre pide SOL: sin ningún precio, la respuesta no vale.
    if (!Object.values(datos).some((d) => d && typeof d === 'object' && Number(d.usdPrice) > 0)) {
      throw new ErrorFuente('jup', r.status, 'respuesta vacía');
    }
    return { datos, t_resp: r.t1, age: r.age };
  }, { espera_error_s: 5 });
}

/** swap/v1/quote (solo lectura: nunca se firma ni se envía nada) → {json, t1}. */
export async function cotizar(entrada, salida, monto, { dexes = null, presupuesto = null, espera_max_ms = 1000 } = {}) {
  const extra = dexes ? `&dexes=${dexes}` : '';
  const r = await pedir(`${baseJupiter()}/swap/v1/quote?inputMint=${entrada}&outputMint=${salida}&amount=${monto}&slippageBps=300${extra}`,
    { prioridad: PRIORIDAD_JUP.venta, presupuesto, espera_max_ms });
  return { json: r.json, t1: r.t1 };
}
