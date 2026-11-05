// GET /api/grandes (§2.12 y §4.7): metadatos de las grandes (lib/grandes.json) y sus precios de respaldo de Binance
// (ticker/24hr de las 14, memo de 10 s; api.binance.com y luego data-api.binance.vision). CDN: max-age=10,
// stale-while-revalidate=20; si Binance falla, precios en null, «error» con la causa y max-age=min(reintento_s, 10).
//
// - icono: urlLogo(grandes.json → icono, id) (D17).
// - x: {url, usuario, verificada}. verificada false es la que lista CoinGecko, sin revisar («según CoinGecko · sin
//   verificar»); true, la que revisó el dueño (F0-7). En BTC siempre null: Bitcoin no tiene cuenta oficial.
//   Sin el descarte de cuentas genéricas (@solana es la cuenta de SOL).
// - buscar_x: la búsqueda $<id> en X, siempre.
import { readFileSync } from 'node:fs';
import { buscarCashtag, normalizarX, normalizarWeb } from '../../web/nucleo/redes.js';
import { cifras, ESQUEMAS, numero, redondeo } from '../../web/nucleo/validar.js';
import * as binance from '../binance.js';
import { urlLogo } from '../logos.js';
import { bloqueError } from '../red.js';
import { CDN, cdnCorto, entrada, json } from '../respuesta.js';
import { ahora } from '../reloj.js';

let grandes = null;
/** Las grandes de lib/grandes.json (lista vacía si no existe o no se puede leer). */
export function leerGrandes() {
  if (grandes) return grandes;
  try {
    const datos = JSON.parse(readFileSync(new URL('../grandes.json', import.meta.url), 'utf8'));
    grandes = Array.isArray(datos?.monedas) ? datos.monedas : Array.isArray(datos) ? datos : [];
  } catch {
    grandes = [];
  }
  return grandes;
}

/** La X de una grande para la respuesta, o null. */
export function xDeGrande(g) {
  if (!g || g.id === 'BTC' || !g.x) return null;
  const n = normalizarX(typeof g.x === 'string' ? g.x : g.x.url);
  if (!n) return null;
  return { url: n.url, usuario: n.usuario, verificada: g.x_verificado === true };
}

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.grandes);
  if (e.respuesta) return e.respuesta;
  const lista = leerGrandes();
  let filas = [], t = null, error = null;
  try {
    const r = await binance.ticker24h(lista.map((g) => g.binance).filter(Boolean), { memo_s: 10, presupuesto: { hasta: ahora() + 5 } });
    filas = r.filas;
    t = redondeo(r.t, 1);
  } catch (err) {
    error = bloqueError(err, 10);
  }
  const porSimbolo = new Map(filas.filter((f) => f && typeof f.symbol === 'string').map((f) => [f.symbol, f]));
  const monedas = lista.map((g) => {
    const f = porSimbolo.get(g.binance);
    const precio = numero(f?.lastPrice);
    const web = normalizarWeb(g.web);
    return {
      id: g.id, nombre: g.nombre, binance: g.binance, coingecko: g.coingecko ?? null, icono: urlLogo(g.icono, g.id),
      x: xDeGrande(g), buscar_x: buscarCashtag(g.id), web: web ? web.url : null,
      precio: precio !== null && precio > 0 ? cifras(precio) : null, c24: redondeo(numero(f?.priceChangePercent), 2),
    };
  });
  return json({ v: 1, ahora: Math.ceil(ahora() * 10) / 10, t, monedas, error },
    { request, cdn: error ? cdnCorto(error.reintento_s) : CDN.grandes });
}
