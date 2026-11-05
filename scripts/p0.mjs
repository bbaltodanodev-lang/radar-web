// Comprobaciones P0 de Radar Pro (spec-radar-pro.md, §11.3, tabla P0-1…P0-10).
// Pide a APIs públicas, sin claves, lo que la especificación no pudo dar por seguro (CORS, cabeceras de cupo,
// ventanas de Binance, m15 de GeckoTerminal…) y lo guarda en pruebas/p0.json, de donde build.mjs saca las
// `capacidades` de version.json (§7.1). Reglas: como mucho 10 peticiones a terceros, separadas ≥ 3 s (las de
// GeckoTerminal ≥ 10 s), con un tiempo límite de 10 s y **sin reintentos**: lo que falla queda en null con su
// motivo. Nunca pide pump.fun, fomo.family ni x.com. Se ejecuta una vez (con --repetir para volver a hacerlo).
//
//   node scripts/p0.mjs              P0-1…P0-7, P0-9 (solo los fixtures que falten) y P0-10.
//   node scripts/p0.mjs --cdn <url>  P0-8 contra la preview (con F0-8) o producción: solo pide a esa URL.
//                                    Con la variable VERCEL_BYPASS manda x-vercel-protection-bypass (nunca se guarda).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const ORIGEN = 'https://radar-memecoins.vercel.app';
export const MAX_PETICIONES = 10;
export const SEPARACION_MS = 3000;
export const SEPARACION_GT_MS = 10000;
export const PAUSA_GT_429_MS = 60000; // tras un 429, GeckoTerminal pide esperar un minuto (§5.4)
export const TIEMPO_LIMITE_MS = 10000;
const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RadarWeb/1.0';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
// Monedas y pool de la investigación del 4-11-2026 (sus respuestas están en monitor/diseno/fixtures-pro/).
const GTA6 = 'EaxAUcXxNnVwcqm2BBocbows7D1XVY2Q63V38NEypump';
const TENDENCIA = 'C5xph2yL6gMdxmuLGxJBkGpmuDFfyi5fqkBNhvL6pump';
const POOL_TENDENCIA = '3M9sVgL4u6ATKaiExf3XhQqNfMB6ijvzk3meMcQaen1w';

const JUP = 'https://lite-api.jup.ag';
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';
const BINANCE = 'https://api.binance.com/api/v3';
const HOSTS_BINANCE = new Set(['api.binance.com', 'data-api.binance.vision']);
const HOST_GT = 'api.geckoterminal.com';
const PROHIBIDOS = /(^|\.)(pump\.fun|fomo\.family|x\.com|twitter\.com)$/i;

// Los 14 pares de las grandes (§3.7).
export const PARES = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'TRXUSDT',
  'LINKUSDT', 'AVAXUSDT', 'SHIBUSDT', 'PEPEUSDT', 'BONKUSDT', 'WIFUSDT'];

export const CLAVES = ['cotizar_directo', 'jup_expone_cupo', 'binance_ventanas', 'binance_data_cors', 'gt_m15_en_listas',
  'gt_velas_15m', 'binance_faltan', 'jup_api_cors'];
export const CLAVES_CDN = ['rewrites_ok', 'cdn_hit', 'cdn_por_url', 'cdn_agrupa', 'gzip_propio'];

// Solo estas cabeceras se guardan: nada de cookies, ids de petición ni nada que identifique a quien pide.
const CABECERAS = ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-expose-headers', 'vary',
  'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after', 'cache-control', 'age', 'content-type',
  'content-encoding', 'x-mbx-used-weight', 'x-mbx-used-weight-1m'];
const CABECERAS_CDN = ['x-vercel-cache', 'x-radar-instancia', 'content-encoding', 'vary', 'cache-control', 'age', 'content-type',
  'server-timing', 'x-robots-tag'];

const raiz = new URL('../', import.meta.url);
const SALIDA = new URL('pruebas/p0.json', raiz);
const SALIDA_FIXTURES = new URL('pruebas/p0-fixtures/', raiz);
const FIXTURES_PRO = new URL('../monitor/diseno/fixtures-pro/', raiz);

/* ---------- Fixtures de T1 (paso 9) que P0-9 completa si faltan ---------- */
const lista = (clave) => (j) => Array.isArray(j) && j.length > 0 && j.every((x) => x && x[clave] !== undefined);
const precios = (j) => esObjeto(j) && Object.keys(j).length > 0 && Object.values(j).every((x) => x && x.usdPrice !== undefined && x.blockId !== undefined);
const formaGt = (tipo, extra = () => true) => (j) => esObjeto(j) && j.data
  && (Array.isArray(j.data) ? j.data.length > 0 && j.data.every((x) => x && x.type === tipo) : j.data.type === tipo) && extra(j);
const codificar = (pares) => encodeURIComponent(JSON.stringify(pares));

export const TABLA_T1 = [
  { fixture: 'jup_toptrending_1h.json', archivo: '01_jup_trending.body', url: `${JUP}/tokens/v2/toptrending/1h?limit=5`, forma: lista('id') },
  { fixture: 'jup_search_redes.json', archivo: '02_jup_search.body', url: `${JUP}/tokens/v2/search?query=${GTA6},${TENDENCIA}`, forma: lista('id') },
  { fixture: 'jup_price_a.json', archivo: '03_jup_price.body', url: `${JUP}/price/v3?ids=${GTA6},${TENDENCIA},${SOL}`, forma: precios },
  { fixture: 'jup_price_b.json', archivo: '13_jup_price2.body', url: `${JUP}/price/v3?ids=${GTA6},${TENDENCIA},${SOL}`, forma: precios },
  { fixture: 'dex_tokens_redes.json', archivo: '04_dex_tokens.body', url: `https://api.dexscreener.com/tokens/v1/solana/${GTA6},${TENDENCIA}`, forma: lista('pairAddress') },
  // Un 429 no se puede pedir a propósito: si falta, se anota y T1 lo escribe a mano.
  { fixture: 'gt_429.json', archivo: '05_gt_pool.body', url: null, forma: (j) => esObjeto(j) && esObjeto(j.status) && j.status.error_code === 429 },
  { fixture: 'gt_pool.json', archivo: '05b_gt_pool.body', url: null, urlConPool: (p) => `${GT}/pools/${p}?include=base_token,dex`,
    forma: formaGt('pool', (j) => tiene(j, 'data', 'attributes', 'price_change_percentage', 'm15')) },
  { fixture: 'gt_ohlcv_min1.json', archivo: '06_gt_ohlcv_min1.body', url: null, urlConPool: (p) => `${GT}/pools/${p}/ohlcv/minute?aggregate=1&limit=1000`,
    forma: (j) => Array.isArray(j?.data?.attributes?.ohlcv_list) && j.data.attributes.ohlcv_list.length > 0 },
  { fixture: 'gt_trades.json', archivo: '07b_gt_trades_trend.body', url: `${GT}/pools/${POOL_TENDENCIA}/trades`, forma: formaGt('trade') },
  { fixture: 'gt_info_gta6.json', archivo: '08b_gt_info_gta6.body', url: `${GT}/tokens/${GTA6}/info`, forma: formaGt('token') },
  { fixture: 'gt_info_trend.json', archivo: '09_gt_info_trend.body', url: `${GT}/tokens/${TENDENCIA}/info`, forma: formaGt('token') },
  { fixture: 'cg_bitcoin.json', archivo: '10_cg_bitcoin.body',
    url: 'https://api.coingecko.com/api/v3/coins/bitcoin?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false',
    forma: (j) => esObjeto(j) && j.id === 'bitcoin' },
  { fixture: 'bn_24hr.json', archivo: '11_bn_24hr.body', url: `${BINANCE}/ticker/24hr?symbols=${codificar(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])}`, forma: lista('lastPrice') },
  { fixture: 'bn_ventana_30m.json', archivo: '12_bn_rolling30m.body', url: `${BINANCE}/ticker?symbols=${codificar(['BTCUSDT', 'SOLUSDT'])}&windowSize=30m`, forma: lista('closeTime') },
];

/** Revisa los .body de la investigación contra la tabla de T1: [{fixture, archivo, ok, motivo}]. No pide nada. */
export async function revisarFixtures(dir = FIXTURES_PRO) {
  const salida = [];
  for (const f of TABLA_T1) {
    let motivo = null;
    try {
      const texto = (await readFile(new URL(f.archivo, dir), 'utf8')).replace(/^﻿/, '');
      if (!texto.trim()) motivo = 'vacío';
      else {
        let j;
        try { j = JSON.parse(texto); } catch { motivo = 'no es JSON'; }
        if (!motivo && !f.forma(j)) motivo = 'forma inesperada';
      }
    } catch (e) {
      motivo = e && e.code === 'ENOENT' ? 'no existe' : 'no se pudo leer';
    }
    salida.push({ fixture: f.fixture, archivo: f.archivo, ok: !motivo, motivo });
  }
  return salida;
}

/** El pool de GTA6 (9KgS…PS2a), sacado de 05b_gt_pool.body. null si no se puede leer. */
export async function poolGta6(dir = FIXTURES_PRO) {
  try {
    const j = JSON.parse((await readFile(new URL('05b_gt_pool.body', dir), 'utf8')).replace(/^﻿/, ''));
    const id = String(j?.data?.id ?? '').replace(/^solana_/, '');
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/* ---------- Peticiones: cupo, separación y sin reintentos ---------- */
export function crearContexto({ fetch = globalThis.fetch, ahora = () => Date.now(), dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  return { fetch, ahora, dormir, inicio: ahora(), fin: -Infinity, finGt: -Infinity, pausaGt: -Infinity, binanceParada: false, lista: [] };
}

/** Una petición GET a un tercero. Devuelve {status, headers, json} o {error}. Nunca lanza ni reintenta. */
export async function pedir(ctx, prueba, url, { origen = false } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || PROHIBIDOS.test(u.hostname)) throw new Error(`host no permitido: ${u.hostname}`);
  const esGt = u.hostname === HOST_GT;
  const esBinance = HOSTS_BINANCE.has(u.hostname);
  if (esBinance && ctx.binanceParada) return { error: 'no se pidió: Binance ya respondió 429/418 y no se insiste', omitida: true };
  if (ctx.lista.length >= MAX_PETICIONES) return { error: `no se pidió: ya se hicieron ${MAX_PETICIONES} peticiones`, omitida: true };
  const listo = Math.max(ctx.fin + SEPARACION_MS, esGt ? Math.max(ctx.finGt + SEPARACION_GT_MS, ctx.pausaGt) : -Infinity);
  const espera = listo - ctx.ahora();
  if (espera > 0) await ctx.dormir(espera);
  const registro = { n: ctx.lista.length + 1, prueba, host: u.hostname, ruta: u.pathname, t_s: redondear((ctx.ahora() - ctx.inicio) / 1000, 1) };
  ctx.lista.push(registro);
  const headers = { 'User-Agent': AGENTE, Accept: 'application/json' };
  if (origen) headers.Origin = ORIGEN;
  try {
    const r = await ctx.fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(TIEMPO_LIMITE_MS) });
    const texto = await r.text();
    let json = null;
    try { json = JSON.parse(texto); } catch { /* no es JSON: se queda en null */ }
    registro.status = r.status;
    if (esBinance && (r.status === 429 || r.status === 418)) ctx.binanceParada = true;
    return { status: r.status, headers: r.headers, json, texto };
  } catch (e) {
    registro.error = motivoRed(e);
    return { error: registro.error };
  } finally {
    ctx.fin = ctx.ahora();
    if (esGt) {
      ctx.finGt = ctx.fin;
      if (registro.status === 429) ctx.pausaGt = ctx.fin + PAUSA_GT_429_MS;
    }
  }
}

function motivoRed(e) {
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return `no respondió en ${TIEMPO_LIMITE_MS / 1000} s`;
  const codigo = e && e.cause && e.cause.code;
  return codigo ? `sin conexión (${codigo})` : 'sin conexión';
}

/* ---------- Utilidades ---------- */
function esObjeto(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function redondear(x, d = 2) { return Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null; }
function tiene(o, ...ruta) {
  let x = o;
  for (const k of ruta) {
    if (x === null || typeof x !== 'object' || !(k in x)) return false;
    x = x[k];
  }
  return x !== null && x !== undefined;
}
const corsOk = (h) => { const v = h && h.get('access-control-allow-origin'); return v === ORIGEN || v === '*'; };
const expuestas = (h) => String((h && h.get('access-control-expose-headers')) || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
/** Un texto corto de error de un tercero, sin URLs ni saltos de línea. */
function resumirError(r) {
  const j = r && r.json;
  const base = (esObjeto(j) && (j.msg ?? j.message ?? j.error ?? (esObjeto(j.status) && j.status.error_message))) || (r && r.texto) || '';
  return String(typeof base === 'string' ? base : JSON.stringify(base)).replace(/https?:\/\/\S+/g, '<url>').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
}
function cabecerasDe(r, nombres = CABECERAS) {
  if (!r || r.error) return { error: r ? r.error : 'sin respuesta' };
  const salida = { status: r.status };
  for (const n of nombres) {
    const v = r.headers.get(n);
    if (v !== null) salida[n] = String(v).slice(0, 200);
  }
  return salida;
}

function nuevoResultado() {
  return { valores: Object.fromEntries(CLAVES.map((c) => [c, null])), motivos: {}, detalles: {}, cabeceras: {} };
}
function anotar(res, clave, valor, motivo) {
  res.valores[clave] = valor;
  if (motivo) res.motivos[clave] = motivo;
}
/** El motivo de una respuesta que no decide nada (red, 429 o 5xx), o null si la respuesta sirve. */
function sinDecidir(r, fuente) {
  if (!r || r.error) return r ? r.error : 'sin respuesta';
  if (r.status === 429 || r.status === 418) return `${r.status} de ${fuente} (límite): no se insiste`;
  if (r.status >= 500) return `${fuente} respondió ${r.status}`;
  return null;
}

/* ---------- Las comprobaciones ---------- */
// P0-1 y P0-2: cotización directa de Jupiter con el Origin de la web.
async function p0Cotizacion(ctx, res) {
  const r = await pedir(ctx, 'P0-1/P0-2', `${JUP}/swap/v1/quote?inputMint=${SOL}&outputMint=${USDC}&amount=1000000&slippageBps=50`, { origen: true });
  res.cabeceras['P0-1'] = cabecerasDe(r);
  if (!r || r.error || r.status >= 500) {
    const motivo = sinDecidir(r, 'Jupiter');
    anotar(res, 'cotizar_directo', null, motivo);
    anotar(res, 'jup_expone_cupo', null, motivo);
    return;
  }
  const h = r.headers;
  const ok = corsOk(h);
  const exp = expuestas(h);
  const expone = exp.includes('*') || ['x-ratelimit-remaining', 'x-ratelimit-reset'].every((n) => exp.includes(n));
  const llegan = { remaining: h.get('x-ratelimit-remaining') !== null, reset: h.get('x-ratelimit-reset') !== null };
  if (r.status === 429) {
    // Un 429 puede venir de una capa que no pone CORS: solo decide si trae las cabeceras.
    const motivo = '429 de Jupiter (cupo de la IP, compartido con el monitor): no se insiste';
    anotar(res, 'cotizar_directo', ok ? true : null, motivo);
    anotar(res, 'jup_expone_cupo', expone ? true : null, motivo);
  } else {
    anotar(res, 'cotizar_directo', ok,
      !ok ? `access-control-allow-origin = ${JSON.stringify(h.get('access-control-allow-origin'))}`
        : r.status !== 200 ? `CORS sí, pero la cotización respondió ${r.status}` : null);
    anotar(res, 'jup_expone_cupo', expone,
      !expone ? `access-control-expose-headers = ${JSON.stringify(h.get('access-control-expose-headers'))}`
        : !(llegan.remaining && llegan.reset) ? 'expuestas, pero la respuesta no las trae' : null);
  }
  res.detalles['P0-1'] = { status: r.status, slot_en_respuesta: Number.isFinite(r.json?.contextSlot), error: r.status === 200 ? null : resumirError(r) };
  res.detalles['P0-2'] = { expuestas: exp, cabeceras_en_respuesta: llegan };
}

// P0-3: ventanas de 1m y 7d en el ticker de Binance (las pide el navegador, por eso también va el Origin).
function ventana(r) {
  if (!r || r.error) return { error: r ? r.error : 'sin respuesta' };
  const fila = Array.isArray(r.json) ? r.json[0] : r.json;
  return { status: r.status, cors: corsOk(r.headers), close_time: Number.isFinite(fila?.closeTime), simbolo: fila?.symbol ?? null };
}
function p0Ventanas(res, r1, r7) {
  res.cabeceras['P0-3'] = { '1m': cabecerasDe(r1), '7d': cabecerasDe(r7) };
  res.detalles['P0-3'] = { '1m': ventana(r1), '7d': ventana(r7) };
  const motivo = sinDecidir(r1, 'Binance') || sinDecidir(r7, 'Binance');
  if (motivo) return anotar(res, 'binance_ventanas', null, motivo);
  const ok = r1.status === 200 && r7.status === 200;
  anotar(res, 'binance_ventanas', ok, ok ? null
    : `1m respondió ${r1.status}${r1.status === 200 ? '' : ` (${resumirError(r1)})`}; 7d respondió ${r7.status}${r7.status === 200 ? '' : ` (${resumirError(r7)})`}`);
}

// P0-4: CORS de data-api.binance.vision.
async function p0DataApi(ctx, res) {
  const r = await pedir(ctx, 'P0-4', 'https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT', { origen: true });
  res.cabeceras['P0-4'] = cabecerasDe(r);
  const motivo = sinDecidir(r, 'Binance (data-api)');
  if (motivo) return anotar(res, 'binance_data_cors', null, motivo);
  const ok = r.status === 200 && corsOk(r.headers);
  res.detalles['P0-4'] = { status: r.status, cors: corsOk(r.headers) };
  anotar(res, 'binance_data_cors', ok, ok ? null
    : r.status !== 200 ? `respondió ${r.status}` : `access-control-allow-origin = ${JSON.stringify(r.headers.get('access-control-allow-origin'))}`);
}

// P0-5: m15 y m30 en las tendencias de GeckoTerminal.
async function p0Tendencias(ctx, res) {
  const r = await pedir(ctx, 'P0-5', `${GT}/trending_pools?page=1`);
  res.cabeceras['P0-5'] = cabecerasDe(r);
  const motivo = sinDecidir(r, 'GeckoTerminal');
  if (motivo) return anotar(res, 'gt_m15_en_listas', null, motivo);
  const pools = Array.isArray(r.json?.data) ? r.json.data : [];
  const cuenta = (...ruta) => pools.filter((p) => tiene(p, 'attributes', ...ruta)).length;
  const d = {
    status: r.status, pools: pools.length,
    p_m15: cuenta('price_change_percentage', 'm15'), tx_m15: cuenta('transactions', 'm15'), vol_m15: cuenta('volume_usd', 'm15'),
    compradores_m15: cuenta('transactions', 'm15', 'buyers'),
    p_m30: cuenta('price_change_percentage', 'm30'), tx_m30: cuenta('transactions', 'm30'), vol_m30: cuenta('volume_usd', 'm30'),
  };
  res.detalles['P0-5'] = d;
  if (r.status !== 200) return anotar(res, 'gt_m15_en_listas', false, `respondió ${r.status} (${resumirError(r)})`);
  const ok = pools.length > 0 && d.p_m15 === pools.length && d.tx_m15 === pools.length;
  anotar(res, 'gt_m15_en_listas', ok, ok ? null
    : pools.length === 0 ? 'la lista vino vacía' : `m15 en ${d.p_m15} (precio) y ${d.tx_m15} (operaciones) de ${pools.length} pools`);
}

// P0-6: velas de 15 min (673) del pool de GTA6.
async function p0Velas(ctx, res, pool) {
  if (!pool) return anotar(res, 'gt_velas_15m', null, 'no se pudo leer el pool de GTA6 de 05b_gt_pool.body');
  const r = await pedir(ctx, 'P0-6', `${GT}/pools/${pool}/ohlcv/minute?aggregate=15&limit=673`);
  res.cabeceras['P0-6'] = cabecerasDe(r);
  const motivo = sinDecidir(r, 'GeckoTerminal');
  if (motivo) return anotar(res, 'gt_velas_15m', null, motivo);
  const velas = Array.isArray(r.json?.data?.attributes?.ohlcv_list) ? r.json.data.attributes.ohlcv_list : [];
  const ts = velas.map((v) => Number(v && v[0])).filter(Number.isFinite);
  const desde = ts.length ? Math.min(...ts) : null;
  const hasta = ts.length ? Math.max(...ts) : null;
  res.detalles['P0-6'] = {
    pool, status: r.status, velas: velas.length, desde, hasta,
    horas: ts.length ? redondear((hasta - desde) / 3600, 1) : null,
    huecos: ts.length ? Math.round((hasta - desde) / 900) + 1 - ts.length : null,
  };
  if (r.status !== 200) return anotar(res, 'gt_velas_15m', false, `respondió ${r.status} (${resumirError(r)})`);
  const ok = velas.length >= 100;
  anotar(res, 'gt_velas_15m', ok, ok ? null : `solo ${velas.length} velas (hacen falta ≥ 100)`);
}

// P0-7: los 14 pares en exchangeInfo. Si alguno no existe, Binance responde 400 (-1121) a toda la lista:
// entonces se mira la lista completa de ticker/price (una petición más, peso 4) para saber cuáles faltan.
async function p0Pares(ctx, res) {
  const r = await pedir(ctx, 'P0-7', `${BINANCE}/exchangeInfo?symbols=${codificar(PARES)}`);
  res.cabeceras['P0-7'] = cabecerasDe(r);
  const motivo = sinDecidir(r, 'Binance');
  if (motivo) return anotar(res, 'binance_faltan', null, motivo);
  if (r.status === 200 && Array.isArray(r.json?.symbols)) {
    const estados = Object.fromEntries(r.json.symbols.map((s) => [s.symbol, s.status]));
    const faltan = PARES.filter((p) => estados[p] !== 'TRADING');
    const limites = Array.isArray(r.json.rateLimits)
      ? r.json.rateLimits.map(({ rateLimitType, interval, intervalNum, limit }) => ({ rateLimitType, interval, intervalNum, limit })) : null;
    res.detalles['P0-7'] = { metodo: 'exchangeInfo', estados, rate_limits: limites };
    return anotar(res, 'binance_faltan', faltan, faltan.length ? `sin TRADING: ${faltan.map((p) => `${p} (${estados[p] ?? 'no existe'})`).join(', ')}` : null);
  }
  if (r.status === 400 && r.json?.code === -1121) {
    const t = await pedir(ctx, 'P0-7 (respaldo)', `${BINANCE}/ticker/price`);
    res.cabeceras['P0-7 (respaldo)'] = cabecerasDe(t);
    const m = sinDecidir(t, 'Binance');
    if (m || t.status !== 200 || !Array.isArray(t.json)) return anotar(res, 'binance_faltan', null, `exchangeInfo dio -1121 y ticker/price no sirvió: ${m || `respondió ${t.status}`}`);
    const existen = new Set(t.json.map((x) => x && x.symbol));
    const faltan = PARES.filter((p) => !existen.has(p));
    res.detalles['P0-7'] = { metodo: 'ticker/price (exchangeInfo dio -1121)', estados: null, rate_limits: null };
    return anotar(res, 'binance_faltan', faltan, `exchangeInfo dio -1121; con ticker/price faltan ${faltan.length}`);
  }
  anotar(res, 'binance_faltan', null, `exchangeInfo respondió ${r.status} (${resumirError(r)})`);
}

// P0-10: CORS de api.jup.ag sin clave.
async function p0JupApi(ctx, res) {
  const r = await pedir(ctx, 'P0-10', `https://api.jup.ag/price/v3?ids=${SOL}`, { origen: true });
  res.cabeceras['P0-10'] = cabecerasDe(r);
  const motivo = sinDecidir(r, 'api.jup.ag');
  res.detalles['P0-10'] = r.error ? { error: r.error } : { status: r.status, cors: corsOk(r.headers), error: r.status === 200 ? null : resumirError(r) };
  if (motivo) return anotar(res, 'jup_api_cors', null, motivo);
  const ok = r.status === 200 && corsOk(r.headers);
  anotar(res, 'jup_api_cors', ok, ok ? null
    : r.status !== 200 ? `respondió ${r.status} (${resumirError(r)})` : `access-control-allow-origin = ${JSON.stringify(r.headers.get('access-control-allow-origin'))}`);
}

// P0-9: solo los fixtures de T1 que falten en monitor/diseno/fixtures-pro/, una vez cada uno.
async function p0Fixtures(ctx, res, revisados, pool, dirSalida) {
  const faltan = revisados.filter((f) => !f.ok);
  const filas = [];
  for (const f of faltan) {
    const def = TABLA_T1.find((x) => x.fixture === f.fixture);
    const url = def.url || (def.urlConPool && pool ? def.urlConPool(pool) : null);
    const fila = { fixture: f.fixture, archivo: f.archivo, motivo: f.motivo, pedido: false, guardado: null, nota: null };
    filas.push(fila);
    if (!url) { fila.nota = def.fixture === 'gt_429.json' ? 'un 429 no se pide a propósito: T1 lo escribe a mano' : 'sin pool de GTA6 para armar la URL'; continue; }
    const r = await pedir(ctx, `P0-9 ${f.fixture}`, url);
    if (r.omitida) { fila.nota = r.error; continue; }
    fila.pedido = true;
    if (r.error || r.status !== 200 || !def.forma(r.json)) { fila.nota = r.error || `respondió ${r.status}${r.status === 200 ? ' con otra forma' : ''}`; continue; }
    await mkdir(dirSalida, { recursive: true });
    await writeFile(new URL(f.fixture, dirSalida), r.texto.replace(/\r\n/g, '\n'));
    fila.guardado = `pruebas/p0-fixtures/${f.fixture}`;
  }
  res.fixtures = { revisados: revisados.length, faltan: filas };
}

/** Ejecuta P0-1…P0-7, P0-9 y P0-10 en un orden que separa las peticiones a una misma API. */
export async function comprobar({ ctx = crearContexto(), dirFixtures = FIXTURES_PRO, dirSalidaFixtures = SALIDA_FIXTURES } = {}) {
  const res = nuevoResultado();
  const revisados = await revisarFixtures(dirFixtures);
  const pool = await poolGta6(dirFixtures);
  await p0Cotizacion(ctx, res);
  const v1 = await pedir(ctx, 'P0-3 1m', `${BINANCE}/ticker?symbols=${codificar(['BTCUSDT'])}&windowSize=1m`, { origen: true });
  await p0Tendencias(ctx, res);
  const v7 = await pedir(ctx, 'P0-3 7d', `${BINANCE}/ticker?symbols=${codificar(['BTCUSDT'])}&windowSize=7d`, { origen: true });
  p0Ventanas(res, v1, v7);
  await p0DataApi(ctx, res);
  await p0Pares(ctx, res);
  await p0Velas(ctx, res, pool);
  await p0JupApi(ctx, res);
  await p0Fixtures(ctx, res, revisados, pool, dirSalidaFixtures);
  res.peticiones = { total: ctx.lista.length, lista: ctx.lista };
  return res;
}

/* ---------- P0-8: CDN, rewrites y gzip (solo contra la URL de la web) ---------- */
export async function comprobarCdn(base, { fetch = globalThis.fetch, dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)), bypass = null, sufijo = Date.now().toString(36) } = {}) {
  const raizWeb = new URL(base);
  const local = raizWeb.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(raizWeb.hostname);
  if (raizWeb.protocol !== 'https:' && !local) throw new Error('la URL de --cdn debe ser https (o http://127.0.0.1)');
  const cabeceras = { 'User-Agent': AGENTE, Accept: 'application/json', 'Accept-Encoding': 'gzip' };
  if (bypass) cabeceras['x-vercel-protection-bypass'] = bypass;
  const n = { total: 0 };
  const get = async (ruta) => {
    n.total += 1;
    try {
      const r = await fetch(String(new URL(ruta, raizWeb)), { headers: cabeceras, redirect: 'manual', signal: AbortSignal.timeout(TIEMPO_LIMITE_MS) });
      const texto = await r.text();
      let json = null;
      try { json = JSON.parse(texto); } catch { /* no es JSON */ }
      return { status: r.status, headers: r.headers, json, texto };
    } catch (e) {
      return { error: motivoRed(e) };
    }
  };
  const cache = (r) => (r && !r.error ? r.headers.get('x-vercel-cache') : null);
  const valores = Object.fromEntries(CLAVES_CDN.map((c) => [c, null]));
  const motivos = {};
  const detalles = {};
  const cab = {};

  // 1. Dos peticiones seguidas a /api/estado (MISS → HIT) y /api/salud.
  const e1 = await get('/api/estado');
  await dormir(1000);
  const e2 = await get('/api/estado');
  const salud = await get('/api/salud');
  cab.estado_1 = cabecerasDe(e1, CABECERAS_CDN);
  cab.estado_2 = cabecerasDe(e2, CABECERAS_CDN);
  cab.salud = cabecerasDe(salud, CABECERAS_CDN);
  detalles.estado = { cache: [cache(e1), cache(e2)], status: [e1.status ?? null, e2.status ?? null], instancia: e1.error ? null : e1.headers.get('x-radar-instancia') };
  detalles.salud = salud.error ? { error: salud.error } : { status: salud.status, funcion: salud.json?.funcion ?? null, version: salud.json?.version ?? null };
  if (e1.error || salud.error) motivos.rewrites_ok = e1.error || salud.error;
  else {
    valores.rewrites_ok = e1.status === 200 && !!e1.headers.get('x-radar-instancia') && salud.json?.funcion === 'radar';
    if (!valores.rewrites_ok) motivos.rewrites_ok = `estado ${e1.status}, X-Radar-Instancia ${e1.headers.get('x-radar-instancia') ? 'sí' : 'no'}, funcion ${JSON.stringify(salud.json?.funcion ?? null)}`;
  }
  if (e2.error) motivos.cdn_hit = e2.error;
  else if (!cache(e2)) motivos.cdn_hit = 'sin x-vercel-cache: no responde el CDN de Vercel';
  else {
    valores.cdn_hit = ['HIT', 'STALE'].includes(cache(e2));
    if (!valores.cdn_hit) motivos.cdn_hit = `la 2.ª petición dio ${cache(e2)}`;
  }

  // 2. /api/precios con dos listas distintas: no deben compartir copia.
  const a = [SOL];
  const b = [USDC, SOL].sort();
  const pa = await get(`/api/precios?ids=${a.join(',')}`);
  await dormir(500);
  const pb = await get(`/api/precios?ids=${b.join(',')}`);
  cab.precios_a = cabecerasDe(pa, CABECERAS_CDN);
  cab.precios_b = cabecerasDe(pb, CABECERAS_CDN);
  const claves = (r) => (r && !r.error && esObjeto(r.json?.m) ? Object.keys(r.json.m).sort() : null);
  detalles.precios = { cache: [cache(pa), cache(pb)], status: [pa.status ?? null, pb.status ?? null], m_a: claves(pa), m_b: claves(pb) };
  if (pa.error || pb.error || pa.status !== 200 || pb.status !== 200 || !claves(pb)) {
    motivos.cdn_por_url = pa.error || pb.error || `precios respondió ${pa.status} y ${pb.status}`;
  } else {
    valores.cdn_por_url = claves(pb).includes(USDC) || cache(pb) === 'MISS';
    if (!valores.cdn_por_url) motivos.cdn_por_url = `?ids=B trajo ${JSON.stringify(claves(pb))} con ${cache(pb)}: comparte la copia de ?ids=A`;
  }

  // 3. 20 peticiones simultáneas a la misma clave fría de /api/buscar; cada MISS es una invocación.
  const q = `p0x${sufijo}`.slice(0, 44);
  const rafaga = await Promise.all(Array.from({ length: 20 }, () => get(`/api/buscar?q=${q}`)));
  await dormir(1000);
  const b21 = await get(`/api/buscar?q=${q}`);
  cab.buscar_21 = cabecerasDe(b21, CABECERAS_CDN);
  const buenas = rafaga.filter((r) => !r.error);
  const porCache = {};
  for (const r of buenas) { const c = cache(r) ?? 'sin cabecera'; porCache[c] = (porCache[c] || 0) + 1; }
  const instancias = [...new Set(buenas.map((r) => r.headers.get('x-radar-instancia')).filter(Boolean))];
  const misses = buenas.filter((r) => cache(r) === 'MISS').length;
  detalles.buscar = { q, respuestas: buenas.length, errores: rafaga.length - buenas.length, por_cache: porCache, misses, instancias,
    status: [...new Set(buenas.map((r) => r.status))], nota: 'contrasta con las líneas r=/api/buscar del registro de Vercel en ese minuto' };
  if (!buenas.length) motivos.cdn_agrupa = 'las 20 fallaron';
  else if (!buenas.some((r) => cache(r))) motivos.cdn_agrupa = 'sin x-vercel-cache: no responde el CDN de Vercel';
  else {
    valores.cdn_agrupa = misses <= 3;
    if (!valores.cdn_agrupa) motivos.cdn_agrupa = `${misses} MISS de 20 (máximo 3)`;
  }

  // 4. gzip propio servido desde la caché (un HIT con Content-Encoding: gzip).
  const hits = [e2, b21].filter((r) => r && !r.error && cache(r) === 'HIT');
  detalles.gzip = { hits: hits.length, encoding: hits.map((r) => r.headers.get('content-encoding')) };
  if (!hits.length) motivos.gzip_propio = 'no hubo ningún HIT para mirar';
  else {
    valores.gzip_propio = hits.some((r) => r.headers.get('content-encoding') === 'gzip');
    if (!valores.gzip_propio) motivos.gzip_propio = `HIT con Content-Encoding ${JSON.stringify(hits[0].headers.get('content-encoding'))}`;
  }
  detalles.nota_gzip = 'el CDN también puede comprimir con gzip: confírmalo con Server-Timing o el registro si sale verdadero';
  return { valores, motivos, detalles, cabeceras: cab, peticiones: n.total, base: raizWeb.origin };
}

/* ---------- p0.json ---------- */
async function leerJson(url) {
  try { return JSON.parse((await readFile(url, 'utf8')).replace(/^﻿/, '')); } catch { return null; }
}

/** Arma p0.json. Conserva lo de P0-8 si ya estaba (para que repetir P0 no lo borre). */
export function armar(res, anterior, fecha = new Date()) {
  const previo = esObjeto(anterior) ? anterior : {};
  const datos = { v: 1, fecha: fecha.toISOString(), origen: ORIGEN, ...res.valores };
  for (const c of CLAVES_CDN) datos[c] = previo[c] ?? null;
  datos.fecha_cdn = previo.fecha_cdn ?? null;
  datos.fixtures_faltan = (res.fixtures?.faltan ?? []).map((f) => f.fixture);
  datos.motivos = { ...res.motivos };
  datos.motivos_cdn = previo.motivos_cdn ?? {};
  datos.detalles = { ...res.detalles, 'P0-9': res.fixtures ?? null };
  if (previo.detalles && previo.detalles['P0-8']) datos.detalles['P0-8'] = previo.detalles['P0-8'];
  datos.cabeceras = { ...res.cabeceras };
  if (previo.cabeceras && previo.cabeceras['P0-8']) datos.cabeceras['P0-8'] = previo.cabeceras['P0-8'];
  datos.peticiones = res.peticiones;
  return datos;
}

export function armarCdn(cdn, anterior, fecha = new Date()) {
  const datos = esObjeto(anterior) ? { ...anterior } : { v: 1, fecha: null, origen: ORIGEN, ...Object.fromEntries(CLAVES.map((c) => [c, null])) };
  Object.assign(datos, cdn.valores);
  datos.fecha_cdn = fecha.toISOString();
  datos.motivos_cdn = cdn.motivos;
  datos.detalles = { ...(datos.detalles || {}), 'P0-8': { base: cdn.base, peticiones: cdn.peticiones, ...cdn.detalles } };
  datos.cabeceras = { ...(datos.cabeceras || {}), 'P0-8': cdn.cabeceras };
  return datos;
}

const legible = (v) => (v === true ? 'sí' : v === false ? 'no' : v === null || v === undefined ? '— (sin decidir)' : JSON.stringify(v));

function imprimir(datos, claves, motivos) {
  for (const c of claves) console.log(`${c.padEnd(18)} ${legible(datos[c])}${motivos[c] ? ` · ${motivos[c]}` : ''}`);
}

/* ---------- Línea de órdenes ---------- */
async function principal(args) {
  const opcion = (nombre) => { const i = args.indexOf(nombre); return i >= 0 ? args[i + 1] : undefined; };
  const conocidas = new Set(['--cdn', '--salida', '--fixtures', '--repetir', '--ayuda']);
  for (let i = 0; i < args.length; i += 1) {
    if (!conocidas.has(args[i])) { console.error(`opción desconocida: ${args[i]} (usa --ayuda)`); return 2; }
    if (['--cdn', '--salida', '--fixtures'].includes(args[i])) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) { console.error(`${args[i]} necesita un valor`); return 2; }
      i += 1;
    }
  }
  if (args.includes('--ayuda')) {
    console.log('node scripts/p0.mjs [--repetir] [--salida <p0.json>] [--fixtures <carpeta>]  ·  node scripts/p0.mjs --cdn <url>');
    return 0;
  }
  const salida = opcion('--salida') ? pathToFileURL(opcion('--salida')) : SALIDA;
  const anterior = await leerJson(salida);

  if (args.includes('--cdn')) {
    const cdn = await comprobarCdn(opcion('--cdn'), { bypass: process.env.VERCEL_BYPASS || null });
    const datos = armarCdn(cdn, anterior);
    await mkdir(new URL('./', salida), { recursive: true });
    await writeFile(salida, JSON.stringify(datos, null, 2) + '\n');
    console.log(`P0-8 contra ${cdn.base} (${cdn.peticiones} peticiones):`);
    imprimir(datos, CLAVES_CDN, cdn.motivos);
    return 0;
  }

  if (anterior && anterior.fecha && !args.includes('--repetir')) {
    console.error(`P0 ya se hizo el ${anterior.fecha} (${salida.pathname.split('/').slice(-2).join('/')}). Para repetirlo: --repetir.`);
    return 1;
  }
  const dirFixtures = opcion('--fixtures') ? pathToFileURL(opcion('--fixtures').replace(/[\\/]?$/, '/')) : FIXTURES_PRO;
  const dirSalidaFixtures = opcion('--salida') ? new URL('p0-fixtures/', salida) : SALIDA_FIXTURES;
  const res = await comprobar({ dirFixtures, dirSalidaFixtures });
  const datos = armar(res, anterior);
  await mkdir(new URL('./', salida), { recursive: true });
  await writeFile(salida, JSON.stringify(datos, null, 2) + '\n');
  console.log(`P0 · ${res.peticiones.total} peticiones a terceros (máximo ${MAX_PETICIONES}):`);
  for (const p of res.peticiones.lista) console.log(`  ${String(p.n).padStart(2)}. +${String(p.t_s).padStart(5)} s  ${p.prueba.padEnd(16)} ${p.host}${p.ruta}  ${p.status ?? p.error}`);
  imprimir(datos, CLAVES, res.motivos);
  console.log(`fixtures de T1: ${res.fixtures.revisados - res.fixtures.faltan.length}/${res.fixtures.revisados} en fixtures-pro${res.fixtures.faltan.length ? `; faltan ${datos.fixtures_faltan.join(', ')}` : ''}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await principal(process.argv.slice(2));
}
