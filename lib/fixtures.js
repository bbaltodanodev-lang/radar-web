// RADAR_FUENTE=fixtures (§8.7 de spec-radar-pro.md): las funciones responden con las respuestas reales guardadas en
// pruebas/datos/ (de T1) y no sale ninguna petición a terceros. Lo usan las previews, npm run dev y las pruebas.
//
// responderFixture(url, t) → {status, json, headers} con la forma de la API de verdad:
// - Jupiter: listas, search (por contratos o por texto), Shield, price v3 y quote (sintética: r = 0,962);
// - DexScreener: tokens/v1 y la búsqueda del Radar GTA;
// - GeckoTerminal: tendencias (el pool de GTA6), tops (vacíos), info, pool (el de GTA6, o uno armado con el par de
//   DexScreener), operaciones y velas (de 1 min, o juntadas en 15 min y en 1 h);
// - Binance (ticker de 24 h y con ventana), CoinGecko (bitcoin; tendencias vacías). Binance futuros y Yahoo: 404.
// Las velas y las operaciones se mueven a la hora actual (en pasos de 15 min las velas), para que los lapsos y el
// relleno tengan sentido. Las fechas de nacimiento (createdAt, firstPool.createdAt, pairCreatedAt) se corren con el
// mismo desfase que updatedAt: así la edad de cada moneda sale como cuando se guardó (Stonkies ≈ 9 min, no 46 h) y
// las tarjetas no dicen «no existía» de lo que ya existía. Lo que no hay se arma sin inventar cifras (null) o responde
// 404.
//
// Los archivos van con new URL(literal, import.meta.url) para que Vercel los incluya en la función.
import { readFileSync } from 'node:fs';
import { esMint } from '../web/nucleo/validar.js';
import { SOL_MINT } from '../web/nucleo/precio.js';

const ARCHIVOS = {
  jup_lista: new URL('../pruebas/datos/fixtures/jup_lista.json', import.meta.url),
  jup_search: new URL('../pruebas/datos/fixtures/jup_search.json', import.meta.url),
  jup_price: new URL('../pruebas/datos/fixtures/jup_price.json', import.meta.url),
  jup_price_curva: new URL('../pruebas/datos/fixtures/jup_price_curva.json', import.meta.url),
  jup_quote: new URL('../pruebas/datos/fixtures/jup_quote.json', import.meta.url),
  jup_shield: new URL('../pruebas/datos/fixtures/jup_shield.json', import.meta.url),
  dex_tokens: new URL('../pruebas/datos/fixtures/dex_tokens.json', import.meta.url),
  gt_ohlcv: new URL('../pruebas/datos/fixtures/gt_ohlcv.json', import.meta.url),
  bn_24hr: new URL('../pruebas/datos/fixtures-pro/bn_24hr.json', import.meta.url),
  bn_ventana_30m: new URL('../pruebas/datos/fixtures-pro/bn_ventana_30m.json', import.meta.url),
  cg_bitcoin: new URL('../pruebas/datos/fixtures-pro/cg_bitcoin.json', import.meta.url),
  dex_tokens_redes: new URL('../pruebas/datos/fixtures-pro/dex_tokens_redes.json', import.meta.url),
  gt_429: new URL('../pruebas/datos/fixtures-pro/gt_429.json', import.meta.url),
  gt_info_gta6: new URL('../pruebas/datos/fixtures-pro/gt_info_gta6.json', import.meta.url),
  gt_info_trend: new URL('../pruebas/datos/fixtures-pro/gt_info_trend.json', import.meta.url),
  gt_ohlcv_min1: new URL('../pruebas/datos/fixtures-pro/gt_ohlcv_min1.json', import.meta.url),
  gt_pool: new URL('../pruebas/datos/fixtures-pro/gt_pool.json', import.meta.url),
  gt_trades: new URL('../pruebas/datos/fixtures-pro/gt_trades.json', import.meta.url),
  jup_price_a: new URL('../pruebas/datos/fixtures-pro/jup_price_a.json', import.meta.url),
  jup_search_redes: new URL('../pruebas/datos/fixtures-pro/jup_search_redes.json', import.meta.url),
  jup_toptrending_1h: new URL('../pruebas/datos/fixtures-pro/jup_toptrending_1h.json', import.meta.url),
};

const cache = new Map();
/** El contenido de un fixture (una copia: quien lo use puede cambiarlo). */
export function fixture(nombre) {
  if (!cache.has(nombre)) cache.set(nombre, JSON.parse(readFileSync(ARCHIVOS[nombre], 'utf8')));
  return structuredClone(cache.get(nombre));
}
const leido = (nombre) => {
  if (!cache.has(nombre)) cache.set(nombre, JSON.parse(readFileSync(ARCHIVOS[nombre], 'utf8')));
  return cache.get(nombre);
};

const POOL_GTA6 = '9KgSWjrKCzS3EbUkvBKbgdwj8BwTdWzzqXKufDHAPS2a';
const POOL_TREND = '3M9sVgL4u6ATKaiExf3XhQqNfMB6ijvzk3meMcQaen1w';
const MINT_GTA6 = 'EaxAUcXxNnVwcqm2BBocbows7D1XVY2Q63V38NEypump';
const MINT_TREND = 'C5xph2yL6gMdxmuLGxJBkGpmuDFfyi5fqkBNhvL6pump';
const MINT_LOOKSMAX = 'GPzpoXpD74E2C4CJNayuoyBqPQJEsPtdse3nhntrpump';

// ------------------------------------------------------------------ datos de partida
// Los fixtures son de dos sesiones (3-11 y 4-11, ~45 h de bloques de diferencia). Los bloques de la segunda se pasan a
// la primera, y SOL toma en cada respuesta el bloque más alto de las demás monedas: así la hora del precio
// (t − (bloque de referencia − bloque) × 0,4) sale razonable en npm run dev.
const bloquesViejos = () => Math.max(...leido('jup_search').map((t) => t.priceBlockId).filter(Number.isFinite));
const deltaPro = () => bloquesViejos() - leido('jup_price_a')[SOL_MINT].blockId;
const DE_LA_SESION_PRO = new Set(['jup_search_redes', 'jup_toptrending_1h']);

let tokensCache = null;
/** Todos los tokens de Jupiter de los fixtures (id → token crudo), más SOL armado con su price v3. */
export function tokensFixture() {
  if (tokensCache) return tokensCache;
  const m = new Map();
  const delta = deltaPro();
  for (const nombre of ['jup_search_redes', 'jup_search', 'jup_lista', 'jup_toptrending_1h']) {
    for (const t of leido(nombre)) {
      if (!t || typeof t.id !== 'string' || m.has(t.id)) continue;
      const x = structuredClone(t);
      if (DE_LA_SESION_PRO.has(nombre) && Number.isFinite(x.priceBlockId)) x.priceBlockId += delta;
      m.set(x.id, x);
    }
  }
  const sol = leido('jup_price_a')[SOL_MINT];
  m.set(SOL_MINT, {
    id: SOL_MINT, name: 'Wrapped SOL', symbol: 'SOL', decimals: 9, usdPrice: sol.usdPrice, priceBlockId: bloquesViejos(),
    liquidity: sol.liquidity, isVerified: true, tags: ['verified'], stats24h: { priceChange: sol.priceChange24h },
  });
  tokensCache = m;
  return m;
}

const pares = () => [...leido('dex_tokens_redes'), ...leido('dex_tokens')];
function precios() {
  const delta = deltaPro();
  const pro = Object.fromEntries(Object.entries(leido('jup_price_a')).map(([k, v]) => [k, { ...v, blockId: v.blockId + delta }]));
  return { ...leido('jup_price'), ...leido('jup_price_curva'), ...pro };
}

// ------------------------------------------------------------------ fechas de nacimiento
// La hora de captura de cada token es su updatedAt original (3-11 23:06–23:10 UTC en jup_search y jup_lista; 4-11
// 23:28–23:31 UTC en jup_search_redes y jup_toptrending_1h). Lo que no trae la suya (price v3 sin token, pares sin
// token) usa la más nueva de su sesión. El desfase es el de updatedAt: (t − 15) − captura.
const segundosDe = (iso) => {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms / 1000 : null;
};
const capturas = new Map();
function capturaSesion(sesion) {
  if (!capturas.has(sesion)) {
    const nombres = sesion === 'pro' ? ['jup_search_redes', 'jup_toptrending_1h'] : ['jup_search', 'jup_lista'];
    const horas = nombres.flatMap((n) => leido(n).map((x) => segundosDe(x?.updatedAt))).filter((x) => x !== null);
    capturas.set(sesion, horas.length ? Math.max(...horas) : null);
  }
  return capturas.get(sesion);
}
/** La hora de captura de un contrato: el updatedAt original de su token o, si no hay, la de su sesión. */
function capturaDe(id, sesion) {
  const propia = segundosDe(tokensFixture().get(id)?.updatedAt);
  return propia ?? capturaSesion(sesion);
}
const desfase = (t, captura) => (captura === null ? 0 : t - 15 - captura);
function correrIso(iso, d) {
  const s = segundosDe(iso);
  return s === null || !d ? iso : new Date(Math.round((s + d) * 1000)).toISOString();
}
const PARES_PRO = () => new Set(leido('dex_tokens_redes'));

/** Un par de DexScreener tal como sale en una respuesta: copia, con pairCreatedAt corrido. */
function parEnRespuesta(par, t) {
  const x = structuredClone(par);
  const d = desfase(t, capturaDe(par.baseToken?.address, PARES_PRO().has(par) ? 'pro' : 'vieja'));
  if (Number.isFinite(x.pairCreatedAt) && d) x.pairCreatedAt = Math.round(x.pairCreatedAt + d * 1000);
  return x;
}

// Los tokens tal como salen en una respuesta: copia, updatedAt de hace 15 s, sus fechas de nacimiento corridas lo
// mismo y, si va SOL, con el bloque más alto.
function enRespuesta(lista, t) {
  const salida = lista.map((x) => structuredClone(x));
  for (const x of salida) {
    if (!x.updatedAt) continue;
    const d = desfase(t, segundosDe(x.updatedAt));
    if (x.createdAt) x.createdAt = correrIso(x.createdAt, d);
    if (x.firstPool && typeof x.firstPool === 'object' && x.firstPool.createdAt) x.firstPool.createdAt = correrIso(x.firstPool.createdAt, d);
    x.updatedAt = new Date(Math.round((t - 15) * 1000)).toISOString();
  }
  const sol = salida.find((x) => x.id === SOL_MINT);
  const otros = salida.filter((x) => x.id !== SOL_MINT).map((x) => x.priceBlockId).filter(Number.isFinite);
  if (sol && otros.length) sol.priceBlockId = Math.max(...otros);
  return salida;
}

// ------------------------------------------------------------------ respuestas
const bien = (json, headers = {}) => ({ status: 200, json, headers });
const noHay = () => ({ status: 404, json: { error: 'sin fixture' }, headers: {} });

function lista(nombre, limite, t) {
  const tokens = tokensFixture();
  let ids;
  if (nombre === 'toptrending/1h') ids = leido('jup_search').map((x) => x.id);
  else if (nombre === 'toptraded/1h') ids = [...leido('jup_toptrending_1h'), ...leido('jup_search_redes')].map((x) => x.id);
  else ids = leido('jup_lista').map((x) => x.id);
  return enRespuesta([...new Set(ids)].slice(0, limite).map((id) => tokens.get(id)), t);
}

function search(consulta, t) {
  const tokens = tokensFixture();
  const partes = String(consulta || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (partes.length && partes.every(esMint)) return enRespuesta(partes.filter((id) => tokens.has(id)).map((id) => tokens.get(id)), t);
  const q = String(consulta || '').trim().toLowerCase();
  if (!q) return [];
  return enRespuesta([...tokens.values()].filter((x) => `${x.symbol || ''} ${x.name || ''}`.toLowerCase().includes(q)).slice(0, 20), t);
}

function precioV3(ids, t) {
  const p = precios(), tokens = tokensFixture(), salida = {};
  const pro = leido('jup_price_a');
  for (const id of ids) {
    if (id !== SOL_MINT && p[id]) {
      salida[id] = structuredClone(p[id]);
      salida[id].createdAt = correrIso(salida[id].createdAt, desfase(t, capturaDe(id, id in pro ? 'pro' : 'vieja')));
    } else if (id !== SOL_MINT && tokens.has(id) && Number.isFinite(tokens.get(id).usdPrice) && Number.isFinite(tokens.get(id).priceBlockId)) {
      const x = tokens.get(id);
      salida[id] = { createdAt: correrIso(x.createdAt ?? null, desfase(t, capturaDe(id, 'vieja'))), liquidity: x.liquidity ?? null,
        usdPrice: x.usdPrice, blockId: x.priceBlockId, decimals: x.decimals ?? null, priceChange24h: x.stats24h?.priceChange ?? null };
    }
  }
  if (ids.includes(SOL_MINT)) {
    const otros = Object.values(salida).map((x) => x.blockId).filter(Number.isFinite);
    salida[SOL_MINT] = { ...structuredClone(p[SOL_MINT]), blockId: otros.length ? Math.max(...otros) : bloquesViejos() };
  }
  return salida;
}

function cotizacion(q) {
  const entrada = q.get('inputMint'), salida = q.get('outputMint');
  let monto;
  try {
    monto = BigInt(q.get('amount') || '0');
  } catch {
    return { status: 400, json: { error: 'amount no válido', errorCode: 'INVALID_AMOUNT' }, headers: {} };
  }
  const otro = entrada === SOL_MINT ? salida : entrada;
  if (!tokensFixture().has(otro) || monto <= 0n) {
    return { status: 400, json: { error: 'Could not find any route', errorCode: 'COULD_NOT_FIND_ANY_ROUTE' }, headers: {} };
  }
  const base = fixture('jup_quote');
  const sale = entrada === SOL_MINT ? monto * 1000n : (monto * 962n) / 1000000n;
  return bien({ ...base, inputMint: entrada, outputMint: salida, inAmount: String(monto), outAmount: String(sale),
    otherAmountThreshold: String((sale * 97n) / 100n), slippageBps: Number(q.get('slippageBps')) || 300 });
}

const normal = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// --- GeckoTerminal
const vacioGt = () => ({ data: [], included: [] });
const deStr = (v) => (v === null || v === undefined ? null : String(v));

function poolDesdePar(par) {
  const tx = par.txns || {}, vol = par.volume || {}, ch = par.priceChange || {};
  const ventanas = ['m5', 'h1', 'h6', 'h24'];
  const base = par.baseToken || {}, quote = par.quoteToken || {};
  return {
    data: {
      id: `solana_${par.pairAddress}`, type: 'pool',
      attributes: {
        base_token_price_usd: deStr(par.priceUsd), address: par.pairAddress, name: `${base.symbol} / ${quote.symbol}`,
        pool_created_at: Number.isFinite(par.pairCreatedAt) ? new Date(par.pairCreatedAt).toISOString() : null,
        fdv_usd: deStr(par.fdv), market_cap_usd: deStr(par.marketCap),
        price_change_percentage: Object.fromEntries(ventanas.map((w) => [w, deStr(ch[w])])),
        transactions: Object.fromEntries(ventanas.map((w) => [w, { buys: tx[w]?.buys ?? null, sells: tx[w]?.sells ?? null,
          buyers: null, sellers: null }])),
        volume_usd: Object.fromEntries(ventanas.map((w) => [w, deStr(vol[w])])),
        reserve_in_usd: deStr(par.liquidity?.usd), locked_liquidity_percentage: null,
      },
      relationships: {
        base_token: { data: { id: `solana_${base.address}`, type: 'token' } },
        quote_token: { data: { id: `solana_${quote.address}`, type: 'token' } },
        dex: { data: { id: par.dexId, type: 'dex' } },
      },
    },
    included: [],
  };
}

function poolGt(p, t) {
  if (p === POOL_GTA6) return bien(fixture('gt_pool'));
  const par = pares().find((x) => x.pairAddress === p);
  return par ? bien(poolDesdePar(parEnRespuesta(par, t))) : { status: 404, json: { errors: [{ status: '404', title: 'Not Found' }] }, headers: {} };
}

function infoGt(c) {
  if (c === MINT_GTA6) return bien(fixture('gt_info_gta6'));
  if (c === MINT_TREND) return bien(fixture('gt_info_trend'));
  const t = tokensFixture().get(c);
  if (!t) return { status: 404, json: { errors: [{ status: '404', title: 'Not Found' }] }, headers: {} };
  return bien({ data: { id: `solana_${c}`, type: 'token', attributes: {
    address: c, name: t.name ?? null, symbol: t.symbol ?? null, image_url: null, websites: [], telegram_handle: null,
    twitter_handle: null, gt_score: null, gt_verified: false, holders: { count: null, distribution_percentage: {} },
    mint_authority: null, freeze_authority: null, is_honeypot: null } } });
}

function velasDe(p) {
  if (p === POOL_GTA6) return leido('gt_ohlcv_min1').data.attributes.ohlcv_list;
  const looks = pares().find((x) => x.baseToken?.address === MINT_LOOKSMAX);
  if (looks && p === looks.pairAddress) return leido('gt_ohlcv').data.attributes.ohlcv_list;
  return [];
}

// Velas de 1 min (de la más nueva a la más vieja, como GT) movidas a la hora t en pasos de 15 min y juntadas en
// `paso` segundos.
function velasGt(p, paso, limite, t) {
  const base = velasDe(p).filter((v) => Array.isArray(v) && v.length >= 6);
  if (!base.length) return bien({ data: { id: 'ohlcv', type: 'ohlcv_request_response', attributes: { ohlcv_list: [] } }, meta: {} });
  const ultima = Math.max(...base.map((v) => v[0]));
  const mover = Math.floor((t - ultima) / 900) * 900;
  const grupos = new Map();
  for (const v of [...base].sort((a, b) => a[0] - b[0])) {
    const ts = v[0] + mover;
    const k = Math.floor(ts / paso) * paso;
    const g = grupos.get(k);
    if (!g) grupos.set(k, [k, v[1], v[2], v[3], v[4], v[5]]);
    else {
      g[2] = Math.max(g[2], v[2]);
      g[3] = Math.min(g[3], v[3]);
      g[4] = v[4];
      g[5] += v[5];
    }
  }
  const lista = [...grupos.values()].filter((v) => v[0] <= t).sort((a, b) => b[0] - a[0]).slice(0, limite);
  return bien({ data: { id: 'ohlcv', type: 'ohlcv_request_response', attributes: { ohlcv_list: lista } }, meta: {} });
}

function operacionesGt(p, t) {
  if (p !== POOL_TREND) return bien({ data: [] });
  const datos = fixture('gt_trades');
  const horas = datos.data.map((x) => Date.parse(x.attributes.block_timestamp) / 1000).filter(Number.isFinite);
  const mover = t - 5 - Math.max(...horas);
  for (const x of datos.data) {
    const h = Date.parse(x.attributes.block_timestamp) / 1000;
    if (Number.isFinite(h)) x.attributes.block_timestamp = new Date(Math.round((h + mover) * 1000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  return bien(datos);
}

function geckoTerminal(u, t) {
  const ruta = u.pathname.replace(/^\/api\/v2\/networks\/solana/, '');
  const q = u.searchParams;
  if (ruta === '/trending_pools') {
    if (q.get('page') !== '1') return bien(vacioGt());
    const pool = fixture('gt_pool');
    return bien({ data: [pool.data], included: pool.included });
  }
  if (ruta === '/new_pools' || /^\/dexes\/[^/]+\/pools$/.test(ruta)) return bien(vacioGt());
  let m;
  if ((m = /^\/tokens\/([^/]+)\/info$/.exec(ruta))) return infoGt(m[1]);
  if ((m = /^\/pools\/([^/]+)$/.exec(ruta))) return poolGt(m[1], t);
  if ((m = /^\/pools\/([^/]+)\/trades$/.exec(ruta))) return operacionesGt(m[1], t);
  if ((m = /^\/pools\/([^/]+)\/ohlcv\/(minute|hour)$/.exec(ruta))) {
    const agregado = Number(q.get('aggregate') || 1);
    const paso = (m[2] === 'hour' ? 3600 : 60) * (Number.isFinite(agregado) && agregado > 0 ? agregado : 1);
    return velasGt(m[1], paso, Math.min(1000, Number(q.get('limit') || 100) || 100), t);
  }
  return noHay();
}

// --- Binance
function simbolos(q) {
  try {
    const s = JSON.parse(q.get('symbols') || '[]');
    return Array.isArray(s) ? s : [];
  } catch {
    return [];
  }
}

function binance(u) {
  const q = u.searchParams;
  if (u.pathname === '/api/v3/ticker/24hr') {
    const s = new Set(q.get('symbol') ? [q.get('symbol')] : simbolos(q));
    const filas = fixture('bn_24hr').filter((x) => s.has(x.symbol));
    return bien(q.get('symbol') ? filas[0] ?? null : filas);
  }
  if (u.pathname === '/api/v3/ticker') {
    const s = new Set(simbolos(q));
    return bien(fixture('bn_ventana_30m').filter((x) => s.has(x.symbol)));
  }
  if (u.pathname === '/api/v3/ticker/price') {
    const s = new Set(simbolos(q));
    return bien(fixture('bn_24hr').filter((x) => s.has(x.symbol)).map((x) => ({ symbol: x.symbol, price: x.lastPrice })));
  }
  return noHay();
}

// ------------------------------------------------------------------ pruebas: respuestas forzadas
let forzados = [];
/** Fuerza una respuesta para las URLs que cumplan `prueba(url)`: {status, json, headers} o una función (url, t). */
export function fijarFixture(prueba, respuesta) {
  forzados.push({ prueba, respuesta });
}
export function limpiarFixtures() {
  forzados = [];
}

/** La respuesta guardada para una URL de la lista blanca: {status, json, headers}. */
export function responderFixture(url, t = Date.now() / 1000) {
  for (const f of forzados) {
    if (f.prueba(url)) return typeof f.respuesta === 'function' ? f.respuesta(url, t) : structuredClone(f.respuesta);
  }
  let u;
  try {
    u = new URL(url);
  } catch {
    return noHay();
  }
  const q = u.searchParams;
  switch (u.hostname) {
    case 'lite-api.jup.ag':
    case 'api.jup.ag': {
      let m;
      if ((m = /^\/tokens\/v2\/(toptrending|toporganicscore|toptraded)\/(5m|1h|6h|24h)$/.exec(u.pathname))) {
        return bien(lista(`${m[1]}/${m[2]}`, Number(q.get('limit') || 50) || 50, t));
      }
      if (u.pathname === '/tokens/v2/search') return bien(search(q.get('query'), t));
      if (u.pathname === '/ultra/v1/shield') {
        const avisos = leido('jup_shield').warnings;
        const mints = String(q.get('mints') || '').split(',').filter(Boolean);
        return bien({ warnings: Object.fromEntries(mints.map((x) => [x, structuredClone(avisos[x] || [])])) });
      }
      if (u.pathname === '/price/v3') return bien(precioV3(String(q.get('ids') || '').split(',').filter(Boolean), t));
      if (u.pathname === '/swap/v1/quote') return cotizacion(q);
      return noHay();
    }
    case 'api.dexscreener.com': {
      const m = /^\/tokens\/v1\/solana\/(.+)$/.exec(u.pathname);
      if (m) {
        const pedidos = new Set(decodeURIComponent(m[1]).split(','));
        return bien(pares().filter((p) => pedidos.has(p.baseToken?.address)).map((p) => parEnRespuesta(p, t)));
      }
      if (u.pathname === '/latest/dex/search') {
        const buscado = normal(q.get('q'));
        const encontrados = pares().filter((p) => buscado && normal(`${p.baseToken?.name} ${p.baseToken?.symbol}`).includes(buscado));
        return bien({ schemaVersion: '1.0.0', pairs: encontrados.map((p) => parEnRespuesta(p, t)) });
      }
      return noHay();
    }
    case 'api.geckoterminal.com':
      return geckoTerminal(u, t);
    case 'api.binance.com':
    case 'data-api.binance.vision':
      return binance(u);
    case 'api.coingecko.com':
      if (u.pathname === '/api/v3/search/trending') return bien({ coins: [], nfts: [], categories: [] });
      if (u.pathname === '/api/v3/coins/bitcoin') return bien(fixture('cg_bitcoin'));
      return noHay();
    default:
      return noHay();
  }
}

/** Un fetch falso que responde con los fixtures (para las pruebas de carga y de Shield, en modo «red»). `anotar`
 *  recibe cada URL pedida. */
export function fetchDeFixtures({ anotar = null, reloj = () => Date.now() / 1000 } = {}) {
  return async (url) => {
    if (anotar) anotar(String(url));
    const r = responderFixture(String(url), reloj());
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json', ...(r.headers || {}) } });
  };
}

export const FIXTURES = Object.freeze({ POOL_GTA6, POOL_TREND, MINT_GTA6, MINT_TREND, MINT_LOOKSMAX });
