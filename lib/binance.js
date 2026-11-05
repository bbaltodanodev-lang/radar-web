// Binance desde la nube (§2.12, §3.7 y §5.4 de spec-radar-pro.md): el mercado de /api/estado y los precios de
// respaldo de /api/grandes. Las funciones corren en gru1 porque Binance no responde desde EE. UU. (D10).
//
// Primero api.binance.com y, si falla, data-api.binance.vision (el espejo público de datos). Ante un 429 o un 418 no
// se prueba el otro: comparten el contador de peso y no hay que insistir (P0-4).
import { memo } from './memo.js';
import { pedir } from './red.js';

const BASES = ['https://api.binance.com', 'https://data-api.binance.vision'];

/** ticker/24hr de varios símbolos (memo de memo_s) → {filas, t}. */
export function ticker24h(simbolos, { memo_s = 10, presupuesto = null } = {}) {
  const consulta = encodeURIComponent(JSON.stringify(simbolos));
  return memo(`bin:24h:${simbolos.join(',')}:${memo_s}`, memo_s, async () => {
    let error;
    for (const base of BASES) {
      try {
        const r = await pedir(`${base}/api/v3/ticker/24hr?symbols=${consulta}`, { prioridad: 2, presupuesto });
        return { filas: Array.isArray(r.json) ? r.json : [], t: r.t1 };
      } catch (e) {
        error = e;
        if (e && e.limite) break;
      }
    }
    throw error;
  });
}

/** El perpetuo de un símbolo en Binance futuros (ticker de 24 h e índice de precio; memo de 30 s) → {ticker, indice}. */
export function futuro(simbolo, { presupuesto = null } = {}) {
  const s = encodeURIComponent(simbolo);
  return memo(`binf:${simbolo}`, 30, async () => {
    const [ticker, indice] = await Promise.all([
      pedir(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${s}`, { prioridad: 3, presupuesto }),
      pedir(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${s}`, { prioridad: 3, presupuesto }),
    ]);
    return { ticker: ticker.json || {}, indice: indice.json || {} };
  });
}
