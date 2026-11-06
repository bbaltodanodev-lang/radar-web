// La foto del universo (/api/estado, §2.3 y §2.3.1 de spec-radar-pro.md): la forma de la v2 (esquema.json), los
// campos de la primera web pública (para /v1/) y los de Radar Pro (pro, publico, origen, pc, redes y w).
//
// construirEstado(), con un presupuesto de 8 s:
// 1. Datos de partida en paralelo y desde el memo: las 4 listas de Jupiter (120 s), las tendencias y los tops de
//    GeckoTerminal (120 y 300 s, una página por memo), el Radar GTA (300 s), el mercado (30 s) y CoinGecko (300 s).
// 2. El universo: candidatos() sin xStocks (tags de Jupiter con «stock»), los 80 primeros.
// 3. En paralelo: search de SOL + las 80 (memo de 5 s, P1), DexScreener en lotes de 30 (memo de 30 s) y Shield de las
//    20 con el Shield más viejo o sin él (como mucho 1 llamada por minuto; 1 cada 15 s mientras falte alguna).
// 4. Por moneda: ent (construirEnt sin buffer, con t1 = t_resp − Age), redes, w (Jupiter, pool de GT de las listas y
//    DexScreener de respaldo) y los campos v1. Cada moneda va aislada (universo.js → armarCandidato).
// 5. Anota la lista canónica de /api/precios de este estado (recordarCanonica): solo ella lleva la prioridad P0.
// Si search falla, vale su copia de ≤ 120 s; si no hay, los ent salen de las listas o de DexScreener (D21). Sin
// universo, lanza ErrorSinUniverso (la ruta responde 503).
import { readFileSync } from 'node:fs';
import { CONFIG_POR_DEFECTO } from '../web/modelo.js';
import { aplicarDex, aplicarSearch, mapearShield } from '../web/nucleo/ent.js';
import { crearVivo, SOL_MINT } from '../web/nucleo/precio.js';
import { marcarRepetidos } from '../web/nucleo/redes.js';
import { cifras, esMint, leer, poner, redondeo } from '../web/nucleo/validar.js';
import * as dex from './dex.js';
import { esXstock, estadoFuentes, leerCoingecko, leerJupiter, leerMercado, leerRadarGta, leerTendencias, leerTopsPump,
  paresPrincipales } from './fuentes.js';
import * as gt from './gt.js';
import * as jupiter from './jupiter.js';
import { limitador } from './limites.js';
import { leerMemo, ponerMemo } from './memo.js';
import { leerPc } from './pc.js';
import { resumenFuente } from './registro.js';
import { ahora } from './reloj.js';
import { armarCandidato, candidatos, FECHAS, fechasProximas, MAXIMO } from './universo.js';

export { FECHAS };

export const SHIELD = Object.freeze({ vida_s: 1800, lote: 20, cada_s: 60, llenar_s: 15 });

export class ErrorSinUniverso extends Error {
  constructor() {
    super('sin universo');
    this.name = 'ErrorSinUniverso';
  }
}

// decision (§2.3): lib/decision.json si existe (lo escribe scripts/sincronizar.mjs --decision); si no, la de modelo.js.
let decisionCache = null;
export function leerDecision() {
  if (decisionCache) return structuredClone(decisionCache);
  try {
    const d = JSON.parse(readFileSync(new URL('./decision.json', import.meta.url), 'utf8'));
    decisionCache = d && typeof d === 'object' && !Array.isArray(d) ? d : CONFIG_POR_DEFECTO;
  } catch {
    decisionCache = CONFIG_POR_DEFECTO;
  }
  return structuredClone(decisionCache);
}

// ------------------------------------------------------------------ Shield por antigüedad (§2.3.1, P37)
let shieldUltima = -Infinity;

/** El Shield guardado de una moneda ({t, graves, info}) si tiene menos de 1800 s; si no, null. */
export function shieldDe(mint) {
  const m = leerMemo(`shield:${mint}`, SHIELD.vida_s);
  return m ? m.valor : null;
}

/** Guarda los avisos de Shield de un lote (las monedas sin avisos también: se comprobaron). */
export function guardarShield(warnings, lote, t) {
  for (const mint of lote) {
    const [graves, info] = mapearShield(warnings && Array.isArray(warnings[mint]) ? warnings[mint] : []);
    ponerMemo(`shield:${mint}`, { t, graves, info }, SHIELD.vida_s, t);
  }
}

/** Las 20 monedas con el Shield más viejo o sin él (empates por contrato) y la cadencia que toca: 15 s mientras
 *  falte alguna en el memo, 60 s si no. */
export function elegirShield(mints) {
  const conHora = [...new Set(mints)].map((m) => {
    const s = shieldDe(m);
    return [m, s && Number.isFinite(s.t) ? s.t : -Infinity];
  });
  const faltan = conHora.filter(([, t]) => t === -Infinity).length;
  conHora.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { lote: conHora.slice(0, SHIELD.lote).map(([m]) => m), cada_s: faltan > 0 ? SHIELD.llenar_s : SHIELD.cada_s, faltan };
}

/** Pide Shield de un lote si ya toca (como mucho 1 por minuto y por instancia; 1 cada 15 s al llenar). */
export async function renovarShield(mints, t, { presupuesto = null } = {}) {
  if (!mints.length) return false;
  const { lote, cada_s } = elegirShield(mints);
  if (t - shieldUltima < cada_s) return false;
  shieldUltima = t;
  const r = await jupiter.shield(lote, { presupuesto });
  guardarShield(r.warnings, lote, r.t);
  return true;
}

// ------------------------------------------------------------------ listas canónicas de /api/precios (§2.5, S1/N5)
// La canónica es SOL + los 49 primeros candidatos de /api/estado, ordenados: la que pide cada cliente en respaldo
// con el último estado que recibió (idsCanonicos() de web/fuente.js). Solo ella lleva la prioridad P0 de Jupiter: la
// prioridad no la elige quien pide. Se guardan las de los estados que construyó esta instancia en los últimos
// CANONICA.vida_s, porque el cliente puede tener un estado del CDN de hasta 20 s más su cadencia (15–60 s).
export const CANONICA = Object.freeze({ vida_s: 300, maximo: 40 });
let canonicas = [];   // [{t, clave, ids, contratos}], de la más vieja a la más nueva

/** SOL + los 49 primeros contratos, sin repetir y ordenados (como idsCanonicos() del navegador). */
export const canonicaDe = (contratos) => [...new Set([SOL_MINT, ...contratos.slice(0, 49)])].sort();

/** Anota la canónica de un estado recién construido (contratos de candidatos, en su orden). */
export function recordarCanonica(contratos, t = ahora()) {
  const ids = canonicaDe(contratos);
  const clave = ids.join(',');
  canonicas = canonicas.filter((x) => t - x.t <= CANONICA.vida_s && x.clave !== clave);
  canonicas.push({ t, clave, ids, contratos: new Set(contratos) });
  if (canonicas.length > CANONICA.maximo) canonicas = canonicas.slice(-CANONICA.maximo);
}

/** Qué es una lista de /api/precios para esta instancia:
 *  - «sin_estado»: no construyó ningún estado en los últimos vida_s (no puede saber cuál es la canónica);
 *  - «canonica»: la de su último estado;
 *  - «conocida»: todos sus ids salen en algún estado reciente (o son SOL): la canónica de un estado algo anterior
 *    o de otra instancia;
 *  - «desconocida»: lleva algún id que no sale en ningún estado reciente.
 *  canonica: los ids de la canónica del último estado (null si no hay). */
export function tipoListaPrecios(ids, t = ahora()) {
  const vivas = canonicas.filter((x) => t - x.t <= CANONICA.vida_s);
  if (!vivas.length) return { tipo: 'sin_estado', canonica: null };
  const ultima = vivas[vivas.length - 1];
  if (ids.join(',') === ultima.clave) return { tipo: 'canonica', canonica: ultima.ids };
  const conocida = ids.every((id) => id === SOL_MINT || vivas.some((x) => x.contratos.has(id)));
  return { tipo: conocida ? 'conocida' : 'desconocida', canonica: ultima.ids };
}

/** Vuelve a empezar la cadencia de Shield y olvida las canónicas (solo las pruebas). */
export function reiniciarEstado() {
  shieldUltima = -Infinity;
  decisionCache = null;
  canonicas = [];
}

// ------------------------------------------------------------------ construcción
const valor = (r, defecto) => (r && r.status === 'fulfilled' ? r.value : defecto);

function fuentesVivo(t) {
  const edad = (x) => (Number.isFinite(x) ? Math.round(Math.max(0, t - x) * 10) / 10 : null);
  const j = resumenFuente('jup', t), d = resumenFuente('dex', t), g = resumenFuente('gt', t);
  const lj = limitador('jup').resumen(t), ld = limitador('dex').resumen(t), lg = limitador('gt').resumen(t);
  return {
    ahora: t,
    jup: { edad_s: edad(j.ultimo_ok), cada_s: 10, llamadas_10s: lj.llamadas_10s, restantes: lj.restantes, pausa_s: lj.pausa_s,
      fallos: j.fallos },
    dex: { edad_s: edad(d.ultimo_ok), cada_s: 30, pausa_s: ld.pausa_s, fallos: d.fallos },
    gt: { edad_s: edad(g.ultimo_ok), llamadas_min: lg.llamadas_min, pausa_s: lg.pausa_s, fallos: g.fallos },
    x: { edad_s: null },
  };
}

/** /api/estado como objeto (sin serializar). Lanza ErrorSinUniverso si no hay ninguna moneda. */
export async function construirEstado({ presupuesto_s = 8 } = {}) {
  const generado = Math.round(ahora() * 1000) / 1000;
  const presupuesto = { hasta: generado + presupuesto_s };
  const opciones = { presupuesto };

  // 1. Datos de partida (el memo agrupa las llamadas repetidas: leerJupiter y jupiter.listas comparten las listas).
  const r1 = await Promise.allSettled([leerMercado(opciones), leerTendencias(opciones), leerTopsPump(opciones),
    leerJupiter(opciones), leerRadarGta(opciones), leerCoingecko(opciones), jupiter.listas(opciones), gt.tendencias(opciones),
    gt.tops(opciones), leerPc()]);
  const [mercado, tendencias, tops, jupMap, radar, coingecko, listas, gtTend, gtTops, pc] = [valor(r1[0], []),
    valor(r1[1], []), valor(r1[2], []), valor(r1[3], new Map()), valor(r1[4], []), valor(r1[5], []), valor(r1[6], []),
    valor(r1[7], []), valor(r1[8], []), valor(r1[9], null)];

  // 2. Universo, sin xStocks.
  const tokensLista = new Map(), stocks = new Set();
  for (const l of listas) {
    if (!l) continue;
    for (const tk of l.tokens) {
      if (!tk || typeof tk.id !== 'string') continue;
      if (esXstock(tk)) stocks.add(tk.id);
      else if (!tokensLista.has(tk.id)) tokensLista.set(tk.id, { token: tk, t: l.t });
    }
  }
  let universo = candidatos({ tendencias, tops, jup: jupMap, radar, coingecko, excluir: stocks })
    .filter((c) => esMint(c.contrato) && (c.red || 'solana') === 'solana').slice(0, MAXIMO);
  if (!universo.length) throw new ErrorSinUniverso();
  let mints = universo.map((c) => c.contrato);

  // 3. search, DexScreener y Shield.
  const r3 = await Promise.allSettled([
    jupiter.search([SOL_MINT, ...mints], { prioridad: jupiter.PRIORIDAD_JUP.universo, memo_s: 5, viejo_s: 120, presupuesto }),
    Promise.allSettled(dex.lotes(mints).map((lote) => dex.tokens(lote, { prioridad: dex.PRIORIDAD_DEX.universo, presupuesto })
      .then((v) => ({ lote, ...v })))),
    renovarShield(mints, generado, opciones),
  ]);
  const busqueda = valor(r3[0], null);
  const lotesDex = valor(r3[1], []).map((x) => valor(x, null)).filter(Boolean);

  // Un xStock que solo se reconoce por search sale ahora.
  if (busqueda) {
    const fuera = new Set(busqueda.tokens.filter((tk) => tk && esXstock(tk)).map((tk) => tk.id));
    if (fuera.size) {
      universo = universo.filter((c) => !fuera.has(c.contrato));
      mints = universo.map((c) => c.contrato);
    }
  }

  // 4. vivo de la nube (sin buffer ni slots) y cada moneda.
  const vivo = crearVivo();
  const tokens = new Map();
  if (busqueda) {
    aplicarSearch(vivo, null, busqueda.tokens, busqueda.t1);
    for (const tk of busqueda.tokens) if (tk && typeof tk.id === 'string') tokens.set(tk.id, tk);
  } else {
    // Sin search ni copia: lo de las listas, cada una con su hora.
    const porHora = new Map();
    for (const m of mints) {
      const x = tokensLista.get(m);
      if (!x) continue;
      if (!porHora.has(x.t)) porHora.set(x.t, []);
      porHora.get(x.t).push(x.token);
      tokens.set(m, x.token);
    }
    for (const [t, lista] of porHora) aplicarSearch(vivo, null, lista, t);
  }
  const sol = leer(vivo.jup, SOL_MINT);
  if (sol && Number.isFinite(sol.precio) && sol.precio > 0) vivo.sol = [sol.precio, sol.t_precio, sol.cambio_24h];
  const pares = new Map();
  for (const l of lotesDex) {
    aplicarDex(vivo, null, l.pares, l.lote, l.t_resp, { age: l.age });
    for (const [c, par] of paresPrincipales(l.pares, l.lote)) pares.set(c, par);
  }
  for (const m of mints) {
    const s = shieldDe(m);
    if (s) poner(vivo.shield, m, s);
  }
  const gtPools = gt.atributosPorContrato([...gtTend, ...gtTops]);

  const tEnt = ahora();
  const lista = universo.map((base) => {
    const m = base.contrato;
    if (pares.has(m)) {
      base.pool = String(pares.get(m).pairAddress || base.pool || '');
      if (!base.dex) base.dex = String(pares.get(m).dexId || '') || null;
    }
    const c = armarCandidato(base, { vivo, ahoraEnt: tEnt, token: tokens.get(m) || tokensLista.get(m)?.token || null,
      par: pares.get(m) || null, gtPool: gtPools.get(m) || null });
    if (c.ent) ponerMemo(`ent:${m}`, c.ent, 300);
    return c;
  });
  marcarRepetidos(lista.map((c) => c.redes).filter(Boolean));

  const t = ahora();
  const publicado = Math.ceil(Math.max(tEnt, t) * 10) / 10;
  const solUsd = vivo.sol ? { p: cifras(vivo.sol[0]), t: redondeo(vivo.sol[1], 1), c24: redondeo(vivo.sol[2], 2) } : null;
  if (solUsd) ponerMemo('sol:usd', solUsd, 120);
  recordarCanonica(lista.map((c) => c.contrato), t);
  return {
    v: 2,
    pro: 1,
    publico: true,
    origen: pc ? 'pc' : 'nube',
    pc: { en_linea: Boolean(pc) },
    generado,
    publicado,
    sol_usd: solUsd,
    decision: leerDecision(),
    mercado,
    fechas: fechasProximas(),
    candidatos: lista,
    seguidas: [],
    seguidas_meta: [],
    radar_gta: radar.slice(0, 8).map((d) => ({
      simbolo: d.simbolo, nombre: d.nombre_token || '', contrato: d.contrato, red: d.red,
      liquidez: redondeo(d.liquidez, 2), volumen_24h: redondeo(d.volumen_24h, 2), cambio_24h: redondeo(d.cambio_24h, 2), pasa: true,
    })),
    coingecko,
    x: { actualizado: null, fuente: null, monedas: [], noticias: [], tendencias: [], ttwo: null },
    posiciones: [],
    alertas: [],
    fuentes: estadoFuentes(),
    fuentes_vivo: fuentesVivo(t),
    sse_activas: 0,
  };
}
