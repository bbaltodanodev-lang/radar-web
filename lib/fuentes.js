// Fuentes públicas de Radar (las mismas que usa monitor.py), con caché en memoria.
// Fluid compute reutiliza la instancia entre peticiones: así cada fuente se consulta como mucho una vez
// por intervalo aunque entren muchas visitas. Si una fuente falla se sirve su último dato bueno durante
// un rato y se espera antes de reintentar (5 minutos tras un 429).
import { explota, narrativa } from './puntuar.js';
import { ahora, limpiar, normalizar, num, segundosIso } from './util.js';

const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RadarWeb/1.0';
const VIEJO_MAXIMO = 30 * 60; // segundos que se sigue sirviendo un dato si su fuente falla
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';
// SOL envuelto, USDC y USDT: no son memecoins y se ignoran en las tendencias.
const NO_MEMECOINS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);
const NO_CRIPTO_MEME = new Set(['USDC', 'USDT', 'SOL', 'WSOL', 'JITOSOL', 'MSOL', 'BSOL', 'JUPSOL', 'INF', 'USDS', 'PYUSD']);
// Radar GTA: tokens con nombres de GTA que pasan los mínimos de liquidez y volumen (ninguno es oficial).
const PALABRAS_RADAR = ['GTA', 'GTA6', 'GTA VI', 'Grand Theft', 'Vice City', 'Leonida', 'Rockstar', 'Dacity'];
const ACTIVOS = [
  { id: 'BTC', nombre: 'Bitcoin' },
  { id: 'ETH', nombre: 'Ethereum' },
  { id: 'TTWO', nombre: 'Take-Two (Nasdaq)' },
  { id: 'TTWOUSDT', nombre: 'Perpetuo TTWO (Binance)' },
];

/* ---------- Salud de cada fuente (el pie de la web) ---------- */
const NOMBRES = ['Binance', 'Binance futuros', 'Yahoo Finance', 'GeckoTerminal', 'Jupiter', 'DexScreener', 'CoinGecko'];
const salud = new Map(NOMBRES.map((n) => [n, { fallos: 0, ultimo: null, error: '' }]));

export function estadoFuentes() {
  return [...salud].map(([nombre, s]) => ({
    nombre,
    estado: s.fallos ? `fallando (${s.fallos} seguidas)` : s.ultimo ? 'ok' : 'pendiente',
    ultimo: s.ultimo,
    error: s.error,
  }));
}

/* ---------- Peticiones y caché ---------- */
export async function pedirJson(url, espera = 8000) {
  let r;
  try {
    r = await fetch(url, { headers: { 'User-Agent': AGENTE, Accept: 'application/json' }, signal: AbortSignal.timeout(espera) });
  } catch (e) {
    throw new Error(e && e.name === 'TimeoutError' ? 'no respondió a tiempo' : 'sin conexión');
  }
  if (!r.ok) {
    const error = new Error(`respondió ${r.status}`);
    error.status = r.status;
    throw error;
  }
  return r.json();
}

const memoria = new Map();

/** El valor de «clave» si tiene menos de «segundos»; si no, lo pide con «obtener». «fuente» (opcional) anota la salud. */
export function enCache(clave, segundos, fuente, obtener) {
  const e = memoria.get(clave);
  if (e && e.promesa) return e.promesa;
  if (e && ahora() < e.hasta) return e.valor !== undefined ? Promise.resolve(e.valor) : Promise.reject(e.error);
  if (memoria.size > 400) podar();
  const s = fuente && salud.get(fuente);
  const promesa = obtener().then((valor) => {
    memoria.set(clave, { valor, t: ahora(), hasta: ahora() + segundos });
    if (s) { s.fallos = 0; s.ultimo = ahora(); s.error = ''; }
    return valor;
  }, (error) => {
    if (s) { s.fallos += 1; s.error = limpiar(error && error.message, 120); }
    const viejo = e && e.valor !== undefined && ahora() - e.t < VIEJO_MAXIMO;
    const espera = error && error.status === 429 ? 300 : 60;
    memoria.set(clave, { valor: viejo ? e.valor : undefined, t: viejo ? e.t : 0, hasta: ahora() + espera, error });
    if (viejo) return e.valor;
    throw error;
  });
  memoria.set(clave, { ...e, promesa });
  return promesa;
}

// Las fichas de monedas abiertas crean una entrada cada una: se borran las que ya no sirven.
function podar() {
  const t = ahora();
  for (const [clave, e] of memoria) if (!e.promesa && t > e.hasta && t - (e.t || 0) > VIEJO_MAXIMO) memoria.delete(clave);
}

/* ---------- Mercado: BTC, ETH, TTWO y su perpetuo ---------- */
async function binanceSpot(simbolos) {
  const consulta = encodeURIComponent(JSON.stringify(simbolos));
  let error;
  // El segundo es el espejo público de datos de Binance.
  for (const base of ['https://api.binance.com', 'https://data-api.binance.vision']) {
    try {
      const filas = await pedirJson(`${base}/api/v3/ticker/24hr?symbols=${consulta}`);
      return Object.fromEntries(filas.map((f) => [f.symbol, {
        precio: num(f.lastPrice), cambio_24h: num(f.priceChangePercent), volumen_24h: num(f.quoteVolume), extra: {},
      }]));
    } catch (e) {
      error = e;
    }
  }
  throw error;
}

async function binanceFuturo(simbolo) {
  const s = encodeURIComponent(simbolo);
  const [ticker, indice] = await Promise.all([
    pedirJson(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`),
    pedirJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${s}`),
  ]);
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
async function accion(simbolo) {
  const datos = await pedirJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simbolo)}?range=1d&interval=5m`);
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

export async function leerMercado() {
  const [spot, futuro, ttwo] = await Promise.allSettled([
    enCache('binance-spot', 20, 'Binance', () => binanceSpot(['BTCUSDT', 'ETHUSDT'])),
    enCache('binance-futuro', 20, 'Binance futuros', () => binanceFuturo('TTWOUSDT')),
    enCache('yahoo-ttwo', 60, 'Yahoo Finance', () => accion('TTWO')),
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

export async function leerJupiter() {
  // Las tres listas de la última hora y lo que está en tendencia en los últimos 5 minutos
  // (así entran las recién nacidas que explotan). Jupiter permite unas 5 consultas cada 10 s.
  const pedidos = [['toptrending', '1h', 100], ['toporganicscore', '1h', 100], ['toptraded', '1h', 100], ['toptrending', '5m', 50]];
  const listas = await Promise.allSettled(pedidos.map(([categoria, intervalo, limite]) =>
    enCache(`jupiter:${categoria}:${intervalo}`, 120, 'Jupiter', async () => {
      const lista = await pedirJson(`https://lite-api.jup.ag/tokens/v2/${categoria}/${intervalo}?limit=${limite}`);
      return Array.isArray(lista) ? lista : [];
    })));
  const t = ahora();
  const tokens = new Map();
  for (const r of listas) {
    if (r.status !== 'fulfilled') continue;
    for (const token of r.value) {
      const contrato = String(token.id || ''), nombre = String(token.name || ''), simbolo = String(token.symbol || '');
      if (!contrato || NO_MEMECOINS.has(contrato) || tokens.has(contrato)
          || NO_CRIPTO_MEME.has(simbolo.toUpperCase()) || nombre.toLowerCase().includes('stock')) continue;
      tokens.set(contrato, resumirJupiter(token, t));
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

export async function leerTendencias() {
  // Dos páginas de tendencia y las recién creadas: así entran las que acaban de salir y ya explotan.
  const urls = [`${GT}/trending_pools?page=1&include=base_token`, `${GT}/trending_pools?page=2&include=base_token`,
    `${GT}/new_pools?page=1&include=base_token`];
  const paginas = await enCache('gt:tendencias', 120, 'GeckoTerminal', () => Promise.all(urls.map((u) => pedirJson(u))));
  const t = ahora();
  const filas = [], vistos = new Set();
  for (const datos of paginas) {
    for (const fila of parsearPools(datos, t)) {
      if (vistos.has(fila.contrato)) continue;
      vistos.add(fila.contrato);
      filas.push(fila);
    }
  }
  return filas;
}

export async function leerTopsPump() {
  // Lo que más se opera en Pump.fun (curva) y en PumpSwap (ya graduadas), por volumen de 24 h.
  const urls = ['pump-fun', 'pumpswap'].map((dex) => `${GT}/dexes/${dex}/pools?page=1&sort=h24_volume_usd_desc&include=base_token`);
  const paginas = await enCache('gt:tops', 300, 'GeckoTerminal', () => Promise.all(urls.map((u) => pedirJson(u))));
  const t = ahora();
  return paginas.flatMap((datos) => parsearPools(datos, t));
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

/** Para cada contrato, el par con más liquidez. */
async function dexTokens(contratos) {
  const elegidos = new Map();
  for (let i = 0; i < contratos.length; i += 30) {
    const lote = contratos.slice(i, i + 30);
    const pares = await pedirJson(`https://api.dexscreener.com/tokens/v1/solana/${lote.map(encodeURIComponent).join(',')}`);
    for (const par of Array.isArray(pares) ? pares : []) {
      const direccion = String((par.baseToken || {}).address || '').toLowerCase();
      for (const c of lote) {
        if (direccion === c.toLowerCase() && (!elegidos.has(c) || liquidezDe(par) > liquidezDe(elegidos.get(c)))) elegidos.set(c, par);
      }
    }
  }
  return new Map([...elegidos].map(([c, par]) => [c, resumirPar(par)]));
}

export async function leerRadarGta() {
  const claves = PALABRAS_RADAR.map(normalizar);
  const respuestas = await enCache('dex:radar', 300, 'DexScreener', () =>
    Promise.all(PALABRAS_RADAR.map((p) => pedirJson('https://api.dexscreener.com/latest/dex/search?q=' + encodeURIComponent(p)))));
  const encontrados = new Map();
  for (const datos of respuestas) {
    for (const par of datos.pairs || []) {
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
export async function leerCoingecko() {
  const datos = await enCache('coingecko', 300, 'CoinGecko', () => pedirJson('https://api.coingecko.com/api/v3/search/trending'));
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

/* ---------- Detalle de una moneda (la ficha) ---------- */
const VALIDO = /^[A-Za-z0-9]{20,64}$/;

/**
 * Holders, permisos del token y precio por hora de las últimas 24 h. Se guarda 2 minutos por moneda,
 * para no gastar el límite de GeckoTerminal.
 */
export function detalleMoneda(contrato, pool) {
  if (!VALIDO.test(contrato || '') || (pool && !VALIDO.test(pool))) return Promise.resolve({ error: 'contrato no válido' });
  return enCache(`detalle:${contrato}:${pool || ''}`, 120, null, async () => {
    const detalle = await armarDetalle(contrato, pool);
    // Sin holders ni velas no hay nada que guardar: se reintenta pasado un minuto.
    if (detalle.error_info && !detalle.velas) throw new Error(detalle.error_info);
    return detalle;
  });
}

async function armarDetalle(contrato, pool) {
  const detalle = { contrato };
  const [info, pares] = await Promise.allSettled([pedirJson(`${GT}/tokens/${contrato}/info`), dexTokens([contrato])]);
  if (info.status === 'fulfilled') {
    const a = (info.value.data || {}).attributes || {};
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
      const datos = await pedirJson(`${GT}/pools/${pool}/ohlcv/hour?limit=24&token=${contrato}`);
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
