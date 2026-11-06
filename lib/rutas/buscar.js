// GET /api/buscar?q= (§2.10): búsqueda por ticker o nombre en Jupiter (P6, memo de 60 s), como mucho 20 resultados y
// sin xStocks. CDN: max-age=60, stale-while-revalidate=300.
//
// Si Jupiter no tiene hueco o no responde, la búsqueda va a DexScreener (latest/dex/search, memo de 300 s, con la
// prioridad más baja de su limitador): sin JUP_API_KEY, en respaldo, los 4 huecos de Jupiter cada 10 s se los llevan
// los precios, search del universo y la ficha, y la búsqueda no funcionaba nunca (N2 de la revisión). De DexScreener
// sale un resultado por token de Solana (su par con más liquidez), sin launchpad ni «verificado». Si las dos fallan:
// 503 (no se cachea).
import { esXstock, NO_MEMECOINS } from '../fuentes.js';
import * as dex from '../dex.js';
import * as jupiter from '../jupiter.js';
import { urlLogo } from '../logos.js';
import { CDN, entrada, json, sinDatos } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { limpiar } from '../../web/nucleo/ent.js';
import { esMint, ESQUEMAS, numero, redondeo } from '../../web/nucleo/validar.js';

const MAXIMO = 20;

function deJupiter(tokens) {
  return tokens.filter((t) => t && typeof t.id === 'string' && !esXstock(t)).slice(0, MAXIMO).map((t) => {
    const simbolo = limpiar(t.symbol, 20) || '?';
    return {
      simbolo,
      nombre: limpiar(t.name, 40),
      contrato: t.id,
      icono: urlLogo(t.icon, simbolo, t.id),
      mcap: redondeo(numero(t.mcap) ?? numero(t.fdv), 0),
      liquidez: redondeo(numero(t.liquidity), 0),
      launchpad: typeof t.launchpad === 'string' ? t.launchpad : null,
      verificado: t.isVerified === true,
    };
  });
}

const liquidezPar = (par) => numero(par?.liquidity?.usd) ?? 0;

/** Los pares de latest/dex/search → un resultado por token base de Solana (el par con más liquidez), por liquidez. */
export function deDexScreener(respuesta) {
  const elegidos = new Map();
  for (const par of Array.isArray(respuesta?.pairs) ? respuesta.pairs : []) {
    if (!par || par.chainId !== 'solana') continue;
    const base = par.baseToken || {};
    const id = String(base.address || '');
    if (!esMint(id) || NO_MEMECOINS.has(id) || esXstock({ name: base.name })) continue;
    if (!elegidos.has(id) || liquidezPar(par) > liquidezPar(elegidos.get(id))) elegidos.set(id, par);
  }
  return [...elegidos.values()].sort((a, b) => liquidezPar(b) - liquidezPar(a)).slice(0, MAXIMO).map((par) => {
    const base = par.baseToken || {};
    const simbolo = limpiar(base.symbol, 20) || '?';
    return {
      simbolo,
      nombre: limpiar(base.name, 40),
      contrato: String(base.address),
      icono: urlLogo(par.info?.imageUrl, simbolo, String(base.address)),
      mcap: redondeo(numero(par.marketCap) ?? numero(par.fdv), 0),
      liquidez: redondeo(numero(par.liquidity?.usd), 0),
      launchpad: null,
      verificado: false,
    };
  });
}

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.buscar);
  if (e.respuesta) return e.respuesta;
  const q = e.valores.q;
  const presupuesto = { hasta: ahora() + 5 };
  let resultados;
  try {
    resultados = deJupiter(await jupiter.buscarTexto(q, { presupuesto }));
  } catch (errJup) {
    try {
      resultados = deDexScreener(await dex.buscar(q, { presupuesto }));
    } catch (errDex) {
      const limite = [errJup, errDex].filter((x) => x && x.limite).map((x) => x.reintento_s);
      return sinDatos(request, limite.length ? Math.min(...limite) : 20);
    }
  }
  return json({ v: 1, q, resultados }, { request, cdn: CDN.buscar });
}
