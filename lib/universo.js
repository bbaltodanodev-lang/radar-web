// El universo de /api/estado (§2.3.1, punto 2, de spec-radar-pro.md) y la forma de cada candidato.
//
// - candidatos(): la función de la primera web pública (antes en lib/estado.js): todas las monedas vistas
//   (tendencias de GT, lo más operado en Pump.fun, las listas de Jupiter y el Radar GTA), puntuadas con puntuar() y
//   ordenadas. Además quita los xStocks (`excluir`, con los tags de Jupiter).
// - armarCandidato(): los campos v1 (para /v1/ y el esquema de la v2) más ent, spark, redes y w. Cada parte va
//   aislada: si el ent, las redes o los lapsos fallan con una moneda, esa parte va en null y las demás monedas
//   siguen (fallo real de la v2, B3/M1).
// - baseDesdeFuentes(): los campos v1 de una moneda que no está en el universo (★ y ficha), con su token de Jupiter
//   o su par de DexScreener.
import { construirEnt, entPublicable, resumirJupiter as resumirJupiterNucleo, resumirPar as resumirParNucleo } from '../web/nucleo/ent.js';
import { construirRedes } from '../web/nucleo/redes.js';
import { leer, numero } from '../web/nucleo/validar.js';
import { deDex, deGtPool, deJupiter, mezclar } from '../web/nucleo/ventanas.js';
import { NO_MEMECOINS } from './fuentes.js';
import { urlLogo } from './logos.js';
import { liquidezCreible, narrativa, puntuar } from './puntuar.js';
import { ahora } from './reloj.js';

// Fechas públicas de la cinta y de la sección TTWO. Las pasadas no se muestran.
export const FECHAS = { resultados_ttwo: '2026-11-09', lanzamiento_gta6: '2026-11-19' };
export const MAXIMO = 80;

// Datos de Jupiter que se copian a una moneda que llegó por otra fuente.
const CAMPOS_JUPITER = ['icono', 'organico', 'organico_nivel', 'holders', 'holders_cambio_h1', 'holders_cambio_24h',
  'top_holders_pct', 'mint_libre', 'freeze_libre', 'verificado', 'compras_vol_h1', 'ventas_vol_h1', 'traders_h1'];

// Los campos de cada candidato, en orden, con sus decimales (null = tal cual) y su valor si faltan. Son los de la
// primera web pública más los que exige el esquema de la v2 (esquema.json → candidato).
const CAMPOS = [
  ['simbolo', null, ''], ['nombre', null, ''], ['contrato', null, ''], ['red', null, ''], ['pool', null, ''],
  ['icono', null, ''], ['dex', null, null], ['origen', null, ''], ['tema', null, ''],
  ['precio', null, null], ['liquidez', 0, null], ['mcap', 0, null], ['volumen_h1', 0, null], ['volumen_24h', 0, null],
  ['cambio_m5', 2, null], ['cambio_h1', 2, null], ['cambio_h6', 2, null], ['cambio_24h', 2, null],
  ['compras_vol_h1', 0, null], ['ventas_vol_h1', 0, null], ['traders_h1', null, null],
  ['compradores_h1', null, null], ['vendedores_h1', null, null],
  ['organico', 1, null], ['organico_nivel', null, ''], ['holders', null, null], ['holders_cambio_h1', 2, null],
  ['holders_cambio_24h', 2, null], ['top_holders_pct', 2, null], ['mint_libre', null, null], ['freeze_libre', null, null],
  ['verificado', null, false], ['edad_horas', 3, null], ['explota', null, false], ['top_pump', null, false],
  ['puntuacion', null, 0], ['nivel', null, 'debil'], ['senal', null, 'cuidado'], ['motivos', null, []], ['riesgos', null, []],
];
// Los números van todos con tipo (S5 de la revisión): si una fuente manda un texto donde va un número (por ejemplo
// transactions.h1.buyers de GeckoTerminal), sale null y no el texto, que la /v1/ pondría sin escapar.
const NUMEROS = ['precio', 'liquidez', 'mcap', 'volumen_h1', 'volumen_24h', 'cambio_m5', 'cambio_h1', 'cambio_h6', 'cambio_24h',
  'compras_vol_h1', 'ventas_vol_h1', 'traders_h1', 'compradores_h1', 'vendedores_h1', 'organico', 'holders', 'holders_cambio_h1',
  'holders_cambio_24h', 'top_holders_pct', 'edad_horas', 'puntuacion'];
const TIPOS = {
  simbolo: 'str', nombre: 'str', contrato: 'str', red: 'str', pool: 'str', icono: 'str', origen: 'str', tema: 'str',
  organico_nivel: 'str', nivel: 'str', senal: 'str', verificado: 'bool', explota: 'bool', top_pump: 'bool', motivos: 'lista',
  riesgos: 'lista', mint_libre: 'bool?', freeze_libre: 'bool?', dex: 'str?',
  ...Object.fromEntries(NUMEROS.map((campo) => [campo, 'num'])),
};

function fechasProximas() {
  const hoy = new Date(ahora() * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
  return Object.fromEntries(Object.entries(FECHAS).filter(([, fecha]) => fecha >= hoy));
}
export { fechasProximas };

/** Nivel de la v2 (monitor_v2.py): fuerte ≥ 70, atención ≥ 50, débil. */
export const nivelDe = (puntuacion) => (puntuacion >= 70 ? 'fuerte' : puntuacion >= 50 ? 'atencion' : 'debil');

/** Todas las monedas vistas, puntuadas y ordenadas (la lógica de la primera web pública, sin xStocks). */
export function candidatos({ tendencias = [], tops = [], jup = new Map(), radar = [], coingecko = [], excluir = new Set() }) {
  const todos = new Map();
  const agregar = (c) => {
    const clave = c.contrato || c.simbolo;
    if (!clave || todos.has(clave) || c.precio == null || !liquidezCreible(c)) return;
    if (c.contrato && (NO_MEMECOINS.has(c.contrato) || excluir.has(c.contrato))) return;
    todos.set(clave, c);
  };
  for (const f of tendencias) agregar({ ...f, tema: f.narrativa || '', origen: 'tendencia' });
  for (const f of tops) agregar({ ...f, tema: f.narrativa || '', origen: 'top Pump.fun' });
  for (const j of jup.values()) agregar({ ...j, tema: narrativa(j.nombre, j.simbolo), origen: 'Jupiter', explota: false });
  for (const d of radar) {
    const nombre = d.nombre_token || '';
    agregar({
      simbolo: d.simbolo, nombre, contrato: d.contrato, red: d.red, dex: d.dex, pool: d.pool, icono: d.icono,
      tema: narrativa(nombre, d.simbolo || ''),
      precio: d.precio, liquidez: d.liquidez, mcap: d.mcap || d.fdv,
      volumen_h1: d.volumen_h1, volumen_24h: d.volumen_24h,
      cambio_m5: d.cambio_m5, cambio_h1: d.cambio_h1, cambio_h6: d.cambio_h6, cambio_24h: d.cambio_24h,
      compradores_h1: d.compras_h1, vendedores_h1: d.ventas_h1, compradores_24h: d.compras_24h, vendedores_24h: d.ventas_24h,
      edad_horas: d.edad_horas, boost: d.boost, explota: false, origen: 'radar GTA',
    });
  }
  const buscadas = new Set(coingecko.map((f) => f.simbolo));
  const enTops = new Set(tops.map((f) => f.contrato));
  const lista = [...todos.values()];
  for (const c of lista) {
    const j = jup.get(c.contrato || '');
    if (j && c.origen !== 'Jupiter') {
      for (const campo of CAMPOS_JUPITER) if (j[campo] != null && (c[campo] == null || c[campo] === '')) c[campo] = j[campo];
    }
    puntuar(c, buscadas);
    c.top_pump = enTops.has(c.contrato);
  }
  return lista.sort((a, b) => b.puntuacion - a.puntuacion);
}

function deTipo(campo, v, defecto) {
  const tipo = TIPOS[campo];
  if (v === undefined || v === null) return defecto;
  if (tipo === 'str' || tipo === 'str?') return typeof v === 'string' ? v : String(v);
  if (tipo === 'bool' || tipo === 'bool?') return typeof v === 'boolean' ? v : defecto;
  if (tipo === 'lista') return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : defecto;
  if (tipo === 'num') return typeof v === 'boolean' ? defecto : numero(v) ?? defecto;
  return v;
}

/** Los campos v1 de una moneda (con los de la v2), redondeados y con su valor por defecto; icono siempre por
 *  urlLogo (D17). pool va vacío si no se conoce: Jupiter pone firstPool.id = contrato en las monedas de las que no
 *  conoce el par (la curva de Pump.fun), y /api/pool y /api/velas con p = c darían 404. La v1 admite pool vacío. */
export function camposWeb(c) {
  const fila = {};
  for (const [campo, decimales, defecto] of CAMPOS) {
    let v = campo === 'icono' ? urlLogo(c.icono, c.simbolo, c.contrato) : c[campo];
    if (campo === 'pool' && v && v === c.contrato) v = '';
    if (v === '' && defecto === null) v = null;
    v = deTipo(campo, v, defecto);
    if (decimales !== null && typeof v === 'number') v = Number.isFinite(v) ? Number(v.toFixed(decimales)) : null;
    else if (typeof v === 'number' && !Number.isFinite(v)) v = null;
    fila[campo] = v;
  }
  fila.nivel = nivelDe(fila.puntuacion);
  return fila;
}

/** La hora del dato de Jupiter de una moneda, la misma que ent.t_act: min(updatedAt, hora de la respuesta de search).
 *  Es la `t` de los lapsos de Jupiter en w (D9 de la revisión: antes iba la hora de la respuesta, más nueva que el
 *  dato). null si no hay ninguna. */
export function horaJupiter(j) {
  if (!j || typeof j !== 'object') return null;
  const horas = [j.actualizado_en, j.t_stats].filter((x) => typeof x === 'number' && Number.isFinite(x));
  return horas.length ? Math.min(...horas) : null;
}

const seguro = (fn, defecto) => {
  try {
    const v = fn();
    return v === undefined ? defecto : v;
  } catch {
    return defecto;
  }
};

/** Un candidato completo: campos v1, ent (sin buffer), spark (null), redes y w. `vivo` ya tiene search, Dex y Shield.
 *  token: el de search (o, sin search, el de las listas); par: el par principal de DexScreener; gtPool: {atributos,
 *  t} de las listas de GT. */
export function armarCandidato(base, { vivo, ahoraEnt, token = null, par = null, gtPool = null }) {
  const c = seguro(() => camposWeb(base), null)
    || camposWeb({ contrato: seguro(() => String(base.contrato || ''), ''), origen: 'Jupiter' });
  const mint = c.contrato;
  c.ent = seguro(() => entPublicable(construirEnt(vivo, null, mint, ahoraEnt)), null);
  c.spark = null;
  c.redes = seguro(() => construirRedes({ mint, simbolo: c.simbolo, dex: par, jup: token }), null);
  c.w = seguro(() => {
    const j = leer(vivo.jup, mint), d = leer(vivo.dex, mint);
    return mezclar(
      deJupiter(token, horaJupiter(j)),
      deGtPool(gtPool ? gtPool.atributos : null, gtPool ? gtPool.t : null),
      deDex(par, d && Number.isFinite(d.t_dato) ? d.t_dato : null),
    );
  }, {});
  return c;
}

/** Los campos v1 de una moneda fuera del universo (★ o ficha), con su token de Jupiter (search) o su par de
 *  DexScreener, puntuada como las demás. null si no hay ninguna de las dos. */
export function baseDesdeFuentes(mint, { token = null, par = null, buscadas = new Set(), origen = 'Siguiendo', t = ahora() } = {}) {
  let base = null;
  if (token) {
    base = resumirJupiterNucleo(token, t);
  } else if (par) {
    const d = resumirParNucleo(par, t);
    base = {
      simbolo: d.simbolo, nombre: d.nombre_token, contrato: mint, red: 'solana', pool: d.pool, icono: d.icono, dex: d.dex,
      precio: d.precio, liquidez: d.liquidez, mcap: d.mcap || d.fdv, volumen_h1: d.volumen_h1, volumen_24h: d.volumen_24h,
      cambio_m5: d.cambio_m5, cambio_h1: d.cambio_h1, cambio_h6: d.cambio_h6, cambio_24h: d.cambio_24h,
      compradores_h1: d.compras_h1, vendedores_h1: d.ventas_h1, edad_horas: d.edad_horas, boost: d.boost,
    };
  }
  if (!base) return null;
  if (par) {
    base.pool = String(par.pairAddress || base.pool || '');
    base.dex = String(par.dexId || '') || base.dex || null;
  }
  base.contrato = mint;
  base.tema = narrativa(base.nombre || '', base.simbolo || '');
  base.origen = origen;
  base.explota = false;
  base.top_pump = false;
  puntuar(base, buscadas);
  return base;
}
