// La ficha de una moneda en la nube (§2.6–§2.8 de spec-radar-pro.md): /api/moneda?c= (v2), /api/pool y /api/velas.
// La ficha de la primera web pública (/api/moneda?contrato=&pool=) sigue en fuentes.js → detalleMoneda.
//
// Cada función devuelve {status, datos, cdn} (o {status, error} para un 4xx): la ruta solo valida y responde.
// Los errores de cada bloque van dentro del bloque ({causa, reintento_s}) y la respuesta se cachea poco (§2.1).
//
// Los campos de seguridad de GeckoTerminal (mint_authority, freeze_authority, is_honeypot, gt_score, gt_verified) no
// están verificados contra la documentación de GT: solo se aceptan «yes»/«no» (lo demás, null), nunca pasan por
// delante de Jupiter en el ent (construirEnt solo los usa si Jupiter no los da) y en la ficha van como apoyo.
import { aplicarDex, aplicarGtInfo, aplicarSearch, construirEnt, entPublicable, limpiar, resumirGtInfo } from '../web/nucleo/ent.js';
import { crearVivo, SOL_MINT } from '../web/nucleo/precio.js';
import { construirRedes } from '../web/nucleo/redes.js';
import { cifras, finito, leer, numero, poner, redondeo } from '../web/nucleo/validar.js';
import { deDex, deGtPool, deJupiter, deTrades, mezclar, porcentajeCompras } from '../web/nucleo/ventanas.js';
import * as dex from './dex.js';
import { shieldDe, guardarShield } from './estado.js';
import { paresPrincipales } from './fuentes.js';
import * as gt from './gt.js';
import * as jupiter from './jupiter.js';
import { leerMemo, ponerMemo } from './memo.js';
import { bloqueError } from './red.js';
import { CDN, cdnCorto } from './respuesta.js';
import { urlLogo } from './logos.js';
import { ahora } from './reloj.js';
import { horaJupiter } from './universo.js';

const PAGINAS_GT = [...gt.PAGINAS_TENDENCIAS, ...gt.PAGINAS_TOPS].map(([clave]) => clave);
const ahoraPublicado = () => Math.ceil(ahora() * 10) / 10;
const quedaMs = (presupuesto) => Math.max(0, (presupuesto.hasta - ahora()) * 1000);
// GeckoTerminal deja 4 s entre llamadas: la ficha espera su turno dentro de su presupuesto (menos 1 s para responder).
const esperaGt = (presupuesto) => Math.max(0, Math.min(5000, quedaMs(presupuesto) - 1000));

/** Las capacidades de P0 que usa la nube (pruebas/p0.json; sin él, lo que dio T0). */
let capacidades = null;
export async function capacidadesP0() {
  if (capacidades) return capacidades;
  capacidades = { gt_velas_15m: true, gt_m15_en_listas: true };
  try {
    const { readFile } = await import('node:fs/promises');
    const p0 = JSON.parse(await readFile(new URL('../pruebas/p0.json', import.meta.url), 'utf8'));
    for (const k of Object.keys(capacidades)) if (p0[k] === false) capacidades[k] = false;
  } catch {
    // sin p0.json: los valores de T0
  }
  return capacidades;
}

/** Los atributos del pool de una moneda en las listas de GT que ya están en el memo (sin pedir nada). */
export function gtPoolEnMemo(c) {
  const paginas = PAGINAS_GT.map((clave) => leerMemo(clave)).filter(Boolean).map((x) => x.valor);
  return gt.atributosPorContrato(paginas).get(c) || null;
}

// ------------------------------------------------------------------ /api/moneda?c= (§2.6)
/** La ficha v2 de c, con un presupuesto de 6 s. */
export async function fichaMoneda(c, { presupuesto_s = 6 } = {}) {
  const presupuesto = { hasta: ahora() + presupuesto_s };
  // 1. Moneda: search del mint (con SOL, para la liquidez en USD; P3) y DexScreener.
  const [rs, rd] = await Promise.allSettled([
    jupiter.search([SOL_MINT, c], { prioridad: jupiter.PRIORIDAD_JUP.ficha, memo_s: 30, viejo_s: 120, espera_error_s: 30, presupuesto,
      espera_max_ms: 3000 }),
    dex.tokens([c], { prioridad: dex.PRIORIDAD_DEX.ficha, presupuesto, espera_max_ms: 3000 }),
  ]);
  const busqueda = rs.status === 'fulfilled' ? rs.value : null;
  const deDexScreener = rd.status === 'fulfilled' ? rd.value : null;
  const token = busqueda ? busqueda.tokens.find((x) => x && x.id === c) || null : null;
  const par = deDexScreener ? paresPrincipales(deDexScreener.pares, [c]).get(c) || null : null;
  if (!token && !par) {
    if (busqueda && deDexScreener) return { status: 404, error: 'no encontrada' };
    const e = rs.status === 'rejected' ? rs.reason : rd.reason;
    return { status: 503, reintento_s: e && e.limite ? e.reintento_s : 20 };
  }

  // 2. Seguridad: GT info (memo 600 s) y Shield (el del memo, que también llena /api/estado; si no, 1 llamada P2).
  const pendiente = [];
  let errorSeg = null;
  const [ri, rsh] = await Promise.allSettled([
    gt.info(c, { presupuesto, espera_max_ms: esperaGt(presupuesto) }),
    (async () => {
      const guardado = shieldDe(c);
      if (guardado) return guardado;
      const r = await jupiter.shield([c], { presupuesto });
      guardarShield(r.warnings, [c], r.t);
      return shieldDe(c);
    })(),
  ]);
  for (const r of [ri, rsh]) {
    if (r.status === 'fulfilled') continue;
    if (r.reason && r.reason.pendiente) {
      if (!pendiente.includes('seguridad')) pendiente.push('seguridad');
    } else if (!errorSeg) {
      errorSeg = bloqueError(r.reason, 60);
    }
  }
  const info = ri.status === 'fulfilled' ? ri.value : null;
  const sh = rsh.status === 'fulfilled' ? rsh.value : null;

  // 3. ent, redes y w.
  const vivo = crearVivo();
  if (busqueda) aplicarSearch(vivo, null, busqueda.tokens, busqueda.t1);
  const sol = leer(vivo.jup, SOL_MINT);
  if (sol && Number.isFinite(sol.precio) && sol.precio > 0) vivo.sol = [sol.precio, sol.t_precio, sol.cambio_24h];
  if (deDexScreener) aplicarDex(vivo, null, deDexScreener.pares, [c], deDexScreener.t_resp, { age: deDexScreener.age });
  if (sh) poner(vivo.shield, c, sh);
  if (info) aplicarGtInfo(vivo, null, c, info.json, info.t);
  const tEnt = ahora();
  const ent = entPublicable(construirEnt(vivo, null, c, tEnt));
  ponerMemo(`ent:${c}`, ent, 300);

  const base = par?.baseToken || {};
  const simbolo = limpiar(token?.symbol ?? base.symbol, 20) || '?';
  const nombre = limpiar(token?.name ?? base.name, 40);
  const icono = [token?.icon, par?.info?.imageUrl, info?.json?.data?.attributes?.image_url]
    .find((x) => typeof x === 'string' && x.startsWith('https://')) || '';
  const j = leer(vivo.jup, c), d = leer(vivo.dex, c);
  const gtPool = gtPoolEnMemo(c);
  let redes = null, w = {};
  try {
    redes = construirRedes({ mint: c, simbolo, dex: par, jup: token, gt: info ? info.json : null });
  } catch {
    redes = null;
  }
  try {
    w = mezclar(deJupiter(token, horaJupiter(j)), deDex(par, d ? d.t_dato : null),
      deGtPool(gtPool ? gtPool.atributos : null, gtPool ? gtPool.t : null));
  } catch {
    w = {};
  }

  // 4. Seguridad y operaciones (como _respuesta_ficha de monitor_v2.py).
  const g = info ? resumirGtInfo(info.json, info.t) : {};
  const a = info?.json?.data?.attributes || {};
  const horas = [finito(sh?.t), finito(info?.t)].filter((x) => x !== null);
  const seguridad = {
    t: horas.length ? redondeo(Math.min(...horas), 1) : null,
    holders: g.holders ?? ent.holders ?? null,
    top10: redondeo(g.top10 ?? ent.top10 ?? null, 2),
    honeypot: g.honeypot ?? null,
    gt_score: redondeo(numero(a.gt_score), 2),
    gt_verificado: info ? a.gt_verified === true : null,
    web: g.web || [],
    twitter: g.twitter || '',
    shield: sh ? sh.info : null,
    error: errorSeg,
  };
  let ops = { t: null, ops5: null, compras5: null, ventas5: null, fuente: null };
  const tDex = finito(d?.t_dato), c5 = numero(d?.compras_m5), v5 = numero(d?.ventas_m5);
  const tJup = j ? [finito(j.actualizado_en), finito(j.t_stats)].filter((x) => x !== null) : [];
  const tj = tJup.length ? Math.min(...tJup) : null;
  if (tDex !== null && c5 !== null && v5 !== null && (tj === null || numero(j?.ops5) === null || tDex >= tj)) {
    ops = { t: redondeo(tDex, 1), ops5: Math.trunc(c5 + v5), compras5: Math.trunc(c5), ventas5: Math.trunc(v5), fuente: 'dex' };
  } else if (tj !== null && numero(j?.ops5) !== null) {
    ops = { t: redondeo(tj, 1), ops5: Math.trunc(j.ops5), compras5: null, ventas5: null, fuente: 'jup' };
  }

  // Pool desconocido → null: Jupiter da firstPool.id = c cuando no conoce el par, y con p = c GT responde 404.
  const primerPool = token?.firstPool?.id;
  const pool = par?.pairAddress || (typeof primerPool === 'string' && primerPool && primerPool !== c ? primerPool : null);
  const datos = {
    v: 2, pro: 1, ahora: ahoraPublicado(), contrato: c, pendiente,
    moneda: { simbolo, nombre, icono: urlLogo(icono, simbolo, c), pool,
      dex: par?.dexId || null, ent, spark: null, redes, w },
    seguridad, ops, velas: null, cot: null,
  };
  const cdn = pendiente.length ? CDN.moneda_pendiente : errorSeg ? cdnCorto(errorSeg.reintento_s) : CDN.moneda;
  return { status: 200, datos, cdn };
}

// ------------------------------------------------------------------ /api/pool (§2.7)
// Un bloque visto desde el otro token del pool (cuando c es el quote): compras ↔ ventas, netos con el signo cambiado
// y sin p (el cambio de precio de GT es el del token base).
function invertirBloque(b) {
  if (!b) return b;
  const x = { ...b, p: null, nc: b.nv, nv: b.nc, vc: b.vv, vv: b.vc, net: Number.isFinite(b.net) ? -b.net : b.net };
  [x.pc, x.pc_base] = porcentajeCompras(x.vc, x.vv, x.nc, x.nv);
  x.aprox = (b.aprox || []).filter((k) => k !== 'p');
  return x;
}

const TRADES_VACIO = Object.freeze({ t: null, n: 0, cubre_s: null, truncado: false, m1: null });

/** Lapsos del pool p de c y, con trades = 1, el último minuto de operaciones. Presupuesto de 5 s. */
export async function fichaPool(c, p, conTrades, { presupuesto_s = 5 } = {}) {
  const presupuesto = { hasta: ahora() + presupuesto_s };
  let rp;
  try {
    rp = await gt.pool(p, { presupuesto, espera_max_ms: esperaGt(presupuesto) });
  } catch (e) {
    if (e && e.status === 404) return { status: 404, error: 'no encontrada' };
    const error = bloqueError(e, 60);
    return { status: 200, datos: { v: 1, ahora: ahoraPublicado(), c, p, t: null, dex: null, reserva_usd: null,
      liquidez_bloqueada_pct: null, w: {}, trades: conTrades ? { ...TRADES_VACIO, error } : null, error }, cdn: cdnCorto(error.reintento_s) };
  }
  const data = rp.json?.data || {};
  const rel = data.relationships || {};
  const base = String(rel.base_token?.data?.id || ''), quote = String(rel.quote_token?.data?.id || '');
  const esBase = base === `solana_${c}`;
  if (!esBase && quote !== `solana_${c}`) return { status: 400, error: 'el pool no es de esa moneda' };
  const attrs = data.attributes || {};
  let w = deGtPool(attrs, rp.t);
  if (!esBase) w = Object.fromEntries(Object.entries(w).map(([l, b]) => [l, invertirBloque(b)]));
  w = mezclar(w);                                       // la misma forma que en la lista (motivo si falta p)

  let trades = null, errorTrades = null;
  if (conTrades) {
    try {
      const rt = await gt.operaciones(p, { presupuesto, espera_max_ms: esperaGt(presupuesto) });
      trades = deTrades(rt.json, rt.t);
      if (!esBase && trades.m1) trades = { ...trades, m1: invertirBloque(trades.m1) };
      trades = { ...trades, error: null };
    } catch (e) {
      errorTrades = bloqueError(e, 60);
      trades = { ...TRADES_VACIO, error: errorTrades };
    }
  }
  const datos = {
    v: 1, ahora: ahoraPublicado(), c, p, t: redondeo(rp.t, 1), dex: rel.dex?.data?.id ? String(rel.dex.data.id) : null,
    reserva_usd: redondeo(numero(attrs.reserve_in_usd), 2), liquidez_bloqueada_pct: redondeo(numero(attrs.locked_liquidity_percentage), 2),
    w, trades, error: null,
  };
  return { status: 200, datos, cdn: errorTrades ? cdnCorto(errorTrades.reintento_s) : CDN.pool };
}

// ------------------------------------------------------------------ /api/velas (§2.8)
const PASOS = { '1m': 60, '15m': 900, '1h': 3600 };
const LIMITES = { '1m': 60, '15m': 673, '1h': 169 };

/** La lista ohlcv de GT → puntos [ts, apertura, máximo, mínimo, cierre, volumen_usd] de la más vieja a la más nueva,
 *  con los huecos rellenados (el cierre anterior y volumen 0) hasta el paso actual, y los `limite` últimos. */
export function velasRellenas(json, paso, limite, t) {
  const lista = json?.data?.attributes?.ohlcv_list;
  const porTs = new Map();
  for (const v of Array.isArray(lista) ? lista : []) {
    if (!Array.isArray(v) || v.length < 5) continue;
    const ts = numero(v[0]), cierre = numero(v[4]);
    if (ts === null || cierre === null || cierre <= 0) continue;
    const k = Math.floor(ts / paso) * paso;
    const o = numero(v[1]), h = numero(v[2]), l = numero(v[3]), vol = numero(v[5]);
    porTs.set(k, [k, o !== null && o > 0 ? o : cierre, h !== null && h > 0 ? h : cierre, l !== null && l > 0 ? l : cierre, cierre,
      vol !== null && vol >= 0 ? vol : 0]);
  }
  const claves = [...porTs.keys()].sort((a, b) => a - b);
  if (!claves.length) return { puntos: [], rellenadas: 0 };
  const fin = Math.max(claves[claves.length - 1], Math.floor(t / paso) * paso);
  const desde = Math.max(claves[0], fin - (limite - 1) * paso);
  let previo = null;
  for (const k of claves) {
    if (k > desde) break;
    previo = porTs.get(k)[4];
  }
  const puntos = [];
  let rellenadas = 0;
  for (let k = desde; k <= fin; k += paso) {
    const real = porTs.get(k);
    if (real) {
      previo = real[4];
      puntos.push(real);
    } else {
      puntos.push([k, previo, previo, previo, previo, 0]);
      rellenadas++;
    }
  }
  return {
    puntos: puntos.map(([k, o, h, l, cierre, vol]) => [k, cifras(o), cifras(h), cifras(l), cifras(cierre), redondeo(vol, 2)]),
    rellenadas,
  };
}

/** Velas de 1 min (60) o de 15 min (673) del pool p para c. Presupuesto de 5 s. */
export async function fichaVelas(c, p, r, { presupuesto_s = 5 } = {}) {
  const presupuesto = { hasta: ahora() + presupuesto_s };
  const cap = await capacidadesP0();
  const res = r === '1m' ? '1m' : cap.gt_velas_15m ? '15m' : '1h';
  const cdn = r === '1m' ? CDN.velas_1m : CDN.velas_15m;
  let rv;
  try {
    rv = await gt.velas(p, c, res, { presupuesto, espera_max_ms: esperaGt(presupuesto) });
  } catch (e) {
    if (e && e.status === 404) return { status: 404, error: 'no encontrada' };
    const error = bloqueError(e, 60);
    return { status: 200, datos: { v: 1, ahora: ahoraPublicado(), c, p, res, fuente: 'gt', t: null, rellenadas: 0, aprox: res === '1h',
      puntos: [], error }, cdn: cdnCorto(error.reintento_s) };
  }
  const { puntos, rellenadas } = velasRellenas(rv.json, PASOS[res], LIMITES[res], ahora());
  return {
    status: 200,
    datos: { v: 1, ahora: ahoraPublicado(), c, p, res, fuente: 'gt', t: redondeo(rv.t, 1), rellenadas, aprox: res === '1h', puntos,
      error: null },
    cdn,
  };
}
