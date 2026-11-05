// Registro de la instancia (§8.4 y §8.6 de spec-radar-pro.md): quién es esta instancia, cuántas invocaciones lleva
// por ruta, qué ha pasado con cada fuente y la línea JSON de cada invocación.
//
// Es estado de la instancia, compartido por todas las rutas de api/radar.js (D18). Cada invocación lleva su
// contexto en un AsyncLocalStorage: así red.js y memo.js anotan las llamadas a terceros y los aciertos del memo de
// la invocación que los provocó, aunque haya varias a la vez (Fluid compute).
//
// Nunca se registran IPs, cabeceras, cuerpos ni secretos: solo la ruta pública, tiempos y contadores.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { ahora } from './reloj.js';

// Letras y cifras para el id de la instancia (A–Z, a–z, 0–9).
const LETRAS = [[65, 26], [97, 26], [48, 10]].flatMap(([desde, n]) => Array.from({ length: n }, (_, i) => String.fromCharCode(desde + i)));
const idAlAzar = () => [...randomBytes(8)].map((b) => LETRAS[b % LETRAS.length]).join('');

// Las fuentes de las que se llevan cuentas (las claves de §2.13): Jupiter, DexScreener, GeckoTerminal, Binance
// (api.binance.com y data-api), Binance futuros, CoinGecko y Yahoo Finance.
export const FUENTES = Object.freeze(['jup', 'dex', 'gt', 'bin', 'binf', 'cg', 'yahoo']);

export const INSTANCIA = { id: idAlAzar(), desde: ahora(), invocaciones: 0, por_ruta: {} };
let estadisticas = {};

function nuevaEstadistica() {
  return { llamadas: [], r429: [], ultimo_ok: null, fallos: 0, error: '', restantes: null };
}

/** Las cuentas de una fuente (se crean al primer uso). */
export function estadistica(fuente) {
  if (!estadisticas[fuente]) estadisticas[fuente] = nuevaEstadistica();
  return estadisticas[fuente];
}

// Solo se guardan los últimos 10 min de llamadas y de 429.
function podar(e, t) {
  while (e.llamadas.length && e.llamadas[0] < t - 600) e.llamadas.shift();
  while (e.r429.length && e.r429[0] < t - 600) e.r429.shift();
}

const almacen = new AsyncLocalStorage();
let salida = (linea) => console.log(linea);

/** Cambia a dónde va la línea de cada invocación (las pruebas la silencian). null = console.log. */
export function fijarSalida(fn) {
  salida = typeof fn === 'function' ? fn : (linea) => console.log(linea);
}

/** Ejecuta `fn` como una invocación de la ruta pública `ruta` (p. ej. «/api/estado»). */
export function enInvocacion(ruta, fn) {
  INSTANCIA.invocaciones++;
  INSTANCIA.por_ruta[ruta] = (INSTANCIA.por_ruta[ruta] || 0) + 1;
  const contexto = { r: ruta, inicio: ahora(), up: {}, ms_up: 0, e429: [], memo: 0 };
  return almacen.run(contexto, fn);
}

/** El contexto de la invocación en curso, o null fuera de una invocación. */
export const contextoActual = () => almacen.getStore() || null;

/** Una llamada a un tercero: cuenta para la invocación en curso y para las estadísticas de la fuente. */
export function anotarLlamada(fuente, ms, { ok, status = null, error = '' } = {}) {
  const t = ahora();
  const e = estadistica(fuente);
  podar(e, t);
  e.llamadas.push(t);
  if (status === 429 || status === 418) e.r429.push(t);
  if (ok) {
    e.ultimo_ok = t;
    e.fallos = 0;
    e.error = '';
  } else {
    e.fallos++;
    e.error = String(error || (status ? `respondió ${status}` : 'error')).slice(0, 120);
  }
  const c = contextoActual();
  if (c) {
    c.up[fuente] = (c.up[fuente] || 0) + 1;
    c.ms_up += Math.max(0, ms);
    if (status === 429 || status === 418) c.e429.push(fuente);
  }
}

/** Un acierto del memo en la invocación en curso. */
export function anotarMemo() {
  const c = contextoActual();
  if (c) c.memo++;
}

/** Lo que se sabe de una fuente: llamadas del último minuto y de los últimos 10 s, 429 en 10 min, último bueno. */
export function resumenFuente(fuente, t = ahora()) {
  const e = estadistica(fuente);
  podar(e, t);
  return {
    llamadas_10s: e.llamadas.filter((x) => x > t - 10).length,
    llamadas_min: e.llamadas.filter((x) => x > t - 60).length,
    r429_10min: e.r429.length,
    ultimo_ok: e.ultimo_ok,
    fallos: e.fallos,
    error: e.error,
  };
}

/** Escribe la línea JSON de la invocación (§8.6). */
export function terminarInvocacion(contexto, { err = null, version = null } = {}) {
  if (!contexto) return;
  const linea = {
    n: 'radar', r: contexto.r, ms: Math.round((ahora() - contexto.inicio) * 1000), up: contexto.up, e429: contexto.e429,
    memo: contexto.memo, err: err ? String(err).slice(0, 120) : null, v: version,
  };
  try {
    salida(JSON.stringify(linea));
  } catch {
    // el registro nunca rompe una respuesta
  }
}

/** Vuelve a empezar las cuentas (solo las pruebas). */
export function reiniciarRegistro() {
  INSTANCIA.id = idAlAzar();
  INSTANCIA.desde = ahora();
  INSTANCIA.invocaciones = 0;
  INSTANCIA.por_ruta = {};
  estadisticas = {};
}
