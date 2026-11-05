// CoinGecko y Yahoo Finance desde la nube (§5.4 de spec-radar-pro.md): lo más buscado en CoinGecko (memo de 300 s)
// y la acción de Take-Two (memo de 60 s). scripts/grandes.mjs pide CoinGecko por su cuenta (una vez, a mano).
import { memo } from './memo.js';
import { pedir } from './red.js';

/** search/trending de CoinGecko (memo de 300 s) → la respuesta. */
export function tendenciasCoingecko({ presupuesto = null } = {}) {
  return memo('cg:tendencias', 300, async () => {
    const r = await pedir('https://api.coingecko.com/api/v3/search/trending', { prioridad: 5, presupuesto });
    return r.json && typeof r.json === 'object' ? r.json : {};
  });
}

/** Precio de una acción en Yahoo Finance (API pública no oficial; memo de 60 s) → la respuesta de chart. */
export function accionYahoo(simbolo, { presupuesto = null } = {}) {
  return memo(`yahoo:${simbolo}`, 60, async () => {
    const r = await pedir(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simbolo)}?range=1d&interval=5m`,
      { prioridad: 5, presupuesto });
    return r.json && typeof r.json === 'object' ? r.json : {};
  });
}
