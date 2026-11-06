// GeckoTerminal desde la nube (§2.3.1, §2.6–§2.8 y §5.4 de spec-radar-pro.md): limitador de 6 por minuto con 4 s
// entre llamadas y pausa de 60 s tras un 429. Prioridades (0 es la más alta): tendencias, tops, info, pool, velas de
// 1 min, velas de 15 min y operaciones. Las velas de las ★ en segundo plano piden la misma URL que las de 15 min de
// la ficha, así que van con su prioridad (el CDN las comparte).
//
// Cada página tiene su memo: con 4 s entre llamadas, las 3 páginas de tendencias no caben en una sola construcción
// de /api/estado (8 s); las que no entran se piden en la siguiente y, mientras, vale su copia.
//
// Una página sin `data` (o una de tendencias o tops con la lista vacía) es un error (N6 de la revisión): así vale la
// última copia buena, como con un 503, en vez de guardar «nada» como dato bueno.
import { memo } from './memo.js';
import { ErrorFuente, pedir } from './red.js';

export const PRIORIDAD_GT = Object.freeze({ tendencias: 0, tops: 1, info: 2, pool: 3, velas_1m: 4, velas_15m: 5, trades: 6 });
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';

export const PAGINAS_TENDENCIAS = Object.freeze([
  ['gt:tendencias:1', `${GT}/trending_pools?page=1&include=base_token`],
  ['gt:tendencias:2', `${GT}/trending_pools?page=2&include=base_token`],
  ['gt:nuevas:1', `${GT}/new_pools?page=1&include=base_token`],
]);
export const PAGINAS_TOPS = Object.freeze(['pump-fun', 'pumpswap'].map((dex) =>
  [`gt:tops:${dex}`, `${GT}/dexes/${dex}/pools?page=1&sort=h24_volume_usd_desc&include=base_token`]));

const objeto = (json) => (json && typeof json === 'object' && !Array.isArray(json) ? json : {});

function pagina(clave, url, ttl, prioridad, { presupuesto = null, espera_max_ms = 1000, lista = false } = {}) {
  return memo(clave, ttl, async () => {
    const r = await pedir(url, { prioridad, presupuesto, espera_max_ms });
    const json = objeto(r.json);
    const data = json.data;
    if (!data || typeof data !== 'object' || (lista && (!Array.isArray(data) || !data.length))) {
      const err = new ErrorFuente('gt', r.status, 'respuesta vacía');
      err.reintento_s = ttl; // se vuelve a pedir a su ritmo de siempre (con los fixtures, los tops vienen vacíos)
      throw err;
    }
    return { json, t: r.t1 - r.age };
  });
}

async function paginas(lista, ttl, prioridad, opciones) {
  const r = await Promise.allSettled(lista.map(([clave, url]) => pagina(clave, url, ttl, prioridad, { ...opciones, lista: true })));
  return r.map((x) => (x.status === 'fulfilled' ? x.value : null));
}

/** Tendencias (2 páginas) y recién creadas (1), memo de 120 s cada una → [{json, t} | null, …]. */
export const tendencias = (opciones = {}) => paginas(PAGINAS_TENDENCIAS, 120, PRIORIDAD_GT.tendencias, opciones);

/** Lo más operado en Pump.fun y en PumpSwap, memo de 300 s cada una → [{json, t} | null, …]. */
export const tops = (opciones = {}) => paginas(PAGINAS_TOPS, 300, PRIORIDAD_GT.tops, opciones);

/** tokens/{c}/info (memo de 600 s) → {json, t}. */
export const info = (c, opciones = {}) => pagina(`gt:info:${c}`, `${GT}/tokens/${c}/info`, 600, PRIORIDAD_GT.info, opciones);

/** pools/{p} con base_token y dex (memo de 60 s) → {json, t}. */
export const pool = (p, opciones = {}) => pagina(`gt:pool:${p}`, `${GT}/pools/${p}?include=base_token,dex`, 60, PRIORIDAD_GT.pool,
  opciones);

/** pools/{p}/trades (las 300 últimas; memo de 60 s) → {json, t}. */
export const operaciones = (p, opciones = {}) => pagina(`gt:trades:${p}`, `${GT}/pools/${p}/trades`, 60, PRIORIDAD_GT.trades,
  opciones);

/** Velas del pool p para el token c (§2.8): r = «1m» (60 de 1 min, memo 60 s), «15m» (673 de 15 min, memo 300 s) o «1h»
 *  (169 de 1 h, el respaldo si P0-6 hubiera fallado) → {json, t}. */
export function velas(p, c, r, opciones = {}) {
  if (r === '1m') {
    return pagina(`gt:velas:1m:${p}:${c}`, `${GT}/pools/${p}/ohlcv/minute?aggregate=1&limit=60&token=${c}`, 60,
      PRIORIDAD_GT.velas_1m, opciones);
  }
  if (r === '1h') {
    return pagina(`gt:velas:1h:${p}:${c}`, `${GT}/pools/${p}/ohlcv/hour?aggregate=1&limit=169&token=${c}`, 300,
      PRIORIDAD_GT.velas_15m, opciones);
  }
  return pagina(`gt:velas:15m:${p}:${c}`, `${GT}/pools/${p}/ohlcv/minute?aggregate=15&limit=673&token=${c}`, 300,
    PRIORIDAD_GT.velas_15m, opciones);
}

/** Velas de 1 h de las últimas 24 h (la ficha de la primera web pública; memo de 120 s) → {json, t}. */
export const velasV1 = (p, c, opciones = {}) => pagina(`gt:velas:v1:${p}:${c}`, `${GT}/pools/${p}/ohlcv/hour?limit=24&token=${c}`,
  120, PRIORIDAD_GT.velas_1m, opciones);

/** Los atributos de cada pool de unas páginas de GT, por contrato del token base (el primero que aparece) →
 *  Map(contrato → {atributos, t}). */
export function atributosPorContrato(lista) {
  const salida = new Map();
  for (const p of lista) {
    if (!p) continue;
    for (const pool of Array.isArray(p.json?.data) ? p.json.data : []) {
      const base = String(pool?.relationships?.base_token?.data?.id || '');
      const contrato = base.includes('_') ? base.slice(base.indexOf('_') + 1) : '';
      if (contrato && !salida.has(contrato) && pool.attributes && typeof pool.attributes === 'object') {
        salida.set(contrato, { atributos: pool.attributes, t: p.t });
      }
    }
  }
  return salida;
}
