// DexScreener desde la nube (§2.3.1, §2.6, §2.9 y §5.4 de spec-radar-pro.md): limitador de 5 cada 10 s y pausa de
// 60 s tras un 429. Prioridades: universo 0, ficha 1, ★ 2, Radar GTA 3.
import { createHash } from 'node:crypto';
import { memo } from './memo.js';
import { pedir } from './red.js';

export const PRIORIDAD_DEX = Object.freeze({ universo: 0, ficha: 1, seguidas: 2, radar: 3 });
const DEX = 'https://api.dexscreener.com';

const huella = (texto) => createHash('sha1').update(texto).digest('base64url').slice(0, 16);

/** tokens/v1/solana/<lote ≤ 30> (memo de 30 s por lote) → {pares, t_resp, age}. */
export function tokens(lote, { prioridad = PRIORIDAD_DEX.universo, memo_s = 30, presupuesto = null, espera_max_ms = 1000 } = {}) {
  const ids = [...new Set(lote)].sort();
  return memo(`dex:tokens:${huella(ids.join(','))}`, memo_s, async () => {
    const r = await pedir(`${DEX}/tokens/v1/solana/${ids.join(',')}`, { prioridad, presupuesto, espera_max_ms });
    return { pares: Array.isArray(r.json) ? r.json : [], t_resp: r.t1, age: r.age };
  });
}

/** Una búsqueda del Radar GTA (memo de 300 s por palabra, P3) → la respuesta de latest/dex/search. */
export function buscar(palabra, { presupuesto = null } = {}) {
  return memo(`dex:buscar:${palabra.toLowerCase()}`, 300, async () => {
    const r = await pedir(`${DEX}/latest/dex/search?q=${encodeURIComponent(palabra)}`, { prioridad: PRIORIDAD_DEX.radar, presupuesto });
    return r.json && typeof r.json === 'object' ? r.json : {};
  });
}

/** Parte una lista de contratos en lotes de 30 (ordenados, para que el memo acierte aunque cambie el orden). */
export function lotes(mints, tamano = 30) {
  const ids = [...new Set(mints)].sort();
  const salida = [];
  for (let i = 0; i < ids.length; i += tamano) salida.push(ids.slice(i, i + tamano));
  return salida;
}
