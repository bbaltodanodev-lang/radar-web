// GET /api/seguidas?c=<≤ 30 contratos ordenados> (§2.9): las ★ que no están en el universo, cada una con la forma
// de un candidato de /api/estado (campos v1, ent, redes y w). Las que ninguna fuente conoce no salen.
// CDN: max-age=30, stale-while-revalidate=60; si una fuente falló (salen con lo que dio la otra),
// max-age=min(reintento_s, 10) y «error» con la causa.
import { aplicarDex, aplicarSearch } from '../../web/nucleo/ent.js';
import { crearVivo, SOL_MINT } from '../../web/nucleo/precio.js';
import { ESQUEMAS, leer, poner } from '../../web/nucleo/validar.js';
import * as dex from '../dex.js';
import { shieldDe } from '../estado.js';
import { paresPrincipales } from '../fuentes.js';
import * as jupiter from '../jupiter.js';
import { leerMemo } from '../memo.js';
import { bloqueError } from '../red.js';
import { CDN, cdnCorto, entrada, json, sinDatos } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { armarCandidato, baseDesdeFuentes } from '../universo.js';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.seguidas);
  if (e.respuesta) return e.respuesta;
  const ids = e.valores.c;
  const presupuesto = { hasta: ahora() + 5 };
  const [rs, rd] = await Promise.allSettled([
    jupiter.search([SOL_MINT, ...ids], { prioridad: jupiter.PRIORIDAD_JUP.ficha, memo_s: 30, viejo_s: 120, espera_error_s: 30,
      presupuesto, espera_max_ms: 2500 }),
    Promise.all(dex.lotes(ids).map((lote) => dex.tokens(lote, { prioridad: dex.PRIORIDAD_DEX.seguidas, presupuesto, espera_max_ms: 2500 })
      .then((v) => ({ lote, ...v })))),
  ]);
  if (rs.status === 'rejected' && rd.status === 'rejected') {
    return sinDatos(request, rs.reason && rs.reason.limite ? rs.reason.reintento_s : 20);
  }
  const error = rs.status === 'rejected' ? bloqueError(rs.reason) : rd.status === 'rejected' ? bloqueError(rd.reason) : null;

  const vivo = crearVivo();
  const tokens = new Map(), pares = new Map();
  if (rs.status === 'fulfilled') {
    aplicarSearch(vivo, null, rs.value.tokens, rs.value.t1);
    for (const tk of rs.value.tokens) if (tk && typeof tk.id === 'string') tokens.set(tk.id, tk);
  }
  const sol = leer(vivo.jup, SOL_MINT);
  if (sol && Number.isFinite(sol.precio) && sol.precio > 0) vivo.sol = [sol.precio, sol.t_precio, sol.cambio_24h];
  if (rd.status === 'fulfilled') {
    for (const l of rd.value) {
      aplicarDex(vivo, null, l.pares, l.lote, l.t_resp, { age: l.age });
      for (const [c, par] of paresPrincipales(l.pares, l.lote)) pares.set(c, par);
    }
  }
  const buscadas = new Set(((leerMemo('cg:tendencias')?.valor?.coins) || []).map((x) => String(x?.item?.symbol || '').toUpperCase()));
  const tEnt = ahora();
  const candidatos = [];
  for (const c of ids) {
    if (c === SOL_MINT) continue;
    const s = shieldDe(c);
    if (s) poner(vivo.shield, c, s);
    let base;
    try {
      base = baseDesdeFuentes(c, { token: tokens.get(c) || null, par: pares.get(c) || null, buscadas, t: tEnt });
    } catch {
      base = null;
    }
    if (!base) continue;
    candidatos.push(armarCandidato(base, { vivo, ahoraEnt: tEnt, token: tokens.get(c) || null, par: pares.get(c) || null }));
  }
  return json({ v: 2, ahora: Math.ceil(ahora() * 10) / 10, candidatos, error },
    { request, cdn: error ? cdnCorto(error.reintento_s) : CDN.seguidas });
}
