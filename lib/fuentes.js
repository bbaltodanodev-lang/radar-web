// Fuentes públicas de Radar (las mismas que usa monitor.py), con caché en memoria. Es la lógica de la primera web
// pública (los campos v1 de /api/estado y la ficha de /api/moneda?contrato=&pool=), que se conserva con lo que
// exporta. Desde Radar Pro las peticiones pasan por red.js (lista blanca, limitador por fuente con prioridades,
// tiempo límite y un reintento) y la caché es memo.js (la de toda la función, D18). Si una fuente falla se sirve su
// último dato bueno durante un rato y se espera antes de reintentar.
import * as binance from './binance.js';
import * as dex from './dex.js';
import { tendenciasCoingecko, accionYahoo } from './externas.js';
import * as gt from './gt.js';
import * as jupiter from './jupiter.js';
import { memo } from './memo.js';
import { explota, narrativa } from './puntuar.js';
import { pedir } from './red.js';
import { resumenFuente } from './registro.js';
import { ahora, limpiar, normalizar, num, segundosIso } from './util.js';

// SOL envuelto, USDC y USDT: no son memecoins y se ignoran en las tendencias.
export const NO_MEMECOINS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);
export const NO_CRIPTO_MEME = new Set(['USDC', 'USDT', 'SOL', 'WSOL', 'JITOSOL', 'MSOL', 'BSOL', 'JUPSOL', 'INF', 'USDS', 'PYUSD']);
// Radar GTA: tokens con nombres de GTA que pasan los mínimos de liquidez y volumen (ninguno es oficial).
export const PALABRAS_RADAR = ['GTA', 'GTA6', 'GTA VI', 'Grand Theft', 'Vice City', 'Leonida', 'Rockstar', 'Dacity'];
const ACTIVOS = [
  { id: 'BTC', nombre: 'Bitcoin' },
  { id: 'ETH', nombre: 'Ethereum' },
  { id: 'TTWO', nombre: 'Take-Two (Nasdaq)' },
  { id: 'TTWOUSDT', nombre: 'Perpetuo TTWO (Binance)' },
];

/** ¿Es una acción tokenizada (xStock)? Jupiter la marca en tags («stocks»); la primera web miraba el nombre. */
export function esXstock(token) {
  const tags = Array.isArray(token?.tags) ? token.tags : [];
  return tags.some((x) => String(x).toLowerCase().includes('stock')) || String(token?.name || '').toLowerCase().includes('stock');
}

/* ---------- Salud de cada fuente (el pie de la web) ---------- */
const NOMBRES = [['Binance', 'bin'], ['Binance futuros', 'binf'], ['Yahoo Finance', 'yahoo'], ['GeckoTerminal', 'gt'],
  ['Jupiter', 'jup'], ['DexScreener', 'dex'], ['CoinGecko', 'cg']];

export function estadoFuentes() {
  return NOMBRES.map(([nombre, clave]) => {
    const s = resumenFuente(clave);
    return {
      nombre,
      estado: s.fallos ? `fallando (${s.fallos} seguidas)` : s.ultimo_ok ? 'ok' : 'pendiente',
      ultimo: s.ultimo_ok,
      error: s.error,
    };
  });
}

/* ---------- Peticiones y caché ---------- */
/** GET a una API de la lista blanca → el JSON (lanza si falla). */
export async function pedirJson(url, espera = 8000) {
  return (await pedir(url, { timeout_ms: espera })).json;
}

/** El valor de «clave» si tiene menos de «segundos»; si no, lo pide con «obtener». La salud de cada fuente la
 *  anota red.js; «fuente» se conserva por compatibilidad. */
export function enCache(clave, segundos, fuente, obtener) {
  return memo(clave, segundos, obtener);
}

/* ---------- Mercado: BTC, ETH, TTWO y su perpetuo ---------- */
async function binanceSpot(simbolos, opciones) {
  const { filas } = await binance.ticker24h(simbolos, { memo_s: 30, ...opciones });
  return Object.fromEntries(filas.map((f) => [f.symbol, {
    precio: num(f.lastPrice), cambio_24h: num(f.priceChangePercent), volumen_24h: num(f.quoteVolume), extra: {},
  }]));
}

async function binanceFuturo(simbolo, opciones) {
  const { ticker, indice } = await binance.futuro(simbolo, opciones);
  const proxima = num(indice.nextFundingTime);
  return {
    precio: num(ticker.lastPrice),
    cambio_24h: num(ticker.priceChangePercent),
    volumen_24h: num(ticker.quoteVolume),
    extra: {
      precio_marca: num(indice.markPrice),
      financiacion_pct: (num(indice.lastFundingRate) || 0) * 100,
      proxima_financiacion: proxima ? proxima / 1000 : null,
    },
  };
}

/** Precio de una acción en Yahoo Finance (API pública no oficial). */
async function accion(simbolo, opciones) {
  const datos = await accionYahoo(simbolo, opciones);
  const meta = datos.chart.result[0].meta;
  const precio = num(meta.regularMarketPrice);
  const previo = num(meta.chartPreviousClose) || num(meta.previousClose);
  const sesion = (meta.currentTradingPeriod || {}).regular || {};
  const t = ahora();
  const abierto = Object.keys(sesion).length > 0 && (sesion.start || 0) <= t && t <= (sesion.end || 0);
  return {
    precio,
    cambio_24h: precio && previo ? (precio / previo - 1) * 100 : null,
    volumen_24h: null,
    extra: { mercado_abierto: abierto, cierre_anterior: previo, minimo_52s: num(meta.fiftyTwoWeekLow), maximo_52s: num(meta.fiftyTwoWeekHigh) },
  };
}

export async function leerMercado(opciones = {}) {
  const [spot, futuro, ttwo] = await Promise.allSettled([
    binanceSpot(['BTCUSDT', 'ETHUSDT'], opciones),
    binanceFuturo('TTWOUSDT', opciones),
    accion('TTWO', opciones),
  ]);
  const datos = {};
  if (spot.status === 'fulfilled') {
    datos.BTC = spot.value.BTCUSDT;
    datos.ETH = spot.value.ETHUSDT;
  }
  if (ttwo.status === 'fulfilled') datos.TTWO = ttwo.value;
  if (futuro.status === 'fulfilled') datos.TTWOUSDT = futuro.value;
  return ACTIVOS.filter((a) => datos[a.id] && datos[a.id].precio != null).map((a) => ({
    id: a.id, nombre: a.nombre, precio: datos[a.id].precio, cambio_ventana: null, cambio_24h: datos[a.id].cambio_24h, extra: datos[a.id].extra,
  }));
}

/* ---------- Jupiter: tendencia, actividad orgánica, holders y auditoría ---------- */
function resumirJupiter(token, t) {
  const est = Object.fromEntries(['5m', '1h', '6h', '24h'].map((k) => [k, token[`stats${k}`] || {}]));
  const auditoria = token.audit || {};
  const creado = segundosIso(token.createdAt);
  const icono = String(token.icon || '');
  const volumen = (k) => {
    const compras = num(est[k].buyVolume), ventas = num(est[k].sellVolume);
    return compras != null || ventas != null ? (compras || 0) + (ventas || 0) : null;
  };
  return {
    simbolo: limpiar(token.symbol, 20) || '?',
    nombre: limpiar(token.name, 40),
    contrato: String(token.id || ''),
    red: 'solana',
    pool: String((token.firstPool || {}).id || ''),
    icono: icono.startsWith('https://') ? icono : '',
    precio: num(token.usdPrice),
    liquidez: num(token.liquidity),
    mcap: num(token.mcap) || num(token.fdv),
    volumen_h1: volumen('1h'),
    volumen_24h: volumen('24h'),
    cambio_m5: num(est['5m'].priceChange),
    cambio_h1: num(est['1h'].priceChange),
    cambio_h6: num(est['6h'].priceChange),
    cambio_24h: num(est['24h'].priceChange),
    compras_vol_h1: num(est['1h'].buyVolume),
    ventas_vol_h1: num(est['1h'].sellVolume),
    traders_h1: est['1h'].numTraders ?? null,
    organico: num(token.organicScore),
    organico_nivel: limpiar(token.organicScoreLabel, 10),
    holders: token.holderCount ?? null,
    holders_cambio_h1: num(est['1h'].holderChange),
    holders_cambio_24h: num(est['24h'].holderChange),
    top_holders_pct: num(auditoria.topHoldersPercentage),
    mint_libre: !token.mintAuthority,
    freeze_libre: !token.freezeAuthority,
    verificado: Boolean(token.isVerified),
    edad_horas: creado ? (t - creado) / 3600 : null,
  };
}

/** ¿Entra este token de Jupiter en el universo? (ni SOL ni estables ni xStocks). */
export function memecoinJupiter(token) {
  const contrato = String(token?.id || ''), simbolo = String(token?.symbol || '');
  return Boolean(contrato) && !NO_MEMECOINS.has(contrato) && !NO_CRIPTO_MEME.has(simbolo.toUpperCase()) && !esXstock(token);
}

export async function leerJupiter(opciones = {}) {
  // Las tres listas de la última hora y lo que está en tendencia en los últimos 5 minutos
  // (así entran las recién nacidas que explotan).
  const listas = await jupiter.listas(opciones);
  const t = ahora();
  const tokens = new Map();
  for (const l of listas) {
    if (!l) continue;
    for (const token of l.tokens) {
      if (!token || typeof token !== 'object' || !memecoinJupiter(token) || tokens.has(String(token.id))) continue;
      tokens.set(String(token.id), resumirJupiter(token, t));
    }
  }
  return tokens;
}

/* ---------- GeckoTerminal: pools en tendencia y lo más operado en Pump.fun ---------- */
/** Pools de GeckoTerminal (con include=base_token) convertidos a filas del monitor. */
function parsearPools(datos, t) {
  const tokens = new Map((datos.included || []).map((tok) => [tok.id, tok.attributes || {}]));
  const filas = [];
  for (const pool of datos.data || []) {
    const a = pool.attributes || {};
    const relaciones = pool.relationships || {};
    const baseId = String((((relaciones.base_token || {}).data) || {}).id || '');
    const contrato = baseId.includes('_') ? baseId.slice(baseId.indexOf('_') + 1) : '';
    if (!contrato || NO_MEMECOINS.has(contrato)) continue;
    const token = tokens.get(baseId) || {};
    const simbolo = limpiar(token.symbol || String(a.name || '?').split(' / ')[0], 20);
    const nombre = limpiar(token.name || simbolo, 40);
    const icono = String(token.image_url || '');
    const creado = segundosIso(a.pool_created_at);
    const tx1 = (a.transactions || {}).h1 || {}, tx24 = (a.transactions || {}).h24 || {};
    const cambios = a.price_change_percentage || {};
    const volumen = a.volume_usd || {};
    const fila = {
      simbolo,
      nombre,
      contrato,
      red: 'solana',
      pool: String(a.address || ''),
      icono: icono.startsWith('https://') ? icono : '',
      narrativa: narrativa(nombre, simbolo),
      dex: limpiar((((relaciones.dex || {}).data) || {}).id, 20),
      precio: num(a.base_token_price_usd),
      liquidez: num(a.reserve_in_usd),
      mcap: num(a.market_cap_usd) || num(a.fdv_usd),
      volumen_h1: num(volumen.h1),
      volumen_24h: num(volumen.h24),
      cambio_m5: num(cambios.m5),
      cambio_h1: num(cambios.h1),
      cambio_h6: num(cambios.h6),
      cambio_24h: num(cambios.h24),
      compradores_h1: tx1.buyers ?? null,
      vendedores_h1: tx1.sellers ?? null,
      compradores_24h: tx24.buyers ?? null,
      vendedores_24h: tx24.sellers ?? null,
      edad_horas: creado ? (t - creado) / 3600 : null,
    };
    fila.explota = explota(fila);
    filas.push(fila);
  }
  return filas;
}

function filasDePaginas(paginas) {
  const t = ahora();
  const filas = [], vistos = new Set();
  for (const p of paginas) {
    if (!p) continue;
    for (const fila of parsearPools(p.json, t)) {
      if (vistos.has(fila.contrato)) continue;
      vistos.add(fila.contrato);
      filas.push(fila);
    }
  }
  return filas;
}

export async function leerTendencias(opciones = {}) {
  // Dos páginas de tendencia y las recién creadas: así entran las que acaban de salir y ya explotan.
  return filasDePaginas(await gt.tendencias(opciones));
}

export async function leerTopsPump(opciones = {}) {
  // Lo que más se opera en Pump.fun (curva) y en PumpSwap (ya graduadas), por volumen de 24 h.
  return filasDePaginas(await gt.tops(opciones));
}

/* ---------- DexScreener ---------- */
const liquidezDe = (par) => num((par.liquidity || {}).usd) || 0;

/** Datos útiles de un par de DexScreener. */
function resumirPar(par) {
  const base = par.baseToken || {};
  const txns = par.txns || {};
  const volumen = par.volume || {};
  const cambio = par.priceChange || {};
  const info = par.info || {};
  const creado = num(par.pairCreatedAt);
  const imagen = String(info.imageUrl || '');
  return {
    precio: num(par.priceUsd),
    simbolo: limpiar(base.symbol, 20) || '?',
    nombre_token: limpiar(base.name, 40),
    contrato: String(base.address || ''),
    pool: String(par.pairAddress || ''),
    icono: imagen.startsWith('https://') ? imagen : '',
    red: limpiar(par.chainId, 20),
    dex: limpiar(par.dexId, 20),
    liquidez: num((par.liquidity || {}).usd),
    volumen_24h: num(volumen.h24),
    volumen_h1: num(volumen.h1),
    cambio_m5: num(cambio.m5),
    cambio_h1: num(cambio.h1),
    cambio_h6: num(cambio.h6),
    cambio_24h: num(cambio.h24),
    compras_h1: (txns.h1 || {}).buys ?? null,
    ventas_h1: (txns.h1 || {}).sells ?? null,
    compras_24h: (txns.h24 || {}).buys ?? null,
    ventas_24h: (txns.h24 || {}).sells ?? null,
    fdv: num(par.fdv),
    mcap: num(par.marketCap),
    edad_horas: creado ? (ahora() - creado / 1000) / 3600 : null,
    boost: Math.trunc(num((par.boosts || {}).active) || 0),
  };
}

/** De una lista de pares, el de más liquidez de cada contrato del lote (sin distinguir mayúsculas). */
export function paresPrincipales(pares, lote) {
  const elegidos = new Map();
  for (const par of Array.isArray(pares) ? pares : []) {
    const direccion = String((par?.baseToken || {}).address || '').toLowerCase();
    for (const c of lote) {
      if (direccion === c.toLowerCase() && (!elegidos.has(c) || liquidezDe(par) > liquidezDe(elegidos.get(c)))) elegidos.set(c, par);
    }
  }
  return elegidos;
}

/** Para cada contrato, el par con más liquidez. */
async function dexTokens(contratos, opciones) {
  const elegidos = new Map();
  for (const lote of dex.lotes(contratos)) {
    const { pares } = await dex.tokens(lote, { prioridad: dex.PRIORIDAD_DEX.ficha, ...opciones });
    for (const [c, par] of paresPrincipales(pares, lote)) elegidos.set(c, par);
  }
  return new Map([...elegidos].map(([c, par]) => [c, resumirPar(par)]));
}

export async function leerRadarGta(opciones = {}) {
  const claves = PALABRAS_RADAR.map(normalizar);
  // Una búsqueda por palabra, cada una con su memo: las que no caben en el límite de DexScreener esperan a la siguiente.
  const respuestas = await Promise.allSettled(PALABRAS_RADAR.map((p) => dex.buscar(p, opciones)));
  const encontrados = new Map();
  for (const r of respuestas) {
    if (r.status !== 'fulfilled') continue;
    for (const par of r.value.pairs || []) {
      const base = par.baseToken || {};
      const direccion = String(base.address || '');
      const texto = normalizar(`${base.name || ''} ${base.symbol || ''}`);
      if (par.chainId !== 'solana' || !direccion || !claves.some((k) => k && texto.includes(k))) continue;
      if (!encontrados.has(direccion) || liquidezDe(par) > liquidezDe(encontrados.get(direccion))) encontrados.set(direccion, par);
    }
  }
  return [...encontrados.values()].map(resumirPar)
    .filter((d) => (d.liquidez || 0) >= 10_000 && (d.volumen_24h || 0) >= 25_000)
    .sort((a, b) => (b.volumen_24h || 0) - (a.volumen_24h || 0));
}

/* ---------- CoinGecko: lo más buscado en 24 h ---------- */
export async function leerCoingecko(opciones = {}) {
  const datos = await tendenciasCoingecko(opciones);
  return (datos.coins || []).map((elemento) => {
    const moneda = elemento.item || {};
    const extra = moneda.data || {};
    const ident = String(moneda.id || '');
    return {
      id: ident,
      nombre: limpiar(moneda.name, 40),
      simbolo: limpiar(moneda.symbol, 20).toUpperCase(),
      rango: moneda.market_cap_rank ?? null,
      precio: num(extra.price),
      cambio_24h: num((extra.price_change_percentage_24h || {}).usd),
      url: `https://www.coingecko.com/es/monedas/${encodeURIComponent(ident)}`,
    };
  });
}

/* ---------- Detalle de una moneda (la ficha de la primera web pública) ---------- */
const VALIDO = /^[A-Za-z0-9]{20,64}$/;

/**
 * Holders, permisos del token y precio por hora de las últimas 24 h. Se guarda 2 minutos por moneda. Desde Radar Pro
 * pasa por el limitador de GeckoTerminal (sin el tope propio de 30 fichas por minuto, §2.6).
 */
export function detalleMoneda(contrato, pool, opciones = {}) {
  if (!VALIDO.test(contrato || '') || (pool && !VALIDO.test(pool))) return Promise.resolve({ error: 'contrato no válido' });
  return enCache(`detalle:${contrato}:${pool || ''}`, 120, null, async () => {
    const detalle = await armarDetalle(contrato, pool, opciones);
    // Sin holders ni velas no hay nada que guardar: se reintenta pasado un minuto.
    if (detalle.error_info && !detalle.velas) throw new Error(detalle.error_info);
    return detalle;
  });
}

async function armarDetalle(contrato, pool, { presupuesto = null } = {}) {
  const detalle = { contrato };
  // GeckoTerminal deja 4 s entre llamadas: la ficha espera su turno dentro de su presupuesto.
  const espera = { presupuesto, espera_max_ms: 5000 };
  const [info, pares] = await Promise.allSettled([gt.info(contrato, espera), dexTokens([contrato], { presupuesto })]);
  if (info.status === 'fulfilled') {
    const a = (info.value.json.data || {}).attributes || {};
    const holders = a.holders || {};
    const reparto = holders.distribution_percentage || {};
    Object.assign(detalle, {
      holders: holders.count ?? null,
      top10_pct: num(reparto.top_10),
      mint_authority: String(a.mint_authority || 'desconocido'),
      freeze_authority: String(a.freeze_authority || 'desconocido'),
      honeypot: String(a.is_honeypot || 'desconocido'),
      twitter: limpiar(a.twitter_handle, 40),
      web: (a.websites || []).filter((w) => String(w).startsWith('https://')).slice(0, 2),
    });
  } else {
    detalle.error_info = limpiar(info.reason && info.reason.message, 120);
  }
  // El pool de Jupiter suele ser el primero (la curva de Pump.fun): se busca el de más liquidez.
  const par = pares.status === 'fulfilled' ? pares.value.get(contrato) : null;
  if (par && par.pool) pool = par.pool;
  if (pool) {
    try {
      // token=<contrato>: sin él, en algunos pools vienen los precios del otro token del par.
      const datos = (await gt.velasV1(pool, contrato, espera)).json;
      const lista = ((datos.data || {}).attributes || {}).ohlcv_list || [];
      const velas = lista.filter((v) => Array.isArray(v) && v.length >= 5 && num(v[4]))
        .map((v) => [num(v[0]), num(v[4])])
        .sort((a, b) => (a[0] || 0) - (b[0] || 0));
      detalle.velas = velas;
      const rendimientos = [];
      for (let i = 1; i < velas.length; i++) {
        if (velas[i - 1][1] && velas[i][1]) rendimientos.push(Math.log(velas[i][1] / velas[i - 1][1]));
      }
      if (rendimientos.length >= 4) {
        const media = rendimientos.reduce((s, r) => s + r, 0) / rendimientos.length;
        const varianza = rendimientos.reduce((s, r) => s + (r - media) ** 2, 0) / (rendimientos.length - 1);
        detalle.volatilidad_h_pct = Math.sqrt(varianza) * 100;
      }
    } catch (e) {
      detalle.error_velas = limpiar(e && e.message, 120);
    }
  }
  return detalle;
}
