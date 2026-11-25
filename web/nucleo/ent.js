// El `ent` de cada moneda: las entradas del modelo «¿Le meto?» (§2.3 y §3.4 de spec-radar-v2.md; §2.3.1 y §3.5
// de spec-radar-pro.md).
//
// Traducción fiel de Python, con los mismos nombres en camelCase, las mismas claves de salida y el mismo orden de
// operaciones:
// - de monitor/diseno/generar_ejemplos.py: fase_de, construir_ent (y ent_vacio), mapear_shield, sanear_json y
//   redondear_ent (iguales que en monitor_v2.py);
// - de monitor/monitor_v2.py: resumir_jupiter, resumir_par (con `ahora` como parámetro en vez del reloj), limpiar,
//   epoca_iso y lo que hacen con `vivo` las tareas que lo llenan: aplicarPrecios (HiloPrecios.aplicar, con la
//   moneda quieta y el arranque de §3.5 de la v2), aplicarSearch (HiloDatos.t_stats), aplicarDex
//   (leer_dexscreener_tokens con con_hora y HiloDatos.t_dex) y aplicarShield (HiloDatos.t_shield);
// - de Monitor._ficha_info y Monitor._ficha_velas: resumirGtInfo, puntosVelas, aplicarGtInfo y aplicarVelas.
// La paridad con Python la comprueban pruebas/paridad/ent_ref.py y pruebas/paridad/ent.test.mjs (P3).
//
// En la nube (§2.3.1) no hay buffer: aplicarSearch y construirEnt se llaman con historial = null, con t1 = t_resp −
// Age y sin slots (así t_precio = t_resp − Age − (máx priceBlockId del lote − priceBlockId) × 0,4).
//
// Donde Python lanzaría con una entrada mal formada (KeyError, TypeError…), las funciones de traducción también
// lanzan; construirEnt lo atrapa y devuelve el ent vacío (precio null: el modelo dirá «?»), como Python. Las
// funciones aplicar* y entPublicable nunca lanzan.
//
// Módulo ES puro (sin DOM, sin red y sin node:), compartido por el navegador y las funciones de Vercel.
import { Historial, sigmaDeVelas } from './historial.js';
import { ESTABLES, PRECIO_SI, RETRASO_DEX_S, SOL_MINT, elegirPrecio, horaDeBloque, observarSlot } from './precio.js';
import {
  cifras, clave, contiene, esDict, finito, iterar, leer, maxPy, minPy, numero, o, obtener, obtenerO, poner, primero,
  quitarBordes, redondeo, texto, verdadero,
} from './validar.js';

// ------------------------------------------------------------------ utilidades de monitor_v2.py
/** limpiar(): quita caracteres de control y recorta (los nombres de los tokens los elige cualquiera). */
export function limpiar(valor, largo = 80) {
  const limpio = quitarBordes(texto(o(valor, '')).replace(/[\x00-\x1f\x7f]/g, ' '));
  const letras = Array.from(limpio);
  return letras.length <= largo ? limpio : letras.slice(0, largo - 1).join('') + '…';
}

// datetime.fromisoformat (Python 3.13) para fechas de calendario: AAAA-MM-DD o AAAAMMDD, y opcionalmente un
// separador cualquiera y la hora (hh[:mm[:ss[.ffffff…]]] o hhmm[ss]) con zona (+hh[:mm[:ss]]). Las fechas por
// semana ISO (2026-W45-3), que Python también acepta, aquí dan null.
const RE_ISO = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2}))(?:.(\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,](\d*))?)?)?([+-]\d{2}(?::?\d{2}(?::?\d{2}(?:\.\d+)?)?)?)?)?$/su;
const RE_ZONA = /^([+-])(\d{2})(?::?(\d{2})(?::?(\d{2})(?:\.(\d+))?)?)?$/;

function diasCiviles(a, m, d) {    // días desde 1970-01-01 (calendario gregoriano proléptico)
  const y = m <= 2 ? a - 1 : a;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

const bisiesto = (a) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
const DIAS_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Segundos epoch de un texto ISO 8601, como datetime.fromisoformat(...).timestamp() (microsegundos truncados; sin
 *  zona, hora local). null si no se puede leer. */
function segundosIso(t) {
  if (typeof t !== 'string') return null;
  const m = RE_ISO.exec(t);
  if (!m) return null;
  const anio = +m[1], mes = +(m[2] ?? m[4]), dia = +(m[3] ?? m[5]);
  if (anio < 1 || mes < 1 || mes > 12 || dia < 1) return null;
  if (dia > (mes === 2 && bisiesto(anio) ? 29 : DIAS_MES[mes - 1])) return null;
  const h = +(m[6] ?? 0), mi = +(m[7] ?? 0), s = +(m[8] ?? 0);
  if (h > 23 || mi > 59 || s > 59) return null;
  const micro = m[9] ? +(m[9] + '000000').slice(0, 6) : 0;
  let total;                        // microsegundos desde 1970 (BigInt: el año 9999 no cabe en 2^53)
  if (m[10]) {
    const z = RE_ZONA.exec(m[10]);
    if (!z) return null;
    const zs = (+z[2]) * 3600 + (+(z[3] ?? 0)) * 60 + (+(z[4] ?? 0));
    const zus = z[5] ? +(z[5] + '000000').slice(0, 6) : 0;
    if (zs * 1e6 + zus >= 86400e6) return null;
    const signo = z[1] === '-' ? -1n : 1n;
    const base = BigInt(diasCiviles(anio, mes, dia)) * 86400n + BigInt(h * 3600 + mi * 60 + s);
    total = base * 1000000n + BigInt(micro) - signo * (BigInt(zs) * 1000000n + BigInt(zus));
  } else {
    const fecha = new Date(0);
    fecha.setFullYear(anio, mes - 1, dia);
    fecha.setHours(h, mi, s, 0);
    const ms = fecha.getTime();
    if (!Number.isFinite(ms)) return null;
    total = BigInt(ms) * 1000n + BigInt(micro);
  }
  return Number(total) / 1e6;
}

/** epoca_iso(): segundos epoch de una fecha ISO 8601 (con «Z» o con zona); null si no se puede leer. */
export const epocaIso = (valor) => segundosIso(texto(valor).replace(/Z/g, '+00:00'));

// ------------------------------------------------------------------ resúmenes (monitor_v2.py, §3.11 de la v2)
/** _suma_ops: compras + ventas (operaciones) si al menos una es un número; si no, null. */
function sumaOps(compras, ventas) {
  const c = numero(compras), v = numero(ventas);
  return c !== null || v !== null ? Math.trunc((c || 0) + (v || 0)) : null;
}

/** resumir_jupiter(token, t): el resumen de un token de Jupiter (search o listas) que usan construirEnt y la v1. */
export function resumirJupiter(token, t) {
  const estadisticas = {};
  for (const k of ['5m', '1h', '6h', '24h']) estadisticas[k] = o(obtener(token, `stats${k}`), {});
  const auditoria = o(obtener(token, 'audit'), {});
  const creado = epocaIso(obtener(token, 'createdAt'));     // str(None) = «None»: no es una fecha
  const icono = texto(o(obtener(token, 'icon'), ''));

  const volumen = (k) => {
    const compras = numero(obtener(estadisticas[k], 'buyVolume')), ventas = numero(obtener(estadisticas[k], 'sellVolume'));
    return compras !== null || ventas !== null ? (compras || 0) + (ventas || 0) : null;
  };
  const e = (k, campo) => obtener(estadisticas[k], campo);
  const lp = obtener(token, 'launchpad'), gp = obtener(token, 'graduatedPool');

  return {
    simbolo: limpiar(obtener(token, 'symbol'), 20) || '?',
    nombre: limpiar(obtener(token, 'name'), 40),
    contrato: texto(o(obtener(token, 'id'), '')),
    red: 'solana',
    pool: texto(o(obtener(o(obtener(token, 'firstPool'), {}), 'id'), '')),
    icono: icono.startsWith('https://') ? icono : '',
    precio: numero(obtener(token, 'usdPrice')),
    liquidez: numero(obtener(token, 'liquidity')),
    mcap: numero(obtener(token, 'mcap')) || numero(obtener(token, 'fdv')),
    volumen_h1: volumen('1h'),
    volumen_24h: volumen('24h'),
    cambio_m5: numero(e('5m', 'priceChange')),
    cambio_h1: numero(e('1h', 'priceChange')),
    cambio_h6: numero(e('6h', 'priceChange')),
    cambio_24h: numero(e('24h', 'priceChange')),
    compras_vol_h1: numero(e('1h', 'buyVolume')),
    ventas_vol_h1: numero(e('1h', 'sellVolume')),
    traders_h1: e('1h', 'numTraders'),
    organico: numero(obtener(token, 'organicScore')),
    organico_nivel: limpiar(obtener(token, 'organicScoreLabel'), 10),
    holders: obtener(token, 'holderCount'),
    holders_cambio_h1: numero(e('1h', 'holderChange')),
    holders_cambio_24h: numero(e('24h', 'holderChange')),
    top_holders_pct: numero(obtener(auditoria, 'topHoldersPercentage')),
    mint_libre: !verdadero(obtener(token, 'mintAuthority')),
    freeze_libre: !verdadero(obtener(token, 'freezeAuthority')),
    verificado: verdadero(obtener(token, 'isVerified')),
    edad_horas: verdadero(creado) ? (t - creado) / 3600 : null,
    // v2 (§3.11): lo que necesita construirEnt
    launchpad: typeof lp === 'string' ? lp : null,
    graduated_pool: typeof gp === 'string' ? gp : null,
    graduado_en: verdadero(obtener(token, 'graduatedAt')) ? epocaIso(obtener(token, 'graduatedAt')) : null,
    creado_en: creado,
    actualizado_en: verdadero(obtener(token, 'updatedAt')) ? epocaIso(obtener(token, 'updatedAt')) : null,
    price_block: numero(obtener(token, 'priceBlockId')),
    dev_pct: numero(obtener(auditoria, 'devBalancePercentage')),
    dev_mints: obtener(auditoria, 'devMints'),
    dev_migr: obtener(auditoria, 'devMigrations'),
    sus: obtener(auditoria, 'isSus') === true,
    bo1: numero(e('1h', 'buyOrganicVolume')),
    so1: numero(e('1h', 'sellOrganicVolume')),
    org_compradores1: e('1h', 'numOrganicBuyers'),
    ops_c1: e('1h', 'numBuys'),
    ops_v1: e('1h', 'numSells'),
    netos1: e('1h', 'numNetBuyers'),
    ops5: sumaOps(e('5m', 'numBuys'), e('5m', 'numSells')),
    vol24: volumen('24h'),
  };
}

/** liquidez_de: liquidity.usd del par, o 0. */
export const liquidezDe = (par) => numero(obtener(o(obtener(par, 'liquidity'), {}), 'usd')) || 0.0;

/** resumir_par(par): los datos útiles de un par de DexScreener. `ahora` (segundos epoch) solo se usa para
 *  edad_horas; en monitor_v2.py es el reloj. */
export function resumirPar(par, ahora = Date.now() / 1000) {
  const base = o(obtener(par, 'baseToken'), {});
  const txns = o(obtener(par, 'txns'), {});
  const volumen = o(obtener(par, 'volume'), {});
  const cambio = o(obtener(par, 'priceChange'), {});
  const info = o(obtener(par, 'info'), {});
  const creado = numero(obtener(par, 'pairCreatedAt'));
  const url = texto(o(obtener(par, 'url'), ''));
  const imagen = texto(o(obtener(info, 'imageUrl'), ''));
  const liq = () => o(obtener(par, 'liquidity'), {});
  const tx = (w, k) => obtener(o(obtener(txns, w), {}), k);
  const etiquetas = obtener(par, 'labels');
  const quote = () => o(obtener(par, 'quoteToken'), {});
  return {
    precio: numero(obtener(par, 'priceUsd')),
    simbolo: limpiar(obtener(base, 'symbol'), 20) || '?',
    nombre_token: limpiar(obtener(base, 'name'), 40),
    contrato: texto(o(obtener(base, 'address'), '')),
    pool: texto(o(obtener(par, 'pairAddress'), '')),
    icono: imagen.startsWith('https://') ? imagen : '',
    red: limpiar(obtener(par, 'chainId'), 20),
    dex: limpiar(obtener(par, 'dexId'), 20),
    url: url.startsWith('https://') ? url : '',
    liquidez: numero(obtener(liq(), 'usd')),
    volumen_24h: numero(obtener(volumen, 'h24')),
    volumen_h1: numero(obtener(volumen, 'h1')),
    cambio_m5: numero(obtener(cambio, 'm5')),
    cambio_h1: numero(obtener(cambio, 'h1')),
    cambio_h6: numero(obtener(cambio, 'h6')),
    cambio_24h: numero(obtener(cambio, 'h24')),
    compras_m5: tx('m5', 'buys'),
    ventas_m5: tx('m5', 'sells'),
    compras_h1: tx('h1', 'buys'),
    ventas_h1: tx('h1', 'sells'),
    compras_24h: tx('h24', 'buys'),
    ventas_24h: tx('h24', 'sells'),
    fdv: numero(obtener(par, 'fdv')),
    mcap: numero(obtener(par, 'marketCap')),
    edad_horas: verdadero(creado) ? (ahora - creado / 1000) / 3600 : null,
    boost: Math.trunc(numero(obtener(o(obtener(par, 'boosts'), {}), 'active')) || 0),
    tiene_web: verdadero(obtener(info, 'websites')),
    tiene_redes: verdadero(obtener(info, 'socials')),
    // v2 (§3.11): lo que necesitan faseDe y construirEnt
    dex_id: texto(o(obtener(par, 'dexId'), '')),
    liq_quote: numero(obtener(liq(), 'quote')),
    quote_contrato: texto(o(obtener(quote(), 'address'), '')),
    quote_simbolo: texto(o(obtener(quote(), 'symbol'), '')),
    etiquetas: Array.isArray(etiquetas) ? etiquetas.map((x) => texto(x)) : [],
    volumen_m5: numero(obtener(volumen, 'm5')),
    creado_en: verdadero(creado) ? creado / 1000 : null,
  };
}

/** t_dato de DexScreener: t_resp − age − 15 (age es la cabecera de la respuesta, 0 si no viene). */
export const horaDex = (tResp, age) => tResp - maxPy(0.0, numero(age) || 0.0) - RETRASO_DEX_S;

/** Monitor._ficha_info: GT tokens/{c}/info (la respuesta entera) → gt_info = {t, holders, top10, mint, freeze,
 *  honeypot, web, twitter}, que usa construirEnt (holders, top10, permisos y trampa). */
export function resumirGtInfo(datos, t) {
  let info = esDict(datos) ? o(obtener(o(obtener(datos, 'data'), {}), 'attributes'), {}) : {};
  info = esDict(info) ? info : {};
  const holders = esDict(obtener(info, 'holders')) ? obtener(info, 'holders') : {};
  const reparto = esDict(obtener(holders, 'distribution_percentage')) ? obtener(holders, 'distribution_percentage') : {};
  const siNo = (v) => {
    const x = quitarBordes(texto(o(v, ''))).toLowerCase();
    return x === 'yes' || x === 'no' ? x : null;
  };
  const cuenta = numero(obtener(holders, 'count'));
  const webs = obtener(info, 'websites');
  return {
    t,
    holders: cuenta !== null ? Math.trunc(cuenta) : null,
    top10: numero(obtener(reparto, 'top_10')),
    mint: siNo(obtener(info, 'mint_authority')),
    freeze: siNo(obtener(info, 'freeze_authority')),
    honeypot: siNo(obtener(info, 'is_honeypot')),
    web: Array.isArray(webs) ? webs.filter((w) => typeof w === 'string' && w.startsWith('https://')).slice(0, 2) : [],
    twitter: limpiar(obtener(info, 'twitter_handle'), 40),
  };
}

/** Monitor._ficha_velas: la lista ohlcv de GT (respuesta entera o la lista) → puntos [ts, apertura, máximo,
 *  mínimo, cierre] sin repetir ts, en orden y como mucho los `maximo` más nuevos (60 en la ficha). */
export function puntosVelas(datos, maximo = 60) {
  let lista = datos;
  if (esDict(datos)) lista = obtener(o(obtener(o(obtener(datos, 'data'), {}), 'attributes'), {}), 'ohlcv_list');
  const porTs = new Map();
  for (const v of Array.isArray(lista) ? lista : []) {
    if (!Array.isArray(v) || v.length < 5) continue;
    const ts = numero(v[0]), cierre = numero(v[4]);
    if (ts === null || cierre === null || cierre <= 0) continue;
    const k = Math.trunc(ts);
    porTs.set(k, [k, numero(v[1]), numero(v[2]), numero(v[3]), cierre]);
  }
  const puntos = [...porTs.keys()].sort((a, b) => a - b).map((k) => porTs.get(k));
  return maximo > 0 ? puntos.slice(-maximo) : puntos;
}

// ------------------------------------------------------------------ fase, ent y Shield (generar_ejemplos.py)
/** fase_de(dex, jup) → [fase, canonico], según el par principal de DexScreener y el resumen de Jupiter. */
export function faseDe(dex, jup) {
  if (verdadero(jup) && verdadero(obtener(jup, 'graduated_pool')) && (!verdadero(dex) || clave(dex, 'dex_id') === 'pumpfun')) {
    return ['pumpswap', null];                  // recién graduada y DexScreener aún no lo sabe
  }
  if (verdadero(dex)) {
    const d = clave(dex, 'dex_id');
    const et = o(obtener(dex, 'etiquetas'), []);
    if (d === 'pumpfun') return ['curva', null];
    if (d === 'pumpswap') {
      const gp = obtener(o(jup, {}), 'graduated_pool');
      return ['pumpswap', verdadero(gp) ? clave(dex, 'pool') === gp : null];
    }
    if (contiene('LaunchLab', et) || contiene('DBC', et)) return ['curva_otra', null];   // curvas de lanzamiento
    if (d === 'raydium') {
      if (contiene('CLMM', et)) return ['otro', null];              // liquidez concentrada
      if (contiene('CPMM', et)) return ['raydium_cpmm', null];      // varios niveles de comisión
      return ['raydium', null];                                      // AMM v4
    }
    if (typeof d !== 'string') throw new TypeError('dex_id no es un texto');
    if (d.startsWith('meteora')) {
      if (contiene('DLMM', et)) return ['otro', null];              // liquidez concentrada en bins
      return ['meteora', null];
    }
    return ['otro', null];
  }
  if (verdadero(jup) && obtener(jup, 'launchpad') === 'pump.fun') return ['curva', null];
  return [null, null];
}

export const VENTA_VACIA = Object.freeze({ ok: null, t: null, r: null, m: null, app: null, fallos: 0, trampa: false });
export const CLAVES_ENT = Object.freeze(['contrato', 'precio', 't_precio', 't_act', 'mcap', 'fase', 'canonico',
  'launchpad', 'liq_quote_usd', 'liq_usd', 'edad_h', 'c_m5', 'c_h1', 'c_h6', 'c_h24', 'hist', 'sigma_h',
  'sigma_fuente', 'bv1', 'sv1', 'bo1', 'so1', 'org_compradores1', 'ops_c1', 'ops_v1', 'ops5', 'traders1', 'netos1',
  'vol24', 'organico', 'organico_score', 'holders', 'top10', 'dev_pct', 'dev_mints', 'dev_migr', 'mint_libre',
  'freeze_libre', 'sus', 'honeypot', 'shield_graves', 't_shield', 'venta', 'cot']);

/** ent con todas las claves de §2.3 y sin datos (precio null: el modelo dirá «?», regla 0). */
export function entVacio(mint) {
  const ent = {};
  for (const k of CLAVES_ENT) ent[k] = null;
  ent.contrato = mint;
  ent.hist = { m5: null, h1: null, h6: null, h24: null };
  ent.sus = false;
  ent.shield_graves = [];
  ent.venta = { ...VENTA_VACIA };
  ent.cot = null;
  return ent;
}

const dePump = (mint, dex) => texto(mint).endsWith('pump') || contiene(obtener(dex, 'dex_id'), ['pumpfun', 'pumpswap']);
const HISTORIAL_VACIO = new Historial();

/** construir_ent(vivo, historial, mint, ahora, precio_si=30): el ent de una moneda según §2.3 de la v2. Nunca lanza:
 *  ante un error devuelve el ent sin datos. En la nube, `historial` puede ser null (sin buffer: hist y sigma_h en
 *  null). */
export function construirEnt(vivo, historial, mint, ahora, precioSi = PRECIO_SI) {
  try {
    return construirEntInterno(vivo, historial || HISTORIAL_VACIO, mint, ahora, precioSi);
  } catch {
    return entVacio(mint);
  }
}

function construirEntInterno(vivo, historial, mint, ahora, precioSi) {
  const jup = leer(vivo.jup, mint);
  const dex = leer(vivo.dex, mint);
  const j = o(jup, {}), d = o(dex, {});
  const gt = o(leer(vivo.gt_info, mint), {});
  const sUsd = finito(clave(o(vivo.sol, [null]), 0));
  const ent = entVacio(mint);

  // Precio y edad
  const elegido = elegirPrecio(vivo, mint, ahora, precioSi);
  let precio = null;
  if (verdadero(elegido)) {
    precio = elegido[0];
    ent.t_precio = elegido[1];
    ent.precio = precio;
  }
  if (jup !== null) {
    const horas = [finito(obtener(j, 'actualizado_en')), finito(obtener(j, 't_stats'))].filter((x) => x !== null);
    ent.t_act = horas.length ? horas.reduce(minPy) : null;
  } else if (dex !== null) {
    ent.t_act = finito(obtener(d, 't_dato'));
  }

  // Mercado y profundidad
  ent.mcap = primero(obtener(j, 'mcap'), obtener(d, 'mcap'), obtener(d, 'fdv'));
  [ent.fase, ent.canonico] = faseDe(dex, jup);
  ent.launchpad = typeof obtener(j, 'launchpad') === 'string' ? obtener(j, 'launchpad') : null;
  if (ent.fase !== 'curva' && dex !== null) {
    const q = finito(obtener(d, 'liq_quote'));
    if (q !== null && obtener(d, 'quote_contrato') === SOL_MINT) {
      ent.liq_quote_usd = sUsd !== null && sUsd > 0 ? q * sUsd : null;
    } else if (q !== null && contiene(obtener(d, 'quote_contrato'), ESTABLES)) {
      ent.liq_quote_usd = q;
    }
    ent.liq_usd = finito(obtener(d, 'liquidez'));
  }
  let creado = finito(obtener(j, 'creado_en'));
  if (creado === null && jup === null && dex !== null && !dePump(mint, d)) creado = finito(obtener(d, 'creado_en'));
  ent.edad_h = creado !== null ? maxPy(0.0, (ahora - creado) / 3600) : null;

  // Movimiento del precio: del buffer, con la tolerancia de L7 (tras un hueco no vale: spec-lapsos-dinero.md §2.3); si
  // no hay, de las estadísticas. Como construir_ent de generar_ejemplos.py (punto_hace).
  const p5 = (historial.puntoHace(mint, 300, ahora) || [null, null])[1];
  const p1 = (historial.puntoHace(mint, 3600, ahora) || [null, null])[1];
  ent.hist = { m5: p5, h1: p1, h6: null, h24: null };
  ent.c_m5 = verdadero(precio) && verdadero(p5) ? (precio / p5 - 1) * 100 : primero(obtener(j, 'cambio_m5'), obtener(d, 'cambio_m5'));
  ent.c_h1 = verdadero(precio) && verdadero(p1) ? (precio / p1 - 1) * 100 : primero(obtener(j, 'cambio_h1'), obtener(d, 'cambio_h1'));
  ent.c_h6 = primero(obtener(j, 'cambio_h6'), obtener(d, 'cambio_h6'));
  ent.c_h24 = primero(obtener(j, 'cambio_24h'), obtener(d, 'cambio_24h'));
  const sigma = historial.sigmaH(mint, ahora);
  if (sigma !== null) {
    ent.sigma_h = sigma;
    ent.sigma_fuente = 'buffer';
  } else if (finito(obtener(o(leer(vivo.velas, mint), {}), 'sigma_h')) !== null) {
    ent.sigma_h = clave(leer(vivo.velas, mint), 'sigma_h');
    ent.sigma_fuente = 'velas';
  }

  // Actividad: stats1h y stats5m de Jupiter search; sin Jupiter, DexScreener
  if (jup !== null) {
    ent.bv1 = finito(obtener(j, 'compras_vol_h1'));
    ent.sv1 = finito(obtener(j, 'ventas_vol_h1'));
    ent.bo1 = finito(obtener(j, 'bo1'));
    ent.so1 = finito(obtener(j, 'so1'));
    ent.org_compradores1 = finito(obtener(j, 'org_compradores1'));
    ent.ops_c1 = finito(obtener(j, 'ops_c1'));
    ent.ops_v1 = finito(obtener(j, 'ops_v1'));
    ent.traders1 = finito(obtener(j, 'traders_h1'));
    ent.netos1 = finito(obtener(j, 'netos1'));
    const nivel = obtener(j, 'organico_nivel');
    ent.organico = contiene(nivel, ['high', 'medium', 'low']) ? nivel : null;
    ent.organico_score = finito(obtener(j, 'organico'));
  } else if (dex !== null) {
    ent.ops_c1 = finito(obtener(d, 'compras_h1'));
    ent.ops_v1 = finito(obtener(d, 'ventas_h1'));
  }
  ent.vol24 = primero(obtener(j, 'vol24'), obtener(d, 'volumen_24h'));
  // ops5: el más reciente de Jupiter (stats5m) y DexScreener (txns.m5)
  const ops = [];
  if (finito(obtener(j, 'ops5')) !== null && ent.t_act !== null && jup !== null) ops.push([ent.t_act, clave(j, 'ops5')]);
  if (finito(obtener(d, 'compras_m5')) !== null && finito(obtener(d, 'ventas_m5')) !== null
      && finito(obtener(d, 't_dato')) !== null) {
    ops.push([clave(d, 't_dato'), clave(d, 'compras_m5') + clave(d, 'ventas_m5')]);
  }
  if (ops.length) {
    let mejor = ops[0];
    for (const op of ops.slice(1)) if (op[0] > mejor[0]) mejor = op;
    ent.ops5 = mejor[1];
  } else {
    ent.ops5 = null;
  }

  // Seguridad
  ent.holders = primero(obtener(j, 'holders'), obtener(gt, 'holders'));
  ent.top10 = primero(obtener(j, 'top_holders_pct'), obtener(gt, 'top10'));
  ent.dev_pct = finito(obtener(j, 'dev_pct'));
  ent.dev_mints = finito(obtener(j, 'dev_mints'));
  ent.dev_migr = finito(obtener(j, 'dev_migr'));
  for (const [campo, k] of [['mint_libre', 'mint'], ['freeze_libre', 'freeze']]) {
    if (jup !== null && typeof obtener(j, campo) === 'boolean') ent[campo] = clave(j, campo);
    else if (contiene(obtener(gt, k), ['yes', 'no'])) ent[campo] = clave(gt, k) === 'no';
  }
  ent.sus = obtener(j, 'sus') === true;
  const honeypot = obtener(gt, 'honeypot');
  ent.honeypot = contiene(honeypot, ['yes', 'no']) ? honeypot : null;
  const shield = leer(vivo.shield, mint);
  if (verdadero(shield)) {
    ent.shield_graves = iterar(o(obtener(shield, 'graves'), [])).filter((t) => typeof t === 'string');
    ent.t_shield = finito(obtener(shield, 't'));
  }
  const venta = leer(vivo.venta, mint);
  if (verdadero(venta)) {
    const v = {};
    for (const k of Object.keys(VENTA_VACIA)) v[k] = obtenerO(venta, k, VENTA_VACIA[k]);   // sin sin_ruta ni apartada_hasta
    ent.venta = v;
  }
  ent.cot = null;                                       // la rellena el cliente
  return ent;
}

export const GRAVES_SHIELD = Object.freeze([['PERMANENT_DELEGATE', 'tiene delegado permanente'],
  ['TRANSFER_FEE', 'cobra comisión al transferir'], ['TRANSFER_HOOK', 'tiene reglas ocultas al transferir'],
  ['NON_TRANSFERABLE', 'no se puede transferir'], ['NOT_SELLABLE', 'no se puede vender'],
  ['FREEZE', 'pueden congelar tu saldo'], ['MINT_AUTHORITY', 'pueden crear más monedas']]);
export const INFO_SHIELD = Object.freeze({ NOT_VERIFIED: 'sin verificar', LOW_ORGANIC_ACTIVITY: 'poca actividad orgánica',
  NEW_LISTING: 'recién listada', LOW_LIQUIDITY: 'poca liquidez', HIGH_SUPPLY_CONCENTRATION: 'muy concentrada' });

/** mapear_shield(avisos) → [graves, info]: los avisos de Jupiter Shield de una moneda, en español. */
export function mapearShield(avisos) {
  const graves = [], info = [];
  for (const aviso of Array.isArray(avisos) ? avisos : []) {
    if (!esDict(aviso)) continue;
    const tipo = texto(o(obtener(aviso, 'type'), '')).toUpperCase();
    let t = null;
    for (const [c, tx] of GRAVES_SHIELD) {
      if (tipo.includes(c)) {
        t = tx;
        break;
      }
    }
    let grave = t !== null;
    if (!grave && texto(o(obtener(aviso, 'severity'), '')).toLowerCase() === 'critical') {
      t = 'aviso grave de Jupiter';
      grave = true;
    }
    if (!grave) t = Object.prototype.hasOwnProperty.call(INFO_SHIELD, tipo) ? INFO_SHIELD[tipo] : 'aviso de Jupiter';
    info.push({ tipo, texto: t, grave });
    if (grave && !graves.includes(t)) graves.push(t);
  }
  return [graves, info];
}

// ------------------------------------------------------------------ serialización (§2.3 de la v2)
/** sanear_json: cambia todo número no finito por null, en cualquier nivel (las listas y los objetos se copian). */
export function sanearJson(v, vistos = new WeakSet()) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (Array.isArray(v) || esDict(v)) {
    if (vistos.has(v)) return null;              // un ciclo (Python acabaría en RecursionError)
    vistos.add(v);
    let salida;
    if (Array.isArray(v)) {
      salida = v.map((x) => sanearJson(x, vistos));
    } else {
      salida = {};
      for (const [k, x] of Object.entries(v)) poner(salida, k, sanearJson(x, vistos));
    }
    vistos.delete(v);
    return salida;
  }
  return v;
}

/** redondear_ent: precios con 6 cifras significativas, horas con 0,1 s, % con 0,01, USD y volúmenes con 2
 *  decimales, sigma_h y edad_h con 4. Devuelve una copia (lanza si `ent` no es un objeto, como Python). */
export function redondearEnt(ent) {
  if (!esDict(ent)) throw new TypeError('el ent no es un objeto');
  const e = {};
  for (const [k, v] of Object.entries(ent)) poner(e, k, v);
  e.precio = cifras(obtener(e, 'precio'));
  const hist = o(obtener(e, 'hist'), {});
  if (!esDict(hist)) throw new TypeError('hist no es un objeto');
  const h = {};
  for (const [k, v] of Object.entries(hist)) poner(h, k, cifras(v));
  e.hist = h;
  for (const k of ['t_precio', 't_act', 't_shield']) e[k] = redondeo(obtener(e, k), 1);
  for (const k of ['c_m5', 'c_h1', 'c_h6', 'c_h24', 'top10', 'dev_pct', 'organico_score']) e[k] = redondeo(obtener(e, k), 2);
  for (const k of ['mcap', 'liq_quote_usd', 'liq_usd', 'bv1', 'sv1', 'bo1', 'so1', 'vol24']) e[k] = redondeo(obtener(e, k), 2);
  e.sigma_h = redondeo(obtener(e, 'sigma_h'), 4);
  e.edad_h = redondeo(obtener(e, 'edad_h'), 4);
  const venta = obtener(e, 'venta');
  if (esDict(venta)) e.venta = { ...venta, t: redondeo(obtener(venta, 't'), 1), r: redondeo(obtener(venta, 'r'), 6) };
  return e;
}

/** _ent_publicable: el ent tal como va en el JSON (redondeado y saneado). Nunca lanza: si no se puede redondear,
 *  el ent vacío de su contrato. */
export function entPublicable(ent) {
  try {
    return sanearJson(redondearEnt(ent));
  } catch {
    return sanearJson(entVacio(esDict(ent) ? obtener(ent, 'contrato') : null));
  }
}

// ------------------------------------------------------------------ productores de `vivo` (monitor_v2.py)
function recalcular(vivo, historial, mints, ahora, precioSi) {
  for (const x of mints) poner(vivo.ents, x, construirEnt(vivo, historial, x, ahora, precioSi));
}

/** HiloPrecios.aplicar: una respuesta de price v3 (`datos`, recibida en t1). Apunta el blockId de SOL en los slots,
 *  guarda vivo.sol, y para cada moneda el precio con su hora real: si su blockId no cambió y su ops5 < 5 (moneda
 *  quieta), t1; si no, horaDeBloque (en el arranque, con el blockId más alto del lote). Lo añade al Historial y
 *  rehace su ent (para el ops5 de la próxima moneda quieta). Devuelve los mints con precio nuevo. Nunca lanza. */
export function aplicarPrecios(vivo, historial, datos, t1, { ahora = t1, precioSi = PRECIO_SI } = {}) {
  const nuevos = [];
  try {
    if (!esDict(datos)) return nuevos;
    const bloques = Object.values(datos).filter(esDict).map((d) => numero(obtener(d, 'blockId'))).filter((b) => b !== null);
    const respaldo = bloques.length ? bloques.reduce(maxPy) : null;
    const sol = obtener(datos, SOL_MINT);
    if (esDict(sol)) {
      const b = numero(obtener(sol, 'blockId'));
      if (b !== null) observarSlot(vivo, b, t1);          // el blockId de SOL alimenta slot_ahora
      const p = numero(obtener(sol, 'usdPrice'));
      if (p !== null && p > 0) {
        const tSol = b !== null ? horaDeBloque(vivo, t1, b, respaldo) : t1;
        vivo.sol = [p, tSol, numero(obtener(sol, 'priceChange24h'))];
      }
    }
    for (const [mint, d] of Object.entries(datos)) {
      if (mint === SOL_MINT || !esDict(d)) continue;
      const p = numero(obtener(d, 'usdPrice')), b = numero(obtener(d, 'blockId'));
      if (p === null || p <= 0 || b === null) continue;  // sin blockId no se sabe la hora del dato
      const previo = leer(vivo.precios, mint);
      const ops5 = finito(obtener(o(leer(vivo.ents, mint), {}), 'ops5'));
      const quieta = Array.isArray(previo) && previo.length > 3 && previo[3] === b && ops5 !== null && ops5 < 5;
      const tPrecio = quieta ? t1 : horaDeBloque(vivo, t1, b, respaldo);
      poner(vivo.precios, mint, [p, tPrecio, 'j', b]);
      if (historial) historial.agregar(mint, tPrecio, p);
      nuevos.push(mint);
    }
    recalcular(vivo, historial, nuevos, ahora, precioSi);
  } catch {
    // datos con otra forma: lo aplicado hasta aquí se queda
  }
  return nuevos;
}

/** HiloDatos.t_stats: una respuesta de tokens/v2/search (`lista`, recibida en t1). Guarda vivo.jup con t_stats y
 *  t_precio (horaDeBloque del priceBlockId, con el más alto del lote en el arranque; sin priceBlockId, como mucho
 *  updatedAt), añade el precio al Historial y rehace los ent de `mints` (por defecto, los que llegaron). Con
 *  `mints`, solo se usan los tokens pedidos. En la nube, t1 = t_resp − Age y vivo sin slots (§2.3.1). Un token que
 *  no se puede resumir se salta (Python pararía la tarea). Devuelve los contratos guardados. Nunca lanza. */
export function aplicarSearch(vivo, historial, lista, t1, { mints = null, ahora = t1, precioSi = PRECIO_SI } = {}) {
  const hechos = [];
  try {
    if (!Array.isArray(lista)) return hechos;
    const pedidos = Array.isArray(mints) ? new Set(mints) : null;
    const tokens = lista.filter((x) => esDict(x) && (pedidos ? pedidos.has(obtener(x, 'id')) : typeof obtener(x, 'id') === 'string'));
    const bloques = tokens.map((x) => numero(obtener(x, 'priceBlockId'))).filter((b) => b !== null);
    const respaldo = bloques.length ? bloques.reduce(maxPy) : null;
    for (const token of tokens) {
      let j;
      try {
        j = resumirJupiter(token, t1);
      } catch {
        continue;
      }
      j.t_stats = t1;
      if (j.price_block !== null) j.t_precio = horaDeBloque(vivo, t1, j.price_block, respaldo);
      else if (j.actualizado_en !== null) j.t_precio = minPy(t1, j.actualizado_en);   // como mucho, la hora de las stats
      else j.t_precio = null;
      poner(vivo.jup, j.contrato, j);
      if (j.precio !== null && j.t_precio !== null && historial) historial.agregar(j.contrato, j.t_precio, j.precio);
      hechos.push(j.contrato);
    }
    recalcular(vivo, historial, pedidos ? mints : hechos, ahora, precioSi);
  } catch {
    // lista con otra forma: lo aplicado hasta aquí se queda
  }
  return hechos;
}

/** leer_dexscreener_tokens(con_hora=True) + HiloDatos.t_dex, para una respuesta de tokens/v1/solana/<lote>
 *  (`pares`, recibida en t1 con la cabecera `age`): para cada contrato del lote, el par con más liquidez, resumido
 *  y con t_dato = t1 − age − 15. Lo guarda en vivo.dex, añade su precio al Historial y rehace los ent del lote.
 *  Devuelve los contratos con par. Nunca lanza. */
export function aplicarDex(vivo, historial, pares, contratos, t1, { age = 0, ahora = t1, precioSi = PRECIO_SI } = {}) {
  const hechos = [];
  try {
    const lote = Array.isArray(contratos) ? contratos.filter((c) => typeof c === 'string') : [];
    const elegidos = new Map();
    for (const par of Array.isArray(pares) ? pares : []) {
      let direccion;
      try {
        direccion = texto(o(obtener(o(obtener(par, 'baseToken'), {}), 'address'), '')).toLowerCase();
      } catch {
        continue;
      }
      for (const c of lote) {
        if (direccion === c.toLowerCase() && (!elegidos.has(c) || liquidezDe(par) > liquidezDe(elegidos.get(c)))) {
          elegidos.set(c, par);
        }
      }
    }
    const tDato = horaDex(t1, age);
    for (const [c, par] of elegidos) {
      let resumen;
      try {
        resumen = resumirPar(par, t1);
      } catch {
        continue;
      }
      resumen.t_dato = tDato;
      poner(vivo.dex, c, resumen);
      if (resumen.precio !== null && historial) historial.agregar(c, tDato, resumen.precio);
      hechos.push(c);
    }
    recalcular(vivo, historial, lote, ahora, precioSi);
  } catch {
    // pares con otra forma: lo aplicado hasta aquí se queda
  }
  return hechos;
}

/** HiloDatos.t_shield: los avisos de ultra/v1/shield (`warnings`, recibidos en t) de cada mint del lote, en
 *  vivo.shield = {t, graves, info}; rehace los ent del lote. Nunca lanza. */
export function aplicarShield(vivo, historial, avisos, lote, t, { ahora = t, precioSi = PRECIO_SI } = {}) {
  const hechos = [];
  try {
    if (!esDict(avisos) || !Array.isArray(lote)) return hechos;
    for (const x of lote) {
      const [graves, info] = mapearShield(o(obtener(avisos, x), []));
      poner(vivo.shield, x, { t, graves, info });
      hechos.push(x);
    }
    recalcular(vivo, historial, hechos, ahora, precioSi);
  } catch {
    // avisos con otra forma
  }
  return hechos;
}

/** Monitor._ficha_info: guarda gt_info de un mint (la respuesta entera de GT tokens/{c}/info, recibida en t) y rehace
 *  su ent. Nunca lanza. */
export function aplicarGtInfo(vivo, historial, mint, datos, t, { ahora = t, precioSi = PRECIO_SI } = {}) {
  try {
    poner(vivo.gt_info, mint, resumirGtInfo(datos, t));
    recalcular(vivo, historial, [mint], ahora, precioSi);
    return true;
  } catch {
    return false;
  }
}

/** Monitor._ficha_velas: guarda las velas de 1 min de un mint (la respuesta de GT ohlcv/minute, recibida en t) con su
 *  sigma_h (sigmaDeVelas, ≥ 20 rendimientos) y rehace su ent. Sin puntos, no guarda nada. Nunca lanza. */
export function aplicarVelas(vivo, historial, mint, datos, t, { ahora = t, precioSi = PRECIO_SI } = {}) {
  try {
    const puntos = puntosVelas(datos, 60);
    if (puntos.length === 0) return false;
    poner(vivo.velas, mint, { t, puntos, sigma_h: sigmaDeVelas(puntos, t) });
    recalcular(vivo, historial, [mint], ahora, precioSi);
    return true;
  } catch {
    return false;
  }
}
