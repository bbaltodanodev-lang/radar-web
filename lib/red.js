// pedir(): la única salida de las funciones a las APIs públicas (§8.4 de spec-radar-pro.md).
//
// 1. El host tiene que estar en la lista blanca (si no, es un error de programación y se lanza).
// 2. Pide hueco al limitador de su fuente, con prioridad. Sin hueco a tiempo: ErrorLimite{reintento_s}.
// 3. fetch con tiempo límite, el User-Agent de Radar y Accept: application/json. Con JUP_API_KEY, en api.jup.ag se
//    añade x-api-key (la clave solo vive en las variables de Vercel; nunca se registra).
// 4. 429 (o 418 de Binance): pausa en el limitador (Jupiter: x-ratelimit-reset + 0,5 s, de 1 a 15 s, 10 s si no
//    viene; GT y Dex: 60 s; Binance: Retry-After) y ErrorLimite. Nunca se reintenta.
//    5xx, tiempo agotado o red: un reintento tras 200–600 ms si queda presupuesto. Otro 4xx: ErrorFuente.
// 5. Devuelve {status, json, headers, t1, age}: t1 es la hora de la respuesta y age la cabecera Age (0 si no viene).
//
// Con RADAR_FUENTE=fixtures no sale nada a la red: responde lib/fixtures.js (sin limitador). Las pruebas pueden
// cambiar el fetch con configurarRed() para contar las llamadas.
import { ErrorLimite, limitador, NOMBRES_FUENTE } from './limites.js';
import { responderFixture } from './fixtures.js';
import { anotarLlamada } from './registro.js';
import { ahora, dormir } from './reloj.js';

export const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RadarWeb/1.0';

// Lista blanca de §8.4 → fuente.
export const HOSTS = Object.freeze({
  'lite-api.jup.ag': 'jup', 'api.jup.ag': 'jup',
  'api.dexscreener.com': 'dex', 'api.geckoterminal.com': 'gt', 'api.coingecko.com': 'cg',
  'api.binance.com': 'bin', 'data-api.binance.vision': 'bin', 'fapi.binance.com': 'binf',
  'query1.finance.yahoo.com': 'yahoo',
});

/** La fuente respondió con un error que no es de límite (4xx, 5xx tras el reintento, JSON roto o red). */
export class ErrorFuente extends Error {
  constructor(fuente, status, mensaje) {
    super(mensaje || (status ? `respondió ${status}` : 'sin conexión'));
    this.name = 'ErrorFuente';
    this.fuente = fuente;
    this.status = status;
  }
}

/** No queda presupuesto para llamar (la respuesta sale con lo que haya y lo demás en «pendiente»). */
export class ErrorPresupuesto extends Error {
  constructor(fuente) {
    super('sin tiempo');
    this.name = 'ErrorPresupuesto';
    this.fuente = fuente;
    this.pendiente = true;
  }
}

const FETCH_REAL = (...args) => globalThis.fetch(...args);
let fetchFn = FETCH_REAL;

/** Cambia el fetch (solo las pruebas: un fetch falso que cuenta las llamadas). Sin argumentos, el real. */
export function configurarRed({ fetch = null } = {}) {
  fetchFn = typeof fetch === 'function' ? fetch : FETCH_REAL;
}

export const modoFixtures = () => String(process.env.RADAR_FUENTE || '').trim().toLowerCase() === 'fixtures';
export const conClaveJupiter = () => Boolean(process.env.JUP_API_KEY);
/** Base de Jupiter en la nube (D21): api.jup.ag con clave; sin ella, lite-api.jup.ag. */
export const baseJupiter = () => (conClaveJupiter() ? 'https://api.jup.ag' : 'https://lite-api.jup.ag');

/** La fuente de una URL de la lista blanca (o del host de Upstash de la fase 2); null si no está. */
export function fuenteDe(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (HOSTS[u.hostname]) return HOSTS[u.hostname];
  try {
    if (process.env.UPSTASH_REDIS_REST_URL && new URL(process.env.UPSTASH_REDIS_REST_URL).hostname === u.hostname) return 'upstash';
  } catch {
    // variable mal escrita: el host no se admite
  }
  return null;
}

// Una cabecera numérica (null si no viene: Number(null) daría 0).
const segundos = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

// Pausa tras un 429 (§8.4).
function pausaDe(fuente, headers, t) {
  if (fuente === 'jup') {
    const reset = segundos(headers.get('x-ratelimit-reset'));
    return reset === null ? 10 : Math.min(15, Math.max(1, reset + 0.5 - t));
  }
  if (fuente === 'bin' || fuente === 'binf') {
    const espera = segundos(headers.get('retry-after'));
    return espera !== null && espera > 0 ? Math.min(3600, espera) : 120;
  }
  if (fuente === 'cg' || fuente === 'yahoo') return 120;
  return 60;
}

const restante = (presupuesto) => (presupuesto && Number.isFinite(presupuesto.hasta) ? presupuesto.hasta - ahora() : Infinity);

// Una llamada: limitador, fetch y lectura del cuerpo. Lanza ErrorLimite, ErrorFuente (con .reintentable) o
// ErrorPresupuesto.
async function unaVez(url, fuente, { prioridad, timeout_ms, espera_max_ms, presupuesto, cabeceras }) {
  const queda = restante(presupuesto);
  if (queda < 0.3) throw new ErrorPresupuesto(fuente);
  const fixtures = modoFixtures();
  const lim = fuente === 'upstash' ? null : limitador(fuente);
  if (lim && !fixtures) await lim.pedir(prioridad, Math.min(espera_max_ms, Math.max(0, (queda - 0.3) * 1000)));
  // En ms enteros: AbortSignal.timeout(3417.37) lanza RangeError (Node 24) y la llamada no saldría nunca (N1).
  const tiempo = Math.max(300, Math.floor(Math.min(timeout_ms, (restante(presupuesto) - 0.1) * 1000)));
  const t0 = ahora();
  let r;
  if (fixtures) {
    r = responderFixture(url, t0);
  } else {
    try {
      const encabezados = { 'User-Agent': AGENTE, Accept: 'application/json', ...cabeceras };
      if (fuente === 'jup' && new URL(url).hostname === 'api.jup.ag' && process.env.JUP_API_KEY) {
        encabezados['x-api-key'] = process.env.JUP_API_KEY;
      }
      const respuesta = await fetchFn(url, { headers: encabezados, signal: AbortSignal.timeout(tiempo), redirect: 'error' });
      let json = null, roto = false;
      const texto = await respuesta.text();
      try {
        json = texto ? JSON.parse(texto) : null;
      } catch {
        roto = true;
      }
      r = { status: respuesta.status, json, headers: respuesta.headers, roto };
    } catch (e) {
      const ms = (ahora() - t0) * 1000;
      const agotado = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      anotarLlamada(fuente, ms, { ok: false, error: agotado ? 'no respondió a tiempo' : 'sin conexión' });
      const err = new ErrorFuente(fuente, null, agotado ? 'no respondió a tiempo' : 'sin conexión');
      err.reintentable = true;
      throw err;
    }
  }
  const t1 = ahora();
  const ms = (t1 - t0) * 1000;
  const headers = r.headers instanceof Headers ? r.headers : new Headers(r.headers || {});
  if (fuente === 'jup' && lim) {
    lim.observar(segundos(headers.get('x-ratelimit-remaining')), segundos(headers.get('x-ratelimit-reset')));
  }
  if (r.status === 429 || r.status === 418) {
    anotarLlamada(fuente, ms, { ok: false, status: r.status, error: `respondió ${r.status}` });
    const pausa = pausaDe(fuente, headers, t1);
    if (lim && !fixtures) lim.registrar429(t1, pausa);
    throw new ErrorLimite(fuente, pausa);
  }
  if (r.status >= 500) {
    anotarLlamada(fuente, ms, { ok: false, status: r.status });
    const err = new ErrorFuente(fuente, r.status);
    err.reintentable = true;
    throw err;
  }
  if (r.status < 200 || r.status >= 300) {
    anotarLlamada(fuente, ms, { ok: false, status: r.status });
    const err = new ErrorFuente(fuente, r.status);
    err.cuerpo = r.json;
    throw err;
  }
  if (r.roto) {
    anotarLlamada(fuente, ms, { ok: false, status: r.status, error: 'respuesta que no es JSON' });
    throw new ErrorFuente(fuente, r.status, 'respuesta que no es JSON');
  }
  anotarLlamada(fuente, ms, { ok: true, status: r.status });
  const age = segundos(headers.get('age'));
  return { status: r.status, json: r.json, headers, t1, age: age !== null && age > 0 ? age : 0 };
}

/** GET a una API pública de la lista blanca. Opciones: fuente (por defecto, la del host), prioridad (0 es la más
 *  alta), timeout_ms (4000), espera_max_ms (1000, lo más que se espera al limitador), presupuesto ({hasta} en
 *  segundos epoch: ninguna llamada pasa de ahí) y cabeceras. */
export async function pedir(url, { fuente = null, prioridad = 5, timeout_ms = 4000, espera_max_ms = 1000,
  presupuesto = null, cabeceras = {} } = {}) {
  const deHost = fuenteDe(url);
  if (!deHost) throw new Error(`host no permitido en pedir(): ${String(url).slice(0, 60)}`);
  const f = fuente || deHost;
  const opciones = { prioridad, timeout_ms, espera_max_ms, presupuesto, cabeceras };
  try {
    return await unaVez(url, f, opciones);
  } catch (e) {
    if (!(e instanceof ErrorFuente) || !e.reintentable) throw e;
    const pausa = 200 + Math.random() * 400;
    if (restante(presupuesto) * 1000 < pausa + 600) throw e;
    await dormir(pausa);
    return unaVez(url, f, opciones);
  }
}

/** Texto corto de un error para un bloque {causa, reintento_s} (§2.6 de la v2). */
export function bloqueError(e, reintento_por_defecto = 30) {
  if (e && e.limite) return { causa: `límite de ${NOMBRES_FUENTE[e.fuente] || e.fuente}`, reintento_s: e.reintento_s };
  if (e && e.pendiente) return { causa: 'sin tiempo', reintento_s: 2 };
  return { causa: 'sin datos', reintento_s: reintento_por_defecto };
}
