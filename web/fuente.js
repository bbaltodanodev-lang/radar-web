// Radar Pro · fuente.js (§1.4, §2.15, §3.4–§3.6, §5.2, §5.3, §5.6, §7.4 y §7.8 de diseno/spec-radar-pro.md).
//
// El transporte de la interfaz. Ofrece la misma API y los mismos eventos que vivo.js de la v2 (D2), así que app.js
// casi no cambia, pero sin SSE: consulta /api/estado (alineado con la caché del CDN), pide el precio directo a
// Jupiter con su propio cupo (directo.js) o, si la red ya lo gasta, a /api/precios (respaldo), verifica la venta en
// el navegador, guarda el buffer (Historial en RAM, anillos de 1 y 15 min en IndexedDB) y mezcla todo con la nube
// según §3.5. No toca el DOM: solo escucha la visibilidad, la red y los toques (para los ritmos) de la ventana.
//
// API (§2.15):
//   ahoraServidor()                 Date.now()/1000 + desfase (de /api/hora: la muestra de menor rtt)
//   cargarEstado()                  → {tipo: 'nuevo'|'igual'|'copia'|'vacio'|'error', estado?}, ya mezclado
//   conectar(m, perfil)             m = {hola, precios, actividad, ronda, alerta, fuentes, ping, conexion, ventanas,
//                                   version}; perfil = {m, app} → {cerrar(), perfil(p), visibles(mints, resto),
//                                   foco(c|null, {tabla, trades}), lapso(l)}
//   idCliente(), modoDemo()
//   pedirFicha(c, {senal})          → ficha con la forma de la v2 ({moneda, seguridad, velas, cot, ops, pool,
//                                   pendiente}); lanza ErrorFuente (status 404, 400, 0…) o AbortError
//   pedirVelas(c, p, r), pedirPool(c, p, trades), buscar(q)
//   seguidas(), seguir(c, on), exportarSeguidas(), enlaceSeguidas(), importarSeguidas(codigo), leerCodigoSeguidas()
//   estadoTransporte(), despertar(), configurar({pausaLarga}), leerVersion(), aplicarVersion(datos), medidas()
//
// Modos: «directo» (Jupiter con la IP del usuario), «respaldo» (/api/precios y /api/venta) y «demo» (?demo=1, con
// demo/estado.json y demo/vivo.txt como la v2). Ritmos: activo, reposo (5 min sin tocar nada: cadencias largas) y
// pausa (12 min, o 60 con «Seguir en vivo sin tocar»: no se pide nada a la red). Con la pestaña oculta, todo se para.
// Las cadencias del código se sobrescriben con version.json (releído cada 10 min); sin version.json valen las del
// código. Con ?medir=1 registra F1–F8 y la cobertura de P35 en memoria (medidas() y console.table cada minuto).
import { CLAVES, MAX_SEGUIDAS, almacen as almacenNavegador, loteDeCambios } from './almacen.js';
import { Planificador, enlazarCripto, estadoBinance, medirCripto, reprogramarCripto } from './cripto.js';
import { Directo, PRIORIDADES, montoEstandar, ordenIds } from './directo.js';
import { CONFIG_POR_DEFECTO, decidir, esPump, estabilizar, fmtPct, fmtUsd } from './modelo.js';
import { Anillos } from './nucleo/anillos.js';
import { VENTA_VACIA, aplicarPrecios, entVacio } from './nucleo/ent.js';
import { Historial, sigmaDeVelas } from './nucleo/historial.js';
import { SOL_MINT, crearVivo, deltaReanclaje, elegirPrecio, observarSlot, reanclar } from './nucleo/precio.js';
import { construirRedes } from './nucleo/redes.js';
import { esMint, redondear, validarBusqueda } from './nucleo/validar.js';
import {
  DECIMALES_PCT, LAPSOS, SEGUNDOS, aplicarEdad, bloqueVacio, completar, dePrecioV3, deBuffer, deFotos, deVelas, desdeQueNacio,
  mezclar,
} from './nucleo/ventanas.js';

// Cadencias del código (§5.2); version.json → cadencias las sobrescribe (§7.4).
export const CADENCIAS = Object.freeze({
  precios_s: 5, precios_reposo_s: 30, respaldo_s: 6, estado_s: 30, estado_rapido_s: 15, estado_reposo_s: 60,
  venta_s: 45, ficha_s: 30, seguidas_s: 60, grandes_s: 3, velas_estrellas_s: 120, pausa_min: 12, pausa_larga_min: 60,
  version_s: 600,
});
// Capacidades por defecto (lo que midió P0, pruebas/p0.json); version.json → capacidades las sobrescribe.
export const CAPACIDADES = Object.freeze({
  cotizar_directo: true, jup_expone_cupo: true, binance_ventanas: true, binance_data_cors: true,
  gt_m15_en_listas: true, gt_velas_15m: true, jup_base: 'lite', jup_api_cors: true,
});
export const REPOSO_S = 300;
export const RESPALDO_REPOSO_S = 30;
export const SEGUIDAS_REPOSO_S = 300;
export const VERIFICAR_CON_FICHA_S = 60;
export const SLOT_S = 60;
export const HORA_S = 600;
export const PING_S = 15;
export const FUENTES_S = 10;
export const MINUTO_S = 60;
export const AZAR_ESTADO_S = 1;            // 0–1 s al azar en el pedido alineado de /api/estado (P12 puede subirlo)
export const FICHA_POOL_S = 60;
export const FICHA_VELAS1_S = 60;
export const FICHA_VELAS15_S = 300;
const ESPERAS_ERROR_S = [2, 4, 8, 16, 30];
const FALLOS_SIN_CONEXION = 5;
const FOTOS5_S = 35 * 60;
const FOTOS1H_S = 12 * 3600;
const EXTRA_S = 600;                      // una moneda abierta desde el buscador se sigue 10 min tras cerrarla
const ENLACE = 'https://radar-memecoins.vercel.app/#seguir=';
const CLAVE_CLI = CLAVES.cli;
const LARGOS = new Set(['h4', 'h6', 'h12', 'h24', 'd7']);
const SOLO_FICHA = ['h4', 'h12', 'd7'];
const APPS = ['pumpfun', 'fomo'];
const NOMBRE_APP = { pumpfun: 'Pump.fun', fomo: 'FOMO' };
// Precio desviado (como sanearPrecio de la v3 del PC): un precio que se aparta más de 100× del de la lista de la nube
// llega roto de la fuente (p. ej. 2,1e-15 frente a 7,5e-6). No entra en el buffer ni se enseña.
export const DESVIO_MAX = 100;
// Los cambios de la lista (candidato) que reemplazan a los del ent cuando su precio llega roto.
const CAMBIOS_LISTA = [['c_m5', 'cambio_m5'], ['c_h1', 'cambio_h1'], ['c_h6', 'cambio_h6'], ['c_h24', 'cambio_24h']];

// ------------------------------------------------------------------ utilidades
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);
// Un cambio en %, como los de los lapsos (D6): la interfaz lo redondea una sola vez a un decimal.
const rPct = (x) => (num(x) ? redondear(x, DECIMALES_PCT) + 0 : null);
const r1 = (x) => Math.round(x * 10) / 10;
const fiableVs = (p, ref) => !num(ref) || ref <= 0 || !num(p) || p <= 0 || (p / ref <= DESVIO_MAX && ref / p <= DESVIO_MAX);
// Un pool conocido: un contrato válido y distinto del de la moneda. La nube pone el contrato (o nada) cuando no conoce
// el par, y GeckoTerminal respondería 404 (§2.7 y §2.8).
const poolConocido = (c, p) => typeof p === 'string' && esMint(p) && p !== c;
function cuantil(lista, q) {
  const v = lista.filter(num).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
}
function resumenLista(lista) {
  return { n: lista.length, p50: r1d(cuantil(lista, 0.5)), p90: r1d(cuantil(lista, 0.9)), p95: r1d(cuantil(lista, 0.95)) };
}
function r1d(x) { return num(x) ? Math.round(x * 10) / 10 : null; }
function perfilValido(p) {
  const m = Number(p?.m);
  return { m: Number.isFinite(m) && m >= 1 && m <= 100000 ? m : 100, app: APPS.includes(p?.app) ? p.app : 'pumpfun' };
}
// Las letras y cifras sin el bloque de 62 escrito de una vez (revisar.mjs busca cadenas largas).
const LETRAS = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789'].join('');
function azar(n) {
  let s = '';
  try {
    for (const x of crypto.getRandomValues(new Uint8Array(n * 3))) {
      if (x < 248) s += LETRAS[x % 62];   // 248 = 4 × 62: sin sesgo
      if (s.length === n) break;
    }
  } catch { /* sin crypto */ }
  while (s.length < n) s += LETRAS[Math.floor(Math.random() * 62)];
  return s;
}
function base64url(texto) {
  const b = btoa(String.fromCharCode(...new TextEncoder().encode(texto)));
  return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function desdeBase64url(texto) {
  const b = texto.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
// Horas de Costa Rica (UTC−6, sin horario de verano).
function partesCR(t) {
  const z = new Date((t - 6 * 3600) * 1000);
  return { a: z.getUTCFullYear(), me: z.getUTCMonth() + 1, d: z.getUTCDate(), h: z.getUTCHours(), mi: z.getUTCMinutes(), s: z.getUTCSeconds() };
}
const dos = (n) => String(n).padStart(2, '0');
function fechaCR(t) {
  const p = partesCR(t);
  return `${dos(p.d)}-${dos(p.me)}-${p.a} ${dos(p.h)}:${dos(p.mi)}:${dos(p.s)}`;
}
function errorAbortado() {
  try {
    return new DOMException('pedido abortado', 'AbortError');
  } catch {
    const e = new Error('pedido abortado');
    e.name = 'AbortError';
    return e;
  }
}

/** Error de una petición a la API de Radar: status (0 sin red), mensaje en español y, si aplica, error. */
export class ErrorFuente extends Error {
  constructor(status, mensaje, error = null) {
    super(mensaje);
    this.name = 'ErrorFuente';
    this.status = status;
    if (error !== null) this.error = error;
  }
}

// ------------------------------------------------------------------ el motor
export class Motor {
  /** entorno (todo opcional; por defecto, el del navegador): {fetch, ahoraMs, temporizador: {setTimeout,
   *  clearTimeout}, documento, ventana, almacen, aleatorio, cripto: {enlazar, resumen, medir, reprogramar} | null,
   *  ociosa: (fn) => void, medir: bool, demo: bool, consola}. */
  constructor(entorno = {}) {
    const e = entorno;
    this.fetch = e.fetch || ((url, o) => globalThis.fetch(url, o));
    this.ahoraMs = e.ahoraMs || (() => Date.now());
    const t = e.temporizador || {};
    this.st = t.setTimeout || ((f, ms) => setTimeout(f, ms));
    this.ct = t.clearTimeout || ((id) => clearTimeout(id));
    this.doc = 'documento' in e ? e.documento : (typeof document !== 'undefined' ? document : null);
    this.ven = 'ventana' in e ? e.ventana : (typeof window !== 'undefined' ? window : null);
    this.almacen = e.almacen || almacenNavegador();
    this.aleatorio = e.aleatorio || Math.random;
    this.cripto = e.cripto || null;
    this.ociosa = 'ociosa' in e ? e.ociosa : (typeof requestIdleCallback === 'function' ? (f) => requestIdleCallback(f, { timeout: 5000 }) : null);
    this.consola = e.consola || globalThis.console;
    this.medir = 'medir' in e ? Boolean(e.medir) : this.parametro('medir') === '1';
    this.demo = 'demo' in e ? Boolean(e.demo) : this.parametro('demo') === '1';
    this.plan = new Planificador({ ahoraMs: () => this.ahoraMs(), setTimeout: this.st, clearTimeout: this.ct, alError: (err) => this.reportar(err) });

    // Reloj
    this.desfase = 0;
    this.rttMejor = null;
    this.tHora = null;
    this.horaIniciada = false;
    // /api/estado
    this.etag = null;
    this.copiaActiva = false;
    this.cola = Promise.resolve();
    this.pendiente = null;          // estado nuevo que aún no pidió app.js (tras «ronda»)
    this.estadoCrudo = null;
    this.generado = null;
    this.tPedidoEstado = null;
    this.fallosEstado = 0;
    this.limiteRadarHasta = 0;       // 429 del WAF de Vercel: «límite de Radar», 60 s (frena toda la nube)
    this.limitesRuta = new Map();    // clave de la ruta → hasta cuándo no se pide (503 con Retry-After, solo esa ruta)
    this.cfg = CONFIG_POR_DEFECTO;
    this.fuentesNube = null;
    this.holaDado = false;
    // Versión y cadencias
    this.cadencias = { ...CADENCIAS };
    this.capacidades = { ...CAPACIDADES };
    this.versionDatos = null;
    this.pVersion = null;
    this.tVersion = null;
    this.versionPedida = false;
    this.pausaLarga = false;
    // Datos
    this.vivo = crearVivo();
    this.historial = new Historial();
    this.anillos = new Anillos();
    this.nube = new Map();           // mint → {cand, ent, w, redes, tGen, origen, simbolo, tVisto}
    this.universo = [];              // contratos de los candidatos, en su orden
    this.seguidasMeta = new Map();   // ★ fuera del universo (de /api/seguidas)
    this.extras = new Map();         // monedas abiertas desde el buscador → hora en que se dejaron de mirar
    this.shield = new Map();         // mint → {t, graves}
    this.honeypot = new Map();
    this.v3 = new Map();             // mint → {dato, t} (priceChange24h de price v3)
    this.velas1m = new Map();        // mint → {t, puntos, sigma_h, error}
    this.velas15 = new Map();        // mint → {t, puntos, error}
    this.pool = new Map();           // mint → {t, datos}
    this.cot = new Map();            // mint → {r, m, app, t, ruta, venta_ok, error, turno}
    this.pools = new Map();          // mint → pool (pairAddress), solo si se conoce (poolConocido)
    this.precioLista = new Map();    // mint → precio de la lista de la nube (candidato): la referencia del precio desviado
    this.fotos5 = new Map();         // mint → [{t, stats}] (stats5m, 35 min en RAM)
    this.fotos1h = new Map();        // mint → [{t, stats}] (stats1h, 12 h; también en IndexedDB)
    this.fotosPendientes = [];       // fotos de stats1h que aún no se escribieron en IndexedDB
    this.idbLeidos = new Set();
    this.tVelasEstrella = new Map();
    // Veredictos del dispositivo (para priorizar, verificar y avisar)
    this.si = [];
    this.presi = [];
    this.noNo = [];
    this.salidas = new Map();
    this.tVeredictos = -Infinity;
    this.est = new Map();            // histéresis de las ★ (avisos)
    this.siAvisados = new Set();
    this.ultimoIdAlerta = 0;
    // Lo que dice app.js
    this.m = {};
    this.perfilActual = perfilValido(null);
    this.visiblesLista = [];
    this.restoLista = [];
    this.fichaC = null;
    this.fichaOpciones = {};
    this.lapsoSel = 'm5';
    this.tCotFicha = null;
    // Conexión y ritmos
    this.conectado = false;
    this.conexion = null;
    this.oyentes = [];
    this.tInteraccion = this.ahoraMs() / 1000;
    this.ritmoVisto = 'activo';
    this.fallosPrecio = 0;
    this.modoPrecio = null;          // el modo de Jupiter en la última vuelta del precio
    this.tPrecioOk = null;
    this.tInicioPrecio = null;
    this.tRespuestaPrecio = null;
    this.cli = null;
    // ?medir=1
    this.medidas_ = { f1: [], f2: [], f3: [], f4: [], f5: [], f7: { n: 0, q: 0 }, f8: { edades: [], n: 0, q: 0 }, cobertura: null, jup_min: [] };
    // Directo (Jupiter) y demo
    this.directo = new Directo({
      fetch: (url, o) => this.fetch(url, o),
      ahora: () => this.ahora(),
      temporizador: { setTimeout: this.st, clearTimeout: this.ct },
      almacen: this.almacen,
      capacidades: () => this.capacidades,
      enLinea: () => this.enLinea(),
      alSlot: (s, tObs) => observarSlot(this.vivo, s, tObs),
    });
    this.demoEstado = null;
    this.demoGuion = null;
    this.demoFactores = new Map();
    this.demoUltimosPrecios = null;
    this.demoSesion = 0;
    if (this.cripto && typeof this.cripto.enlazar === 'function') {
      this.cripto.enlazar({
        ahora: () => this.ahora(), ahoraMs: () => this.ahoraMs(), temporizador: { setTimeout: this.st, clearTimeout: this.ct },
        almacen: this.almacen, capacidades: () => this.capacidades, cadencias: () => this.cadencias,
        ritmo: () => this.ritmo(), oculta: () => this.oculta(), fetch: (url, o) => this.fetch(url, o),
      });
    }
  }

  // ---------------------------------------------------------------- reloj y entorno
  ahora() {
    return this.ahoraMs() / 1000 + this.desfase;
  }

  msDe(tServidor) {
    return (tServidor - this.desfase) * 1000;
  }

  parametro(nombre) {
    try {
      return new URLSearchParams(this.ven?.location?.search ?? '').get(nombre);
    } catch {
      return null;
    }
  }

  oculta() {
    try {
      return Boolean(this.doc && this.doc.hidden);
    } catch {
      return false;
    }
  }

  enLinea() {
    try {
      const nav = this.ven?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
      return nav ? nav.onLine !== false : true;
    } catch {
      return true;
    }
  }

  ritmo() {
    if (this.demo) return 'activo';
    const sinTocar = this.ahoraMs() / 1000 - this.tInteraccion;
    const pausaS = (this.pausaLarga ? this.cadencias.pausa_larga_min : this.cadencias.pausa_min) * 60;
    if (sinTocar >= pausaS) return 'pausa';
    if (sinTocar >= REPOSO_S) return 'reposo';
    return 'activo';
  }

  puedeRed() {
    return this.conectado && !this.demo && !this.oculta() && this.ritmo() !== 'pausa';
  }

  reportar(e) {
    try {
      if (typeof reportError === 'function') reportError(e);
      else this.consola?.error?.(e);
    } catch { /* nada */ }
  }

  emitir(nombre, datos) {
    const f = this.m[nombre];
    if (typeof f !== 'function') return;
    try {
      f(datos);
    } catch (e) {
      this.reportar(e);   // el fallo de un manejador de app.js no rompe el transporte
    }
  }

  fijar(estado) {
    if (estado === this.conexion) return;
    this.conexion = estado;
    if (this.conectado) this.emitir('conexion', estado);
  }

  idCliente() {
    if (this.cli) return this.cli;
    const guardado = this.almacen.leerSesion(CLAVE_CLI);
    if (guardado && /^[A-Za-z0-9]{10}$/.test(guardado)) return (this.cli = guardado);
    this.cli = azar(10);
    this.almacen.escribirSesion(CLAVE_CLI, this.cli);
    return this.cli;
  }

  // ---------------------------------------------------------------- peticiones a la API de Radar
  // fetch con tiempo límite y la señal de app.js. → {status (0 sin red), datos, r}. Lanza AbortError si app.js
  // abortó.
  async pedirJson(url, { senal = null, tiempoMs = 10000, cabeceras = null } = {}) {
    if (senal?.aborted) throw errorAbortado();
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const abortar = () => { try { ctl?.abort(); } catch { /* nada */ } };
    senal?.addEventListener?.('abort', abortar, { once: true });
    const timer = this.st(abortar, tiempoMs);
    try {
      const opciones = { cache: 'no-store', signal: ctl?.signal };
      if (cabeceras) opciones.headers = cabeceras;
      const r = await this.fetch(url, opciones);
      let datos = null;
      if (r.status !== 304 && r.status !== 204) {
        try {
          datos = await r.json();
        } catch {
          datos = null;
        }
      }
      return { status: r.status, datos, r };
    } catch {
      if (senal?.aborted) throw errorAbortado();
      return { status: 0, datos: null, r: null };
    } finally {
      this.ct(timer);
      senal?.removeEventListener?.('abort', abortar);
    }
  }

  // Límites de la nube (§2.2, «Errores»). El 429 del WAF de Vercel (no es JSON) frena todas las peticiones a la nube
  // 60 s. Un 503 con Retry-After frena solo la ruta que lo dio (`clave`): el de una búsqueda o el de las extras no
  // paran el precio de la lista, /api/estado ni la verificación de venta. Claves: estado, precios (la lista canónica),
  // precios_extras, venta, seguidas, moneda, velas_1m, velas_15m, pool y buscar.
  anotarLimite(r, clave) {
    if (!r) return;
    if (r.status === 429) this.limiteRadarHasta = this.ahora() + 60;
    else if (r.status === 503 && clave) {
      let s = 20;
      try {
        const x = Number(r.r?.headers?.get('Retry-After'));
        if (Number.isFinite(x) && x > 0) s = Math.min(x, 300);
      } catch { /* nada */ }
      this.limitesRuta.set(clave, this.ahora() + s);
    }
  }

  /** Hasta cuándo no se pide `clave` a la nube: el 429 del WAF (todas) o el 503 de esa ruta. */
  limiteHasta(clave) {
    const ruta = this.limitesRuta.get(clave);
    return Math.max(this.limiteRadarHasta, num(ruta) ? ruta : 0);
  }

  limitado(clave) {
    return this.ahora() < this.limiteHasta(clave);
  }

  // El error de una petición que no sale por el límite: «límite de Radar» (429 del WAF) o el 503 de la ruta.
  errorLimite(clave) {
    const ahora = this.ahora();
    if (ahora < this.limiteRadarHasta) return new ErrorFuente(429, 'límite de Radar');
    return new ErrorFuente(503, `sin datos, reintenta en ${Math.max(1, Math.ceil(this.limiteHasta(clave) - ahora))} s`);
  }

  // ---------------------------------------------------------------- /api/hora (§2.13)
  iniciarHora() {
    if (this.horaIniciada || this.demo) return;
    this.horaIniciada = true;
    (async () => {
      for (let i = 0; i < 3; i++) {
        await this.muestraHora(true);
        if (i < 2) await new Promise((r) => this.st(r, 300));
      }
    })().catch((e) => this.reportar(e));
  }

  async muestraHora(inicial) {
    const t0 = this.ahoraMs();
    const r = await this.pedirJson('/api/hora', { tiempoMs: 5000 });
    const t1 = this.ahoraMs();
    if (r.status !== 200 || !num(r.datos?.ahora)) return false;
    const rtt = (t1 - t0) / 1000;
    const desfase = r.datos.ahora + rtt / 2 - t1 / 1000;
    if (this.rttMejor === null || rtt <= this.rttMejor || (!inicial && rtt <= Math.max(0.3, 2 * this.rttMejor))) {
      this.desfase = desfase;
      this.rttMejor = this.rttMejor === null ? rtt : Math.min(this.rttMejor, rtt);
    }
    this.tHora = this.ahora();
    return true;
  }

  async tareaHora() {
    if (this.puedeRed()) await this.muestraHora(false);
    if (this.conectado) this.plan.poner('hora', this.ahoraMs() + HORA_S * 1000, () => this.tareaHora(), 8);
  }

  // ---------------------------------------------------------------- version.json (§7.4)
  /** version.json (sin caché). Dos llamadas en menos de 5 s comparten la misma petición. → datos o null. */
  leerVersion({ forzar = false } = {}) {
    if (this.demo) return Promise.resolve(null);
    const ahora = this.ahora();
    if (this.pVersion && (!forzar || (this.tVersion !== null && ahora - this.tVersion < 5))) return this.pVersion;
    this.tVersion = ahora;
    this.pVersion = (async () => {
      const r = await this.pedirJson('/version.json', { tiempoMs: 8000 });
      if (r.status === 200 && esObj(r.datos)) {
        this.aplicarVersion(r.datos);
        return r.datos;
      }
      return null;
    })();
    const p = this.pVersion;
    p.finally(() => { this.st(() => { if (this.pVersion === p) this.pVersion = null; }, 5000); });
    return p;
  }

  /** Aplica cadencias y capacidades de un version.json (también si lo leyó app.js) en el acto, sin recargar. */
  aplicarVersion(datos) {
    if (!esObj(datos)) return;
    this.versionDatos = datos;
    const cad = { ...CADENCIAS };
    if (esObj(datos.cadencias)) {
      for (const [k, v] of Object.entries(datos.cadencias)) if (k in CADENCIAS && num(v) && v > 0 && v <= 86400) cad[k] = v;
    }
    const cap = { ...CAPACIDADES };
    if (esObj(datos.capacidades)) {
      for (const [k, v] of Object.entries(datos.capacidades)) {
        if (k === 'jup_base' && (v === 'lite' || v === 'api')) cap[k] = v;
        else if (k in CAPACIDADES && typeof v === 'boolean') cap[k] = v;
      }
    }
    const cambio = JSON.stringify(cad) !== JSON.stringify(this.cadencias);
    this.cadencias = cad;
    this.capacidades = cap;
    if (cambio && this.conectado) this.reprogramarTodo();
    if (this.conectado) this.emitir('version', datos);
  }

  async tareaVersion() {
    if (this.puedeRed()) await this.leerVersion({ forzar: true });
    if (this.conectado) this.plan.poner('version', this.ahoraMs() + this.cadencias.version_s * 1000, () => this.tareaVersion(), 8);
  }

  // ---------------------------------------------------------------- /api/estado
  cargarEstado() {
    const p = this.cola.then(() => this.cargarEstadoInterno());
    this.cola = p.then(() => undefined, () => undefined);
    return p;
  }

  async cargarEstadoInterno() {
    if (this.demo) return this.estadoDemo();
    this.iniciarHora();
    if (!this.versionPedida) {
      this.versionPedida = true;          // al abrir; después, la tarea de cada version_s y §7.8
      this.leerVersion().catch(() => null);
    }
    if (this.pendiente) {
      const r = this.pendiente;
      this.pendiente = null;
      return { tipo: r.tipo, estado: this.estadoMezclado(r.estado) };
    }
    const r = await this.pedirEstado();
    if (r.tipo === 'nuevo' || r.tipo === 'copia') {
      this.pendiente = null;
      return { tipo: r.tipo, estado: this.estadoMezclado(r.estado) };
    }
    return r;
  }

  // Pide /api/estado con If-None-Match y procesa la respuesta. → {tipo, estado?}.
  async pedirEstado() {
    const cabeceras = this.etag ? { 'If-None-Match': this.etag } : null;
    this.tPedidoEstado = this.ahora();
    const r = await this.pedirJson('/api/estado', { cabeceras, tiempoMs: 12000 });
    const ahora = this.ahora();
    if (r.status === 304) {
      this.estadoBien();
      return { tipo: 'igual' };
    }
    if (r.status !== 200) {
      this.anotarLimite(r, 'estado');
      this.estadoMal();
      return { tipo: 'error' };
    }
    const estado = r.datos;
    let copia = false;
    try {
      copia = r.r?.headers?.get('X-Radar-Copia') === '1';
    } catch { /* nada */ }
    if (copia) {
      // No se guarda su ETag (y se olvida el anterior): un 304 haría pasar la copia por vigente.
      this.etag = null;
      this.copiaActiva = true;
      this.fallosEstado++;
      this.fijar(this.enLinea() ? 'reconectando' : 'copia');
      if (esObj(estado)) this.procesarEstado(estado, ahora, true);
      return { tipo: 'copia', estado: esObj(estado) ? estado : {} };
    }
    if (!esObj(estado) || estado.generado === null || estado.generado === undefined) {
      this.estadoBien();
      return { tipo: 'vacio', estado: esObj(estado) ? estado : {} };
    }
    let etag = null;
    try {
      etag = r.r?.headers?.get('ETag') || null;
    } catch { /* nada */ }
    this.etag = etag;
    this.estadoBien();
    this.procesarEstado(estado, ahora, false);
    return { tipo: 'nuevo', estado };
  }

  estadoBien() {
    this.fallosEstado = 0;
    this.copiaActiva = false;
    if (this.ritmo() !== 'pausa') this.fijar('vivo');
  }

  estadoMal() {
    this.fallosEstado++;
    if (this.copiaActiva) this.fijar('copia');
    else this.fijar(this.fallosEstado >= FALLOS_SIN_CONEXION || !this.enLinea() ? 'sin_conexion' : 'reconectando');
  }

  procesarEstado(estado, ahora, esCopia) {
    this.estadoCrudo = estado;
    if (num(estado.generado)) this.generado = estado.generado;
    this.cfg = esObj(estado.decision) ? estado.decision : CONFIG_POR_DEFECTO;
    const so = estado.sol_usd;
    if (esObj(so) && num(so.p) && so.p > 0 && num(so.t) && (!this.vivo.sol || so.t > this.vivo.sol[1])) {
      this.vivo.sol = [so.p, so.t, num(so.c24) ? so.c24 : (this.vivo.sol?.[2] ?? null)];
    }
    if (esObj(estado.fuentes_vivo)) this.fuentesNube = estado.fuentes_vivo;
    const tGen = num(estado.generado) ? estado.generado : ahora;
    const nuevos = [];
    const lista = [];
    for (const c of arr(estado.candidatos)) {
      if (!esObj(c) || !esMint(c.contrato) || lista.includes(c.contrato)) continue;
      lista.push(c.contrato);
      this.registrarNube(c, 'estado', tGen, ahora);
      if (!this.idbLeidos.has(c.contrato)) nuevos.push(c.contrato);
      if (!esCopia && num(c.ent?.t_act)) this.anotar('f4', ahora - c.ent.t_act);
    }
    this.universo = lista;
    for (const c of this.seguidasLista()) if (!this.idbLeidos.has(c)) nuevos.push(c);
    if (nuevos.length) this.cargarSeries(nuevos);
    this.calcularVeredictos(ahora, true);
    if (this.conectado && !esCopia) {
      if (!this.holaDado) this.darHola();
      this.emitirActividad(lista, ahora);
      this.emitirVentanas(null, ahora);
      this.revisarAvisos(ahora);
    }
  }

  darHola() {
    this.holaDado = true;
    this.emitir('hola', {
      v: 2, ahora: this.ahora(), ronda: this.generado, etag: this.etag, sse_activas: 0,
      cadencia: { precios_s: this.cadencias.precios_s, actividad_s: this.cadenciaEstado(), modo: this.modo() },
    });
  }

  // Guarda lo que manda la nube de una moneda (candidato de /api/estado o /api/seguidas, o la moneda de /api/moneda).
  registrarNube(cand, origen, tGen, ahora) {
    const mint = cand.contrato;
    const ent = esObj(cand.ent) ? cand.ent : null;
    const previo = this.nube.get(mint);
    // La ficha (/api/moneda, CDN de 30 s) no pisa un ent más nuevo del universo.
    const masViejo = previo && ent && num(previo.ent?.t_act) && num(ent.t_act) && ent.t_act < previo.ent.t_act;
    if (!masViejo) {
      this.nube.set(mint, {
        cand, ent, w: esObj(cand.w) ? cand.w : (previo?.w ?? null), redes: esObj(cand.redes) ? cand.redes : (previo?.redes ?? null),
        tGen, origen, simbolo: typeof cand.simbolo === 'string' ? cand.simbolo : (previo?.simbolo ?? null), tVisto: ahora,
      });
    } else {
      previo.tVisto = ahora;
    }
    if (poolConocido(mint, cand.pool)) this.pools.set(mint, cand.pool);
    if (num(cand.precio) && cand.precio > 0) this.precioLista.set(mint, cand.precio);
    if (!ent || masViejo) return;
    if (num(ent.precio) && ent.precio > 0 && num(ent.t_precio) && this.precioFiable(mint, ent.precio)) {
      this.vivo.jup[mint] = { precio: ent.precio, t_precio: ent.t_precio };
      this.historial.agregar(mint, ent.t_precio, ent.precio);
    }
    if (num(ent.t_shield)) {
      const s = this.shield.get(mint);
      if (!s || ent.t_shield > s.t) this.shield.set(mint, { t: ent.t_shield, graves: arr(ent.shield_graves).filter((x) => typeof x === 'string') });
    }
    if (ent.honeypot === 'yes' || ent.honeypot === 'no') this.honeypot.set(mint, ent.honeypot);
    const w = esObj(cand.w) ? cand.w : null;
    if (w && esObj(w.m5) && w.m5.f === 'jup') this.agregarFoto(mint, w.m5, false);
    if (w && esObj(w.h1) && w.h1.f === 'jup') this.agregarFoto(mint, w.h1, true);
  }

  /** ¿Es creíble este precio de la moneda? No, si se aparta más de 100× del de la lista de la nube (DESVIO_MAX). Sin
   *  precio de la lista, sí. */
  precioFiable(mint, p) {
    return fiableVs(p, this.precioLista.get(mint) ?? null);
  }

  // Una foto de stats5m (cada /api/estado nuevo, como mucho una por minuto, 35 min) o de stats1h (una por hora, 12 h,
  // también en IndexedDB), sacada del bloque de Jupiter de `w` (§3.4, suma de fotos).
  agregarFoto(mint, b, horaria) {
    if (!num(b.t)) return;
    const stats = { buyVolume: b.vc, sellVolume: b.vv, numBuys: b.nc, numSells: b.nv };
    const mapa = horaria ? this.fotos1h : this.fotos5;
    const lista = mapa.get(mint) || [];
    const ultima = lista[lista.length - 1];
    if (ultima && b.t - ultima.t < (horaria ? 3600 - 120 : 60)) return;
    lista.push({ t: b.t, stats });
    const limite = b.t - (horaria ? FOTOS1H_S : FOTOS5_S);
    while (lista.length && lista[0].t < limite) lista.shift();
    mapa.set(mint, lista);
    if (horaria) this.fotosPendientes.push({ c: mint, t: b.t, stats });
  }

  /** El estado tal como lo recibe app.js: ents mezclados con el buffer, la venta y Shield; spark del buffer; w
   *  mezclado; ★ y alertas del dispositivo. */
  estadoMezclado(estado) {
    const ahora = this.ahora();
    const e = { ...estado };
    const enUniverso = new Set();
    e.candidatos = arr(estado.candidatos).filter((c) => esObj(c) && esMint(c.contrato)).map((c) => {
      enUniverso.add(c.contrato);
      return this.candidatoMezclado(c, ahora);
    });
    const seg = this.seguidasLista();
    e.seguidas = seg;
    e.seguidas_meta = seg.filter((c) => !enUniverso.has(c) && this.seguidasMeta.has(c))
      .map((c) => this.candidatoMezclado(this.seguidasMeta.get(c), ahora));
    e.alertas = [...this.almacen.alertas(), ...arr(estado.alertas)];
    e.publico = true;
    return e;
  }

  candidatoMezclado(c, ahora) {
    const mint = c.contrato;
    const redes = esObj(c.redes) ? c.redes : construirRedes({ mint, simbolo: c.simbolo });
    const ent = this.entMezclado(mint, ahora);
    return { ...c, ent, spark: this.historial.spark(mint, ahora), w: this.wDe(mint, ahora, ent), redes };
  }

  redesDe(mint) {
    const n = this.nube.get(mint) || this.seguidasMeta.get(mint);
    return esObj(n?.redes) ? n.redes : construirRedes({ mint, simbolo: n?.simbolo ?? null });
  }

  // ---------------------------------------------------------------- mezcla del ent (§3.5)
  /** El ent de una moneda como lo ve el dispositivo: el de la nube con el precio más nuevo (price v3 directo o de
   *  respaldo mientras tenga ≤ 30 s), c_m5/c_h1/hist/sigma_h del buffer, Shield y venta más nuevos y el honeypot de la
   *  ficha. */
  entMezclado(mint, ahora) {
    const n = this.nube.get(mint) || (this.seguidasMeta.has(mint) ? { ent: this.seguidasMeta.get(mint).ent } : null);
    let ent;
    try {
      ent = n && esObj(n.ent) ? structuredClone(n.ent) : entVacio(mint);
    } catch {
      ent = entVacio(mint);
    }
    ent.contrato = mint;
    if (!esObj(ent.hist)) ent.hist = { m5: null, h1: null, h6: null, h24: null };
    let el = null;
    try {
      el = elegirPrecio(this.vivo, mint, ahora);
    } catch {
      el = null;
    }
    if (el) {
      ent.precio = el[0];
      ent.t_precio = el[1];
    }
    // Precio desviado: si el que queda (el de la nube, cuando no hay otro) se aparta más de 100× del de la lista, llegó
    // roto. Queda el de la lista sin hora (la moneda pasa a «Sin datos» por la edad), y los cambios y la historia de la
    // nube, que salieron de ese precio, se cambian por los de la lista (como sanearPrecio de la v3).
    const ref = this.precioLista.get(mint);
    if (num(ent.precio) && ent.precio > 0 && !fiableVs(ent.precio, ref)) {
      const cand = n?.cand ?? this.seguidasMeta.get(mint) ?? null;
      ent.precio = ref;
      ent.t_precio = null;
      for (const [k, kc] of CAMBIOS_LISTA) ent[k] = num(cand?.[kc]) ? cand[kc] : null;
      for (const k of ['m5', 'h1', 'h6', 'h24']) if (num(ent.hist[k]) && !fiableVs(ent.hist[k], ref)) ent.hist[k] = null;
    }
    const p = num(ent.precio) && ent.precio > 0 ? ent.precio : null;
    const p5 = this.historial.puntoHace(mint, 300, ahora)?.[1] ?? null;
    const p1 = this.historial.puntoHace(mint, 3600, ahora)?.[1] ?? null;
    if (p !== null && p5) {
      ent.c_m5 = (p / p5 - 1) * 100;
      ent.hist.m5 = p5;
    } else {
      ent.hist.m5 = null;
    }
    if (p !== null && p1) {
      ent.c_h1 = (p / p1 - 1) * 100;
      ent.hist.h1 = p1;
    } else {
      ent.hist.h1 = null;
    }
    const sigma = this.historial.sigmaH(mint, ahora);
    const v1 = this.velas1m.get(mint);
    if (sigma !== null) {
      ent.sigma_h = sigma;
      ent.sigma_fuente = 'buffer';
    } else if (v1 && num(v1.sigma_h) && ahora - v1.t <= 3600) {
      ent.sigma_h = v1.sigma_h;
      ent.sigma_fuente = 'velas';
    } else {
      ent.sigma_h = null;
      ent.sigma_fuente = null;
    }
    const s = this.shield.get(mint);
    if (s && (!num(ent.t_shield) || s.t > ent.t_shield)) {
      ent.t_shield = s.t;
      ent.shield_graves = [...s.graves];
    }
    const v = this.directo.verificador.venta(mint);
    if (v && (!esObj(ent.venta) || !num(ent.venta.t) || v.t >= ent.venta.t)) ent.venta = v;
    else if (!esObj(ent.venta)) ent.venta = { ...VENTA_VACIA };
    const h = this.honeypot.get(mint);
    if (h) ent.honeypot = h;
    const c = this.cot.get(mint);
    ent.cot = c && num(c.r) ? { r: c.r, m: c.m, app: c.app, t: c.t } : null;
    if (num(ent.edad_h) && n && num(n.tGen)) ent.edad_h += Math.max(0, ahora - n.tGen) / 3600;
    return ent;
  }

  // ---------------------------------------------------------------- lapsos (§3.3–§3.5)
  partesW(mint, ahora, ent) {
    const n = this.nube.get(mint) || this.seguidasMeta.get(mint) || null;
    const partes = [];
    if (esObj(n?.w)) partes.push(n.w);
    const edadH = num(ent.edad_h) ? ent.edad_h : null;
    partes.push(deBuffer(this.historial, this.anillos, mint, ent.precio, ahora, edadH));
    const fotos = {};
    const f5 = this.fotos5.get(mint) || [], f1 = this.fotos1h.get(mint) || [];
    for (const [l, lista] of [['m15', f5], ['m30', f5], ['h4', f1], ['h12', f1]]) {
      const b = deFotos(lista, l, ahora);
      if (b) fotos[l] = b;
    }
    partes.push(fotos);
    const v3 = this.v3.get(mint);
    if (v3) partes.push(dePrecioV3(v3.dato, v3.t));
    return partes;
  }

  /** El `w` de una moneda: el de la ficha (con pool, operaciones y velas) si es la de la ficha; si no, el de la
   *  lista, donde 4h, 12h y 7d sin historia dicen «abre la ficha». En los lapsos más largos que la vida de la moneda
   *  (regla 4 de §3.5), la lista dice «no existía» y la ficha, en todos, el mismo cambio desde que nació. */
  wDe(mint, ahora, ent = null) {
    try {
      ent = ent || this.entMezclado(mint, ahora);
      const partes = this.partesW(mint, ahora, ent);
      const edadH = num(ent.edad_h) ? ent.edad_h : null;
      const enFicha = mint === this.fichaC;
      if (enFicha) {
        const pool = this.pool.get(mint)?.datos;
        if (esObj(pool?.w)) partes.push(pool.w);
        if (esObj(pool?.trades?.m1)) partes.push({ m1: pool.trades.m1 });
        for (const v of [this.velas1m.get(mint), this.velas15.get(mint)]) if (v) partes.push(deVelas(v.puntos, ent.precio, ahora, edadH));
        const limite = {};
        const conLimite = (x) => /límite/i.test(String(x?.causa ?? ''));
        if (conLimite(pool?.error)) for (const l of ['m15', 'm30']) limite[l] = this.bloqueMotivo('limite');
        if (conLimite(this.velas15.get(mint)?.error)) for (const l of SOLO_FICHA) limite[l] = this.bloqueMotivo('limite');
        partes.push(limite);
      } else {
        const ficha = {};
        for (const l of SOLO_FICHA) if (!(edadH !== null && edadH * 3600 < SEGUNDOS[l])) ficha[l] = this.bloqueMotivo('ficha');
        partes.push(ficha);
      }
      const w = completar(mezclar(...partes), 'sin_fuente');
      return aplicarEdad(w, edadH, enFicha ? 'ficha' : 'lista', enFicha ? desdeQueNacio(partes, edadH) : null);
    } catch {
      return completar({}, 'sin_fuente');
    }
  }

  bloqueMotivo(motivo) {
    const b = bloqueVacio();
    b.motivo = motivo;
    return b;
  }

  // ---------------------------------------------------------------- veredictos del dispositivo
  rastreados() {
    const s = new Set(this.universo);
    for (const c of this.seguidasLista()) s.add(c);
    if (this.fichaC) s.add(this.fichaC);
    for (const c of this.extras.keys()) s.add(c);
    return [...s];
  }

  solUsd() {
    return this.vivo.sol && num(this.vivo.sol[0]) ? this.vivo.sol[0] : null;
  }

  /** SÍ, pre-SÍ y «no es NO» con el perfil del dispositivo (para el orden de ids, la verificación y /api/estado a
   *  15 s). Pre-SÍ: daría SÍ con la venta verificada (y Shield, si falta), como en §3.4 de la v2. */
  calcularVeredictos(ahora, forzar = false) {
    if (!forzar && ahora - this.tVeredictos < 4) return;
    this.tVeredictos = ahora;
    const { m, app } = this.perfilActual;
    const S = this.solUsd();
    const si = [], presi = [], noNo = [];
    for (const mint of this.rastreados()) {
      if (!this.nube.has(mint) && !this.seguidasMeta.has(mint)) continue;
      const ent = this.entMezclado(mint, ahora);
      const sal = decidir(ent, m, app, S, ahora, this.cfg);
      this.salidas.set(mint, sal);
      if (sal.veredicto === 'si') si.push(mint);
      else if (sal.veredicto !== 'no') {
        const copia = { ...ent, venta: { ok: true, t: ahora, r: null, m, app, fallos: 0, trampa: false } };
        if (!num(copia.t_shield)) copia.t_shield = ahora;
        if (decidir(copia, m, app, S, ahora, this.cfg).veredicto === 'si') presi.push(mint);
      }
      if (sal.veredicto !== 'no') noNo.push(mint);
    }
    const antes = this.si.length + this.presi.length > 0;
    this.si = si;
    this.presi = presi;
    this.noNo = noNo;
    if (this.conectado && antes !== (si.length + presi.length > 0)) this.programarEstado();
  }

  // ---------------------------------------------------------------- avisos de las ★ (§6.9)
  revisarAvisos(ahora) {
    const seg = this.seguidasLista();
    if (!seg.length) return;
    const { m, app } = this.perfilActual;
    const u = esObj(this.cfg?.umbrales) ? this.cfg.umbrales : CONFIG_POR_DEFECTO.umbrales;
    for (const mint of seg) {
      const sal = this.salidas.get(mint);
      if (!sal) continue;
      const est = estabilizar(this.est.get(mint), sal.veredicto, ahora, true, this.cfg);
      this.est.set(mint, est);
      if (est.mostrado === 'si') {
        if (!this.siAvisados.has(mint)) {
          this.siAvisados.add(mint);
          const e = sal.E, p5 = sal.p5?.h1;
          if (num(e) && num(p5) && this.almacen.puedeAvisar(`si:${mint}`, ahora)) {
            this.alerta('seguida', `SÍ: ${this.simbolo(mint)}`,
              `Con ${fmtUsd(m)} en ${NOMBRE_APP[app]} necesita ${fmtPct(e * 100)}. Peor caso 1 de 20 (1 h): ${fmtUsd(p5, true)}. No es consejo.`,
              'aviso', mint, { m, app });
          }
        }
      } else {
        this.siAvisados.delete(mint);
      }
    }
    this.revisarDesplomes(ahora, seg, u);
  }

  revisarDesplomes(ahora, seg, u) {
    for (const mint of seg) {
      const ent = this.entMezclado(mint, ahora);
      let c = null, ventana = null;
      if (num(ent.c_m5) && num(u.desplome_m5) && ent.c_m5 <= u.desplome_m5) [c, ventana] = [ent.c_m5, '5 min'];
      else if (num(ent.c_h1) && num(u.desplome_h1) && ent.c_h1 <= u.desplome_h1) [c, ventana] = [ent.c_h1, '1 h'];
      if (c !== null && this.almacen.puedeAvisar(`cae:${mint}`, ahora)) {
        this.alerta('riesgo', `${this.simbolo(mint)} se desploma`, `${fmtPct(c)} en ${ventana}`, 'riesgo', mint);
      }
    }
  }

  simbolo(mint) {
    const s = this.nube.get(mint)?.simbolo ?? this.seguidasMeta.get(mint)?.simbolo;
    return typeof s === 'string' && s ? s : `${mint.slice(0, 4)}…${mint.slice(-4)}`;
  }

  alerta(tipo, titulo, texto, nivel, activo, extra = {}) {
    const id = Math.max(Math.floor(this.ahoraMs()), this.ultimoIdAlerta + 1);
    this.ultimoIdAlerta = id;
    const t = this.ahora();
    const a = { id, t: r1(t), fecha: fechaCR(t), nivel, tipo, titulo, texto, activo, ...extra };
    this.almacen.guardarAlerta(a);
    this.emitir('alerta', a);
  }

  // ---------------------------------------------------------------- eventos
  emitirActividad(mints, ahora = this.ahora()) {
    if (!this.conectado) return;
    const m = {};
    for (const mint of mints) {
      if (!this.nube.has(mint) && !this.seguidasMeta.has(mint)) continue;
      const ent = this.entMezclado(mint, ahora);
      delete ent.precio;
      delete ent.t_precio;
      delete ent.contrato;
      m[mint] = ent;
    }
    if (Object.keys(m).length) this.emitir('actividad', { ahora, m });
  }

  emitirVentanas(mints, ahora = this.ahora()) {
    if (!this.conectado) return;
    const m = {};
    for (const mint of mints || this.rastreados()) {
      if (!this.nube.has(mint) && !this.seguidasMeta.has(mint)) continue;
      m[mint] = this.wDe(mint, ahora);
    }
    if (Object.keys(m).length) this.emitir('ventanas', { ahora, m });
  }

  // `precios`: [precio, t_precio, fuente, c_m5, c_h1, c_m1, c_m15, c_m30] de todas las monedas seguidas; los cambios
  // salen del buffer (null si no hay).
  emitirPrecios(ahora) {
    if (!this.conectado) return;
    const m = {};
    for (const mint of this.rastreados()) {
      let el = null;
      try {
        el = elegirPrecio(this.vivo, mint, ahora);
      } catch {
        el = null;
      }
      if (!el) continue;
      m[mint] = [el[0], el[1], el[2], ...this.cambiosBuffer(mint, el[0], ahora)];
    }
    const sol = this.vivo.sol ? [this.vivo.sol[0], this.vivo.sol[1]] : null;
    this.emitir('precios', { ahora, sol, m });
  }

  /** Las posiciones 3 a 7 de la tupla de `precios`: [c_m5, c_h1, c_m1, c_m15, c_m30] del precio p contra el buffer
   *  (15 y 30 min también del anillo de 1 min); null si el buffer no llega tan atrás. */
  cambiosBuffer(mint, p, ahora) {
    const cambio = (s, anillo) => {
      if (!num(p) || p <= 0) return null;
      let ref = this.historial.puntoHace(mint, s, ahora)?.[1] ?? null;
      if (!ref && anillo) ref = this.anillos.precioEn(mint, ahora - s, 'm1', s).p;
      return ref ? rPct((p / ref - 1) * 100) : null;
    };
    return [cambio(300), cambio(3600), cambio(60), cambio(900, true), cambio(1800, true)];
  }

  emitirFuentes() {
    const ahora = this.ahora();
    const j = this.directo.resumen();
    const F = this.fuentesNube;
    const corre = esObj(F) && num(F.ahora) ? Math.max(0, ahora - F.ahora) : 0;
    const mover = (o) => (esObj(o) ? { ...o, edad_s: num(o.edad_s) ? r1(o.edad_s + corre) : null,
      pausa_s: num(o.pausa_s) ? Math.max(0, Math.ceil(o.pausa_s - corre)) : 0 } : undefined);
    const datos = {
      ahora,
      jup: {
        edad_s: num(this.tRespuestaPrecio) ? r1(Math.max(0, ahora - this.tRespuestaPrecio)) : null,
        cada_s: this.cadenciaPrecio(), llamadas_10s: j.llamadas_10s, restantes: j.restantes, pausa_s: j.pausa_s,
        fallos: this.fallosPrecio, modo: this.demo ? 'demo' : j.modo, vuelve_s: j.vuelve_s, base: j.base,
      },
      dex: mover(F?.dex), gt: mover(F?.gt), x: esObj(F?.x) ? mover(F.x) : { edad_s: null },
      nube: { edad_s: num(this.estadoCrudo?.publicado) ? r1(Math.max(0, ahora - this.estadoCrudo.publicado)) : null },
      bin: this.cripto ? this.cripto.resumen() : null,
    };
    this.emitir('fuentes', datos);
  }

  // ---------------------------------------------------------------- conexión
  conectar(manejadores, perfil) {
    if (this.conectado) this.cerrar();
    this.m = esObj(manejadores) ? manejadores : {};
    this.perfilActual = perfilValido(perfil);
    this.conectado = true;
    this.holaDado = false;
    this.conexion = null;
    queueMicrotask(() => this.abrir());
    return {
      cerrar: () => this.cerrar(),
      perfil: (p) => this.cambiarPerfil(p),
      visibles: (mints, resto) => {
        this.visiblesLista = arr(mints).filter(esMint);
        if (resto !== undefined) this.restoLista = arr(resto).filter(esMint);
      },
      foco: (c, opciones) => this.cambiarFoco(c, opciones),
      lapso: (l) => this.cambiarLapso(l),
    };
  }

  abrir() {
    if (!this.conectado) return;
    const v = this.ven, d = this.doc;
    if (d) this.escuchar(d, 'visibilitychange', () => (this.oculta() ? this.dormir() : this.alVolver()));
    if (v) {
      this.escuchar(v, 'pagehide', () => this.dormir());
      this.escuchar(v, 'pageshow', (ev) => { if (ev?.persisted) this.alVolver(); });
      this.escuchar(v, 'online', () => this.alVolver());
      this.escuchar(v, 'offline', () => { if (!this.copiaActiva) this.fijar('sin_conexion'); });
      for (const tipo of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
        this.escuchar(v, tipo, () => this.toque(), { passive: true });
      }
    }
    if (this.demo) {
      this.fijar('demo');
      this.iniciarDemo();
      return;
    }
    this.fijar(this.copiaActiva ? 'copia' : this.estadoCrudo ? 'vivo' : 'conectando');
    if (this.estadoCrudo && !this.holaDado) this.darHola();
    this.iniciarHora();
    // Con la PWA instalada, una sola vez: que el navegador no borre IndexedDB (§3.6 y §7.6).
    try {
      const instalada = Boolean(v?.matchMedia?.('(display-mode: standalone)')?.matches || v?.navigator?.standalone === true);
      this.almacen.persistir(instalada, v?.navigator?.storage).catch(() => false);
    } catch { /* nada */ }
    // Con el estado recién cargado por app.js, /api/estado sigue la alineación; el precio sale en el acto.
    this.reprogramarTodo(!this.estadoCrudo);
    if (this.puedeRed()) this.plan.poner('precio', this.ahoraMs(), () => this.tareaPrecio(), 0);
  }

  escuchar(objeto, tipo, fn, opciones) {
    try {
      objeto.addEventListener(tipo, fn, opciones);
      this.oyentes.push([objeto, tipo, fn, opciones]);
    } catch { /* nada */ }
  }

  cerrar() {
    this.conectado = false;
    this.plan.parar();
    this.directo.vaciarCola();
    this.demoSesion++;
    for (const [o, tipo, fn, opciones] of this.oyentes) {
      try { o.removeEventListener(tipo, fn, opciones); } catch { /* nada */ }
    }
    this.oyentes = [];
  }

  cambiarPerfil(p) {
    const nuevo = perfilValido(p);
    if (nuevo.m === this.perfilActual.m && nuevo.app === this.perfilActual.app) return;
    this.perfilActual = nuevo;
    this.calcularVeredictos(this.ahora(), true);
    if (this.fichaC && this.puedeRed()) this.plan.poner('cotFicha', this.ahoraMs() + 2000, () => this.tareaCotFicha(), 1);
  }

  cambiarFoco(c, opciones = {}) {
    const nuevo = esMint(c) ? c : null;
    this.fichaOpciones = esObj(opciones) ? opciones : {};
    if (nuevo === this.fichaC) {
      if (nuevo) this.planificarFicha(nuevo, false);
      return;
    }
    const antes = this.fichaC;
    if (antes && !this.universo.includes(antes)) this.extras.set(antes, this.ahora());
    this.fichaC = nuevo;
    this.tCotFicha = null;
    for (const t of ['fichaPool', 'fichaVelas1m', 'fichaVelas15', 'cotFicha']) this.plan.quitar(t);
    if (nuevo) {
      this.extras.delete(nuevo);
      if (!this.universo.includes(nuevo)) this.extras.set(nuevo, Infinity);
      if (!this.idbLeidos.has(nuevo)) this.cargarSeries([nuevo]);
      if (this.puedeRed()) {
        this.plan.antes('precio', 300, () => this.tareaPrecio(), 0);
        this.plan.poner('cotFicha', this.ahoraMs() + 2000, () => this.tareaCotFicha(), 1);
      }
    }
    if (this.conectado) {
      this.programarEstado();
      this.programarVerificar();
    }
  }

  cambiarLapso(l) {
    if (!LAPSOS.includes(l) || l === this.lapsoSel) return;
    this.lapsoSel = l;
    if (this.fichaC && this.puedeRed()) {
      if (l === 'm1') this.plan.antes('fichaPool', 500, () => this.tareaFichaPool(), 5);
      if (LARGOS.has(l)) this.plan.antes('fichaVelas15', 500, () => this.tareaFichaVelas15(), 6);
    }
  }

  // Cualquier toque: si estaba en reposo o en pausa, despierta (§7.8). En la demo no hay ritmos (como en la v2).
  toque() {
    const antes = this.ritmo();
    this.tInteraccion = this.ahoraMs() / 1000;
    if (this.demo) return;
    if (antes !== 'activo') this.alVolver();
    else this.programarRitmo();
  }

  despertar() {
    this.tInteraccion = this.ahoraMs() / 1000;
    this.alVolver();
  }

  configurar({ pausaLarga } = {}) {
    if (typeof pausaLarga === 'boolean') this.pausaLarga = pausaLarga;
    if (this.conectado) this.alVolver();
  }

  dormir() {
    this.plan.parar();
    this.directo.vaciarCola();
    this.guardarSeriesAhora();
    this.cripto?.reprogramar?.();
  }

  /** §7.8: al volver a primer plano, con la red de vuelta o al salir de la pausa, todo en el acto. */
  alVolver() {
    if (!this.conectado || this.oculta()) return;
    if (this.demo) {
      this.iniciarDemo();
      return;
    }
    if (this.ritmo() === 'pausa') {
      this.entrarPausa();
      return;
    }
    if (this.conexion === 'pausa') this.fijar(this.copiaActiva ? 'copia' : this.estadoCrudo ? 'vivo' : 'conectando');
    this.reprogramarTodo(true);
    if (this.tHora === null || this.ahora() - this.tHora > HORA_S) this.plan.poner('hora', this.ahoraMs(), () => this.tareaHora(), 8);
    this.cripto?.reprogramar?.();
  }

  entrarPausa() {
    this.plan.parar();
    this.directo.vaciarCola();
    this.guardarSeriesAhora();
    this.fijar('pausa');
    this.cripto?.reprogramar?.();
  }

  // ---------------------------------------------------------------- planificación
  modo() {
    return this.demo ? 'demo' : this.directo.cupo.modo;
  }

  cadenciaPrecio() {
    const reposo = this.ritmo() === 'reposo';
    const c = this.cadencias;
    if (this.directo.cupo.modo === 'directo') return reposo ? c.precios_reposo_s : c.precios_s;
    return reposo ? RESPALDO_REPOSO_S : c.respaldo_s;
  }

  cadenciaEstado() {
    const c = this.cadencias;
    if (this.ritmo() === 'reposo') return c.estado_reposo_s;
    return this.si.length || this.presi.length || this.fichaC ? c.estado_rapido_s : c.estado_s;
  }

  /** Vuelve a poner todas las tareas (al abrir, al volver, al cambiar las cadencias). `ya`: §7.8, lo urgente ahora. */
  reprogramarTodo(ya = false) {
    if (!this.conectado || this.demo) return;
    if (this.oculta()) return;
    if (this.ritmo() === 'pausa') {
      this.entrarPausa();
      return;
    }
    this.ritmoVisto = this.ritmo();
    const ahoraMs = this.ahoraMs();
    if (this.fichaC && this.ritmoVisto === 'activo' && this.plan.cuando('cotFicha') === null) {
      this.plan.poner('cotFicha', ahoraMs + 2000, () => this.tareaCotFicha(), 1);
    }
    if (ya) {
      this.plan.poner('estado', ahoraMs, () => this.tareaEstado(), 4);
      this.plan.poner('precio', ahoraMs, () => this.tareaPrecio(), 0);
      this.plan.poner('version', ahoraMs + 100, () => this.tareaVersion(), 8);
    } else {
      this.programarEstado(false);
      this.programarPrecio();
      if (this.plan.cuando('version') === null) this.plan.poner('version', ahoraMs + this.cadencias.version_s * 1000, () => this.tareaVersion(), 8);
    }
    this.programarVerificar();
    this.programarSlot();
    this.programarSeguidas(ya);
    this.programarVelasEstrellas();
    if (this.fichaC) this.planificarFicha(this.fichaC, false);
    if (this.plan.cuando('hora') === null) this.plan.poner('hora', ahoraMs + HORA_S * 1000, () => this.tareaHora(), 8);
    this.plan.poner('fuentes', ahoraMs + (ya ? 500 : FUENTES_S * 1000), () => this.tareaFuentes(), 9);
    this.plan.poner('ping', ahoraMs + PING_S * 1000, () => this.tareaPing(), 9);
    if (this.plan.cuando('minuto') === null) this.plan.poner('minuto', ahoraMs + MINUTO_S * 1000, () => this.tareaMinuto(), 8);
    if (this.medir && this.plan.cuando('segundo') === null) this.plan.poner('segundo', ahoraMs + 1000, () => this.tareaSegundo(), 9);
    this.programarRitmo();
  }

  programarRitmo() {
    if (!this.conectado || this.demo) return;
    const pausaS = (this.pausaLarga ? this.cadencias.pausa_larga_min : this.cadencias.pausa_min) * 60;
    const sinTocar = this.ahoraMs() / 1000 - this.tInteraccion;
    const proximo = sinTocar < REPOSO_S ? REPOSO_S : pausaS;
    if (sinTocar >= pausaS) return;
    const cuando = (this.tInteraccion + proximo) * 1000 + 50;
    const ya = this.plan.cuando('ritmo');
    // Con cada toque la hora se corre: basta con que la tarea no llegue antes de tiempo (al llegar, se vuelve a poner).
    if (ya !== null && ya <= cuando && cuando - ya < 5000) return;
    this.plan.poner('ritmo', cuando, () => this.tareaRitmo(), 9);
  }

  tareaRitmo() {
    const r = this.ritmo();
    if (r === this.ritmoVisto) {
      this.programarRitmo();
      return;
    }
    this.ritmoVisto = r;
    if (r === 'pausa') this.entrarPausa();
    else {
      this.reprogramarTodo(false);   // reposo: cadencias largas; la verificación y las velas se paran solas
      this.cripto?.reprogramar?.();
    }
  }

  programarPrecio() {
    const s = this.cadenciaPrecio();
    const base = num(this.tInicioPrecio) ? this.tInicioPrecio : this.ahoraMs();
    let cuando = base + s * 1000;
    if (this.fallosPrecio >= 3) cuando = Math.max(cuando, this.ahoraMs() + 30000);
    if (this.directo.cupo.modo === 'sonda') {
      const u = this.directo.cupo.sondas[this.directo.cupo.sondas.length - 1];
      if (num(u)) cuando = Math.min(cuando, this.msDe(u + 10.05));
    }
    this.plan.poner('precio', Math.max(this.ahoraMs(), cuando), () => this.tareaPrecio(), 0);
  }

  /** El próximo /api/estado. Con soloAntes (un SÍ nuevo, la ficha que se abre o se cierra), solo puede adelantarlo:
   *  nunca retrasa un pedido ya puesto (por ejemplo, el inmediato de §7.8). */
  programarEstado(soloAntes = true) {
    if (!this.conectado || this.demo) return;
    const cad = this.cadenciaEstado();
    const ahora = this.ahora();
    const tUlt = num(this.tPedidoEstado) ? this.tPedidoEstado : ahora;
    let cuando;
    if (this.limiteHasta('estado') > ahora) cuando = this.limiteHasta('estado');
    else if (this.fallosEstado > 0 && !this.copiaActiva) {
      cuando = tUlt + Math.min(cad, ESPERAS_ERROR_S[Math.min(this.fallosEstado - 1, ESPERAS_ERROR_S.length - 1)]);
    } else if (this.copiaActiva && this.enLinea()) cuando = tUlt + 5;
    else if (num(this.generado)) {
      // Alineado con la caducidad de la copia del CDN (max-age=10): generado + 10·⌈(t_último + cadencia −
      // generado)/10⌉ + 0,5 s, más 0–1 s al azar.
      const g = this.generado;
      let k = Math.ceil((tUlt + cad - g) / 10);
      cuando = g + 10 * k + 0.5 + this.aleatorio() * AZAR_ESTADO_S;
      if (cuando <= ahora) {
        k = Math.ceil((ahora - g) / 10);
        cuando = g + 10 * k + 0.5 + this.aleatorio() * AZAR_ESTADO_S;
        if (cuando <= ahora) cuando += 10;
      }
    } else cuando = tUlt + cad;
    const ms = Math.max(this.ahoraMs(), this.msDe(cuando));
    const ya = this.plan.cuando('estado');
    if (soloAntes && ya !== null && ya <= ms) return;
    this.plan.poner('estado', ms, () => this.tareaEstado(), 4);
  }

  async tareaEstado() {
    if (!this.puedeRed()) return;
    if (this.limitado('estado')) {
      this.programarEstado(false);
      return;
    }
    const etagAntes = this.etag;
    const generadoAntes = this.generado;
    const r = await this.pedirEstado();
    if (!this.conectado) return;
    if (r.tipo === 'nuevo' && (this.etag !== etagAntes || this.generado !== generadoAntes)) {
      this.pendiente = { tipo: 'nuevo', estado: r.estado };
      this.emitir('ronda', { generado: this.generado, etag: this.etag });
    } else if (r.tipo === 'copia') {
      this.pendiente = { tipo: 'copia', estado: r.estado };
      this.emitir('ronda', { generado: this.generado, etag: null });
    }
    this.programarEstado(false);
  }

  // ---------------------------------------------------------------- precio
  async tareaPrecio() {
    if (!this.puedeRed()) return;
    this.tInicioPrecio = this.ahoraMs();
    const cupo = this.directo.cupo;
    const ahora = this.ahora();
    // El modo de la vuelta anterior: otra llamada a Jupiter (la verificación o el slot) también puede cambiarlo.
    const antes = this.modoPrecio ?? cupo.modo;
    cupo.revisar(ahora);
    if (cupo.modo === 'directo' || (cupo.modo === 'sonda' && cupo.tocaSonda(ahora))) {
      // Si Jupiter no responde por la red, esta vuelta el precio va por la nube: el reintento de §5.3 es en la
      // siguiente, y si también falla directo.js pasa a respaldo.
      if ((await this.precioDirecto()) === 'red' && this.conectado && this.enLinea()) await this.precioRespaldo();
    } else {
      await this.precioRespaldo();
    }
    if (!this.conectado) return;
    if (cupo.modo !== antes) this.alCambiarModo(antes);
    this.modoPrecio = cupo.modo;
    this.programarPrecio();
  }

  alCambiarModo(antes) {
    // Los fallos eran del otro camino: el nuevo empieza sin la espera de los errores (si no, Jupiter caído por la red
    // dejaría el precio parado 30 s más).
    this.fallosPrecio = 0;
    if (antes === 'directo' || this.directo.cupo.modo === 'directo') this.directo.vaciarCola();
    this.programarVerificar();
    this.programarSlot();
    if (this.fichaC) this.plan.antes('cotFicha', 2000, () => this.tareaCotFicha(), 1);
    this.emitirFuentes();
  }

  idsPrecio(ahora) {
    const tp = (c) => { const p = this.vivo.precios[c]; return p ? p[1] : -Infinity; };
    const seg = [...this.seguidasLista()].sort((a, b) => tp(a) - tp(b));
    this.calcularVeredictos(ahora);
    return ordenIds({ ficha: this.fichaC, si: this.si, presi: this.presi, visibles: this.visiblesLista, seguidas: seg,
      resto: this.restoLista.length ? this.restoLista : this.universo });
  }

  idsCanonicos() {
    return [...new Set([SOL_MINT, ...this.universo.slice(0, 49)])].sort();
  }

  idsExtras(canon) {
    const en = new Set(canon);
    const tp = (c) => { const p = this.vivo.precios[c]; return p ? p[1] : -Infinity; };
    const lista = [];
    if (this.fichaC && !en.has(this.fichaC)) lista.push(this.fichaC);
    for (const c of [...this.seguidasLista()].sort((a, b) => tp(a) - tp(b))) {
      if (lista.length >= 5) break;
      if (!en.has(c) && !lista.includes(c)) lista.push(c);
    }
    return lista.sort();
  }

  async precioDirecto() {
    const ahora = this.ahora();
    const ids = this.idsPrecio(ahora);
    let r;
    try {
      r = await this.directo.precios(ids, 4);
    } catch (e) {
      this.fallosPrecio++;
      return e?.causa === 'red' ? 'red' : false;
    }
    this.fallosPrecio = 0;
    this.aplicarV3(r.datos, r.t1);
    return true;
  }

  aplicarV3(crudos, t1) {
    // Un precio desviado no entra: ni en el buffer, ni como precio, ni su cambio de 24 h.
    const datos = {};
    for (const [mint, d] of Object.entries(esObj(crudos) ? crudos : {})) {
      if (esObj(d) && num(d.usdPrice) && !this.precioFiable(mint, d.usdPrice)) continue;
      datos[mint] = d;
    }
    for (const mint of Object.keys(datos)) {
      const n = this.nube.get(mint);
      this.vivo.ents[mint] = { ops5: num(n?.ent?.ops5) ? n.ent.ops5 : null };
    }
    const nuevos = aplicarPrecios(this.vivo, this.historial, datos, t1, { ahora: t1 });
    for (const [mint, d] of Object.entries(datos)) if (esObj(d) && d.priceChange24h !== undefined) this.v3.set(mint, { dato: d, t: t1 });
    const directo = this.directo.cupo.modo === 'directo';
    for (const mint of nuevos) {
      const ops5 = this.nube.get(mint)?.ent?.ops5;
      if (num(ops5) && ops5 >= 5) this.anotar(directo ? 'f1' : 'f3', t1 - this.vivo.precios[mint][1]);
    }
    if (num(this.tRespuestaPrecio) && directo) this.anotar('f5', t1 - this.tRespuestaPrecio);
    this.tRespuestaPrecio = t1;
    this.tPrecioOk = t1;
    this.despuesDePrecios(nuevos, t1);
  }

  async precioRespaldo() {
    const canon = this.idsCanonicos();
    const extras = this.idsExtras(canon);
    // La lista canónica y las extras llevan su propio límite: un 503 de las extras (P4 en la nube) no para la lista.
    const pedidos = [];
    if (!this.limitado('precios')) pedidos.push(['precios', canon]);
    if (extras.length && !this.limitado('precios_extras')) pedidos.push(['precios_extras', extras]);
    if (!pedidos.length) return false;
    const rs = await Promise.all(pedidos.map(([clave, ids]) => this.pedirJson(`/api/precios?ids=${ids.join(',')}`, { tiempoMs: 8000 })
      .then((r) => ({ ...r, clave }))));
    const t = this.ahora();
    const nuevos = [];
    let bien = false;
    for (const r of rs) {
      this.anotarLimite(r, r.clave);
      if (r.status !== 200 || !esObj(r.datos)) continue;
      bien = true;
      nuevos.push(...this.aplicarRespaldo(r.datos, t));
    }
    if (!bien) {
      this.fallosPrecio++;
      return false;
    }
    this.fallosPrecio = 0;
    if (num(this.tRespuestaPrecio)) this.anotar('f5r', t - this.tRespuestaPrecio);
    this.tRespuestaPrecio = t;
    this.tPrecioOk = t;
    this.despuesDePrecios(nuevos, t);
    return true;
  }

  // Una respuesta de /api/precios: reanclada con slot_ahora si lo hay (§2.5).
  aplicarRespaldo(d, t) {
    const nuevos = [];
    const delta = deltaReanclaje(d.slot_sol, d.t_sol, this.vivo, t);
    if (Array.isArray(d.sol) && num(d.sol[0]) && d.sol[0] > 0 && num(d.sol[1])) {
      const ts = reanclar(d.sol[1], delta, t);
      if (!this.vivo.sol || ts >= this.vivo.sol[1]) this.vivo.sol = [d.sol[0], ts, this.vivo.sol?.[2] ?? null];
    }
    for (const [mint, v] of Object.entries(esObj(d.m) ? d.m : {})) {
      if (!esMint(mint) || !Array.isArray(v) || !num(v[0]) || v[0] <= 0 || !num(v[1])) continue;
      if (!this.precioFiable(mint, v[0])) continue;              // precio desviado: no entra
      const tp = reanclar(v[1], delta, t);
      const previo = this.vivo.precios[mint];
      if (!previo || tp > previo[1]) {
        this.vivo.precios[mint] = [v[0], tp, 'j', null];
        nuevos.push(mint);
        const ops5 = this.nube.get(mint)?.ent?.ops5;
        if (num(ops5) && ops5 >= 5) this.anotar('f3', t - tp);
      }
      this.historial.agregar(mint, tp, v[0]);
    }
    return nuevos;
  }

  despuesDePrecios(nuevos, ahora) {
    this.emitirPrecios(ahora);
    this.calcularVeredictos(ahora);
    const seg = new Set(this.seguidasLista());
    const u = esObj(this.cfg?.umbrales) ? this.cfg.umbrales : CONFIG_POR_DEFECTO.umbrales;
    const caen = nuevos.filter((c) => seg.has(c));
    if (caen.length) this.revisarDesplomes(ahora, caen, u);
  }

  // ---------------------------------------------------------------- verificación de venta y cotización de la ficha
  ventaPorNube() {
    return this.directo.cupo.modo !== 'directo' || this.capacidades.cotizar_directo === false;
  }

  programarVerificar() {
    if (!this.conectado || this.demo) return;
    if (this.ritmo() !== 'activo') {
      this.plan.quitar('verificar');
      return;
    }
    const s = this.fichaC ? VERIFICAR_CON_FICHA_S : this.cadencias.venta_s;
    const ya = this.plan.cuando('verificar');
    const cuando = this.ahoraMs() + s * 1000;
    if (ya === null || ya > cuando) this.plan.poner('verificar', ya === null ? this.ahoraMs() + 3000 : cuando, () => this.tareaVerificar(), 2);
  }

  async tareaVerificar() {
    if (!this.puedeRed() || this.ritmo() !== 'activo') return;
    const ahora = this.ahora();
    this.calcularVeredictos(ahora);
    const respaldo = this.ventaPorNube();
    const c = this.directo.verificador.elegir({
      si: this.si, presi: this.presi, ficha: this.fichaC, tCotFicha: this.tCotFicha, seguidas: this.seguidasLista(),
      noNo: this.noNo, respaldo,
    }, ahora);
    if (c) await this.verificarMoneda(c, PRIORIDADES.venta, respaldo);
    if (!this.conectado) return;
    const s = this.fichaC ? VERIFICAR_CON_FICHA_S : this.cadencias.venta_s;
    this.plan.poner('verificar', this.ahoraMs() + s * 1000, () => this.tareaVerificar(), 2);
  }

  /** Cotiza una moneda (directo o con /api/venta) y guarda la venta. → el resultado, o null si no hubo respuesta. */
  async verificarMoneda(c, prioridad, respaldo) {
    const ahora = this.ahora();
    const ent = this.entMezclado(c, ahora);
    const S = this.solUsd();
    const { m, app } = this.perfilActual;
    const pump = app === 'pumpfun' && esPump(ent);
    let res = null;
    if (!respaldo) {
      try {
        res = await this.directo.cotizar(c, m, app, S, pump, { prioridad, ent, cfg: this.cfg });
      } catch {
        return null;
      }
    } else {
      res = await this.ventaRespaldo(c, m, app, ent, S);
    }
    if (res && this.conectado) {
      this.calcularVeredictos(this.ahora(), true);
      this.emitirActividad([c]);
      this.revisarAvisos(this.ahora());
    }
    return res;
  }

  // /api/venta (§2.11): con el monto estándar más cercano.
  async ventaRespaldo(c, m, app, ent, S) {
    if (this.limitado('venta')) return null;
    const mEst = montoEstandar(m);
    const r = await this.pedirJson(`/api/venta?c=${c}&m=${mEst}&app=${app}`, { tiempoMs: 10000 });
    if (r.status !== 200 || !esObj(r.datos)) {
      this.anotarLimite(r, 'venta');
      return null;
    }
    const d = r.datos;
    const t = num(d.t) ? d.t : this.ahora();
    const res = { t, m: mEst, app, r: num(d.r) ? d.r : null, ruta: arr(d.ruta), venta_ok: d.venta_ok ?? null, error: d.error ?? null, slot: d.slot ?? null };
    if (num(d.slot)) observarSlot(this.vivo, d.slot, t);
    const v = this.directo.verificador;
    if (d.venta_ok === null || d.venta_ok === undefined) {
      if (/sin ruta/i.test(String(d.error?.causa ?? ''))) v.sinRuta(c, t);
      else return res;   // límite u otro error: la venta guardada no cambia
    } else {
      v.guardar(c, res, { ent, S, cfg: this.cfg });
    }
    return res;
  }

  async tareaCotFicha() {
    const c = this.fichaC;
    if (!c || !this.puedeRed() || this.ritmo() !== 'activo') return;
    const res = await this.verificarMoneda(c, PRIORIDADES.ficha, this.ventaPorNube());
    if (!this.conectado || this.fichaC !== c) return;
    if (res) {
      this.cot.set(c, { r: res.r, m: res.m, app: res.app, t: res.t, ruta: res.ruta, venta_ok: res.venta_ok, error: res.error, turno: 'reciente' });
      if (res.venta_ok !== null) this.tCotFicha = res.t;
      this.emitirActividad([c]);
    }
    this.plan.poner('cotFicha', this.ahoraMs() + this.cadencias.ficha_s * 1000, () => this.tareaCotFicha(), 1);
  }

  programarSlot() {
    if (!this.conectado || this.demo || this.ritmo() !== 'activo' || this.ventaPorNube()) {
      this.plan.quitar('slot');
      return;
    }
    if (this.plan.cuando('slot') === null) this.plan.poner('slot', this.ahoraMs() + SLOT_S * 1000, () => this.tareaSlot(), 3);
  }

  async tareaSlot() {
    if (!this.puedeRed() || this.ritmo() !== 'activo' || this.ventaPorNube()) return;
    const u = this.directo.tUltimaCot;
    if (!num(u) || this.ahora() - u >= SLOT_S) {
      try {
        await this.directo.slot(3);
      } catch { /* sin hueco o sin red: se prueba en la siguiente vuelta */ }
    }
    if (this.conectado) this.plan.poner('slot', this.ahoraMs() + SLOT_S * 1000, () => this.tareaSlot(), 3);
  }

  // ---------------------------------------------------------------- ★ fuera del universo y velas de las ★
  seguidasLista() {
    return this.almacen.seguidas();
  }

  programarSeguidas(ya = false) {
    const fuera = this.seguidasLista().filter((c) => !this.universo.includes(c));
    if (!fuera.length) {
      this.plan.quitar('seguidas');
      return;
    }
    const s = this.ritmo() === 'reposo' ? SEGUIDAS_REPOSO_S : this.cadencias.seguidas_s;
    if (ya || this.plan.cuando('seguidas') === null) this.plan.poner('seguidas', this.ahoraMs() + (ya ? 800 : s * 1000), () => this.tareaSeguidas(), 5);
  }

  async tareaSeguidas() {
    if (!this.puedeRed()) return;
    const fuera = [...new Set(this.seguidasLista().filter((c) => !this.universo.includes(c)))].sort().slice(0, MAX_SEGUIDAS);
    if (fuera.length && !this.limitado('seguidas')) {
      const r = await this.pedirJson(`/api/seguidas?c=${fuera.join(',')}`, { tiempoMs: 10000 });
      if (r.status === 200 && esObj(r.datos)) {
        const ahora = this.ahora();
        const tGen = num(r.datos.ahora) ? r.datos.ahora : ahora;
        const hechos = [];
        for (const c of arr(r.datos.candidatos)) {
          if (!esObj(c) || !esMint(c.contrato)) continue;
          this.seguidasMeta.set(c.contrato, c);
          if (!this.universo.includes(c.contrato)) this.registrarNube(c, 'seguidas', tGen, ahora);
          hechos.push(c.contrato);
        }
        if (hechos.length) {
          this.calcularVeredictos(ahora, true);
          this.emitirActividad(hechos, ahora);
          this.emitirVentanas(hechos, ahora);
          this.revisarAvisos(ahora);
        }
      } else {
        this.anotarLimite(r, 'seguidas');
      }
    }
    if (!this.conectado) return;
    const s = this.ritmo() === 'reposo' ? SEGUIDAS_REPOSO_S : this.cadencias.seguidas_s;
    if (this.seguidasLista().some((c) => !this.universo.includes(c))) this.plan.poner('seguidas', this.ahoraMs() + s * 1000, () => this.tareaSeguidas(), 5);
  }

  programarVelasEstrellas() {
    if (this.ritmo() !== 'activo') {
      this.plan.quitar('velasEstrellas');
      return;
    }
    if (this.plan.cuando('velasEstrellas') === null) {
      this.plan.poner('velasEstrellas', this.ahoraMs() + 5000, () => this.tareaVelasEstrellas(), 6);
    }
  }

  /** Una ★ con pool conocido cada 2 min (§3.6): la de anillo de 15 min más viejo. Siembra el anillo de 15 min. */
  async tareaVelasEstrellas() {
    if (!this.puedeRed() || this.ritmo() !== 'activo') return;
    const ahora = this.ahora();
    let mejor = null, tMejor = Infinity;
    for (const c of this.seguidasLista()) {
      const p = this.pools.get(c);
      if (!p) continue;
      const ult = this.anillos.ultimo(c, 'm15');
      const t = Math.max(ult ? ult[0] : -Infinity, this.tVelasEstrella.get(c) ?? -Infinity);
      if (ahora - (this.tVelasEstrella.get(c) ?? -Infinity) < 600) continue;   // ya pedida hace poco (CDN de 300 s)
      if (t < tMejor) {
        mejor = c;
        tMejor = t;
      }
    }
    if (mejor) {
      this.tVelasEstrella.set(mejor, ahora);
      try {
        await this.pedirVelas(mejor, this.pools.get(mejor), '15m');
      } catch { /* sin red: se prueba en la siguiente vuelta */ }
    }
    if (this.conectado && this.ritmo() === 'activo') {
      this.plan.poner('velasEstrellas', this.ahoraMs() + this.cadencias.velas_estrellas_s * 1000, () => this.tareaVelasEstrellas(), 6);
    }
  }

  // ---------------------------------------------------------------- ficha
  /** /api/moneda?c= → ficha con la forma de la v2. Lanza ErrorFuente (status 404 «no encontrada», 400, 0 sin red…) o
   *  AbortError si se abortó con `senal`. */
  async pedirFicha(c, { senal = null } = {}) {
    if (this.demo) return this.fichaDemo(c);           // los contratos de la demo de la v2 son inventados
    if (!esMint(c)) throw new ErrorFuente(400, 'contrato no válido');
    if (this.limitado('moneda')) throw this.errorLimite('moneda');
    const r = await this.pedirJson(`/api/moneda?c=${c}`, { senal, tiempoMs: 12000 });
    if (r.status !== 200 || !esObj(r.datos)) {
      this.anotarLimite(r, 'moneda');
      const msg = r.status === 404 ? 'no encontrada' : r.status === 0 ? 'sin conexión' : esObj(r.datos) && typeof r.datos.error === 'string' ? r.datos.error : 'no se pudo abrir la ficha';
      throw new ErrorFuente(r.status, msg);
    }
    const d = r.datos;
    const ahora = this.ahora();
    if (esObj(d.moneda)) {
      const mon = { ...d.moneda, contrato: c };
      this.registrarNube(mon, 'ficha', num(d.ahora) ? d.ahora : ahora, ahora);
      if (!this.universo.includes(c) && !this.extras.has(c)) this.extras.set(c, c === this.fichaC ? Infinity : ahora);
      if (!this.idbLeidos.has(c)) this.cargarSeries([c]);
    }
    if (esObj(d.seguridad)) {
      const h = d.seguridad.honeypot;
      if (h === 'yes' || h === 'no') this.honeypot.set(c, h);
    }
    if (c === this.fichaC) this.planificarFicha(c, true);
    this.emitirActividad([c], ahora);
    return this.fichaMezclada(c, d, ahora);
  }

  fichaMezclada(c, d, ahora) {
    const mon = esObj(d.moneda) ? d.moneda : {};
    const v1 = this.velas1m.get(c);
    const velas = v1 ? { t: v1.t, res: '1m', fuente: 'gt', puntos: v1.puntos, error: v1.error ?? null } : null;
    const cot = this.cot.get(c) ?? null;
    return {
      ...d,
      moneda: { ...mon, ent: this.entMezclado(c, ahora), spark: this.historial.spark(c, ahora), w: this.wDe(c, ahora),
        redes: esObj(mon.redes) ? mon.redes : construirRedes({ mint: c, simbolo: mon.simbolo }) },
      velas, cot, pool: this.pool.get(c)?.datos ?? null,
    };
  }

  /** Tras /api/moneda: velas de 1 min a 1 s, pool a 3 s y velas de 15 min a 6 s (solo con un lapso ≥ 4 h o la tabla
   *  de lapsos visible); después cada 60, 60 y 300 s. */
  planificarFicha(c, trasMoneda) {
    if (!this.conectado || !this.puedeRed() || this.fichaC !== c) return;
    const p = this.pools.get(c);
    if (!p) return;
    const ahoraMs = this.ahoraMs();
    const poner = (nombre, ms, fn, pri) => (trasMoneda ? this.plan.antes(nombre, ms, fn, pri) : (this.plan.cuando(nombre) === null && this.plan.poner(nombre, ahoraMs + ms, fn, pri)));
    poner('fichaVelas1m', 1000, () => this.tareaFichaVelas1m(), 5);
    poner('fichaPool', 3000, () => this.tareaFichaPool(), 5);
    if (this.quiereVelas15()) poner('fichaVelas15', 6000, () => this.tareaFichaVelas15(), 6);
  }

  quiereVelas15() {
    return LARGOS.has(this.lapsoSel) || this.fichaOpciones?.tabla === true || this.fichaOpciones?.velas15 === true;
  }

  async tareaFichaVelas1m() {
    const c = this.fichaC, p = this.pools.get(c);
    if (!c || !p || !this.puedeRed()) return;
    try { await this.pedirVelas(c, p, '1m'); } catch { /* se reintenta */ }
    if (this.fichaC === c && this.conectado) this.plan.poner('fichaVelas1m', this.ahoraMs() + FICHA_VELAS1_S * 1000, () => this.tareaFichaVelas1m(), 5);
  }

  async tareaFichaPool() {
    const c = this.fichaC, p = this.pools.get(c);
    if (!c || !p || !this.puedeRed()) return;
    const trades = this.lapsoSel === 'm1' || this.fichaOpciones?.trades === true;
    try { await this.pedirPool(c, p, trades); } catch { /* se reintenta */ }
    if (this.fichaC === c && this.conectado) this.plan.poner('fichaPool', this.ahoraMs() + FICHA_POOL_S * 1000, () => this.tareaFichaPool(), 5);
  }

  async tareaFichaVelas15() {
    const c = this.fichaC, p = this.pools.get(c);
    if (!c || !p || !this.puedeRed() || !this.quiereVelas15()) return;
    try { await this.pedirVelas(c, p, '15m'); } catch { /* se reintenta */ }
    if (this.fichaC === c && this.conectado) this.plan.poner('fichaVelas15', this.ahoraMs() + FICHA_VELAS15_S * 1000, () => this.tareaFichaVelas15(), 6);
  }

  /** /api/velas → la respuesta (§2.8). r = '1m' (σ de la ficha y w de 1m a 1h) o '15m' (siembra el anillo de 15 min:
   *  4h, 12h y 7d). Lanza ErrorFuente si no hay respuesta buena. */
  async pedirVelas(c, p, r = '1m') {
    if (!esMint(c)) throw new ErrorFuente(400, 'contrato no válido');
    if (!poolConocido(c, p)) throw new ErrorFuente(400, 'sin pool conocido');   // sin pedirlo: GT daría 404
    const res = r === '15m' ? '15m' : '1m';
    const clave = `velas_${res}`;           // en la nube, las de 15 min van detrás de las de 1 min (P5 y P4 de GT)
    if (this.limitado(clave)) throw this.errorLimite(clave);
    const resp = await this.pedirJson(`/api/velas?c=${c}&p=${p}&r=${res}`, { tiempoMs: 12000 });
    if (resp.status !== 200 || !esObj(resp.datos)) {
      this.anotarLimite(resp, clave);
      throw new ErrorFuente(resp.status, resp.status === 0 ? 'sin conexión' : 'sin velas');
    }
    const d = resp.datos;
    const ahora = this.ahora();
    const puntos = arr(d.puntos).filter((v) => Array.isArray(v) && v.length >= 5 && v.slice(0, 5).every(num));
    const t = num(d.t) ? d.t : ahora;
    if (res === '1m') {
      this.velas1m.set(c, { t, puntos, sigma_h: sigmaDeVelas(puntos, ahora), error: d.error ?? null });
      this.emitirActividad([c], ahora);
    } else {
      this.velas15.set(c, { t, puntos, error: d.error ?? null });
      this.anillos.sembrar(c, 'm15', puntos.map((v) => [v[0], v[4]]));
    }
    this.emitirVentanas([c], ahora);
    return d;
  }

  /** /api/pool → la respuesta (§2.7): w del pool (m5…h24) y, con trades, el 1 min de operaciones. */
  async pedirPool(c, p, trades = false) {
    if (!esMint(c)) throw new ErrorFuente(400, 'contrato no válido');
    if (!poolConocido(c, p)) throw new ErrorFuente(400, 'sin pool conocido');   // sin pedirlo: GT daría 404
    if (this.limitado('pool')) throw this.errorLimite('pool');
    const resp = await this.pedirJson(`/api/pool?c=${c}&p=${p}&trades=${trades ? 1 : 0}`, { tiempoMs: 12000 });
    if (resp.status !== 200 || !esObj(resp.datos)) {
      this.anotarLimite(resp, 'pool');
      throw new ErrorFuente(resp.status, resp.status === 0 ? 'sin conexión' : esObj(resp.datos) && typeof resp.datos.error === 'string' ? resp.datos.error : 'sin datos del pool');
    }
    const ahora = this.ahora();
    const previo = this.pool.get(c)?.datos;
    const d = { ...resp.datos };
    if (!trades && esObj(previo?.trades)) d.trades = previo.trades;   // las operaciones de 1 min se conservan
    this.pool.set(c, { t: ahora, datos: d });
    this.emitirVentanas([c], ahora);
    return resp.datos;
  }

  /** /api/buscar?q= → resultados (≤ 20). [] si la búsqueda no es válida; lanza ErrorFuente si la red falla. */
  async buscar(q) {
    const v = validarBusqueda(typeof q === 'string' ? q : '');
    if (!v.ok) return [];
    if (this.demo) {
      const t = v.valor.toLowerCase();
      return arr(this.demoEstado?.candidatos).filter((c) => `${c.simbolo} ${c.nombre}`.toLowerCase().includes(t))
        .slice(0, 20).map((c) => ({ simbolo: c.simbolo, nombre: c.nombre, contrato: c.contrato, icono: '', mcap: c.mcap ?? null, liquidez: c.liquidez ?? null }));
    }
    if (this.limitado('buscar')) throw this.errorLimite('buscar');
    const r = await this.pedirJson(`/api/buscar?q=${encodeURIComponent(v.valor)}`, { tiempoMs: 10000 });
    if (r.status !== 200 || !esObj(r.datos)) {
      this.anotarLimite(r, 'buscar');
      throw new ErrorFuente(r.status, r.status === 0 ? 'sin conexión' : 'no se pudo buscar');
    }
    return arr(r.datos.resultados).filter((x) => esObj(x) && esMint(x.contrato));
  }

  // ---------------------------------------------------------------- ★ (§6.9)
  seguir(c, on) {
    if (!esMint(c)) throw new ErrorFuente(400, 'contrato no válido');
    const lista = this.seguidasLista();
    if (on) {
      if (!lista.includes(c)) {
        if (lista.length >= MAX_SEGUIDAS) throw new ErrorFuente(409, 'Máximo 30 en este dispositivo', 'máximo 30');
        lista.push(c);
      }
    } else {
      const i = lista.indexOf(c);
      if (i >= 0) lista.splice(i, 1);
    }
    this.almacen.guardarSeguidas(lista);
    if (on && !this.idbLeidos.has(c)) this.cargarSeries([c]);
    if (this.conectado && this.puedeRed()) this.programarSeguidas(on && !this.universo.includes(c));
    return { seguidas: this.seguidasLista() };
  }

  exportarSeguidas() {
    return `R1.${base64url(JSON.stringify(this.seguidasLista()))}`;
  }

  enlaceSeguidas() {
    return ENLACE + this.exportarSeguidas();
  }

  /** Los contratos válidos de un código «R1.…» (o de un enlace con #seguir=R1.…), sin importarlos. */
  leerCodigoSeguidas(codigo) {
    try {
      let t = String(codigo ?? '').trim();
      const i = t.indexOf('#seguir=');
      if (i >= 0) t = t.slice(i + 8);
      try { t = decodeURIComponent(t); } catch { /* ya venía sin codificar */ }
      if (!t.startsWith('R1.')) return [];
      const lista = JSON.parse(desdeBase64url(t.slice(3)));
      const salida = [];
      for (const c of Array.isArray(lista) ? lista : []) if (esMint(c) && !salida.includes(c)) salida.push(c);
      return salida;
    } catch {
      return [];
    }
  }

  /** Suma las ★ del código a las del dispositivo (nunca las reemplaza), hasta 30. → cuántas se añadieron. */
  importarSeguidas(codigo) {
    const nuevas = this.leerCodigoSeguidas(codigo);
    const lista = this.seguidasLista();
    let n = 0;
    for (const c of nuevas) {
      if (lista.length >= MAX_SEGUIDAS) break;
      if (!lista.includes(c)) {
        lista.push(c);
        n++;
      }
    }
    if (n) {
      this.almacen.guardarSeguidas(lista);
      this.cargarSeries(nuevas.filter((c) => !this.idbLeidos.has(c)));
      if (this.conectado && this.puedeRed()) this.programarSeguidas(true);
    }
    return n;
  }

  // ---------------------------------------------------------------- IndexedDB (§3.6)
  /** Lee de IndexedDB las series de esos mints y las siembra: anillos de 1 y 15 min, la última hora en el Historial y
   *  las fotos de stats1h. */
  async cargarSeries(mints) {
    const lista = mints.filter((c) => esMint(c) && !this.idbLeidos.has(c));
    if (!lista.length) return 0;
    for (const c of lista) this.idbLeidos.add(c);
    const ahora = this.ahora();
    let datos;
    try {
      datos = await this.almacen.leerSeries(lista, ahora);
    } catch {
      return 0;
    }
    let n = 0;
    for (const c of lista) {
      const m1 = arr(datos.m1?.[c]);
      if (m1.length) {
        n += this.anillos.sembrar(c, 'm1', m1);
        // En el Historial, cada cierre con la hora de su último segundo: es el último precio de ese minuto.
        this.historial.sembrar(c, m1.filter(([t]) => t >= ahora - 3600 - 60).map(([t, p]) => [t + 59, p]));
      }
      const m15 = arr(datos.m15?.[c]);
      if (m15.length) n += this.anillos.sembrar(c, 'm15', m15);
      const f = arr(datos.fotos?.[c]);
      if (f.length) {
        const ya = this.fotos1h.get(c) || [];
        const todas = [...f, ...ya].sort((a, b) => a.t - b.t).filter((x, i, a) => i === 0 || x.t - a[i - 1].t >= 1);
        this.fotos1h.set(c, todas);
      }
      // Lo que se acaba de leer ya está guardado: no hace falta volver a escribirlo.
      this.anillos.cambios.m1.delete(c);
      this.anillos.cambios.m15.delete(c);
    }
    if (n && this.conectado) {
      this.emitirPrecios(this.ahora());
      this.emitirActividad(lista);
      this.emitirVentanas(lista);
    }
    return n;
  }

  async guardarSeries() {
    const lote = loteDeCambios(this.anillos, this.anillos.tomarCambios(), this.fotosPendientes.splice(0));
    return this.almacen.guardarSeries(lote);
  }

  guardarSeriesAhora() {
    try {
      this.anillos.cerrar(this.historial, this.ahora());
      this.guardarSeries().catch(() => 0);
    } catch { /* nada */ }
  }

  // ---------------------------------------------------------------- tareas periódicas locales
  tareaMinuto() {
    if (!this.conectado || this.oculta()) return;
    const ahora = this.ahora();
    this.anillos.cerrar(this.historial, ahora);
    const escribir = () => this.guardarSeries().catch(() => 0);
    if (this.ociosa) this.ociosa(escribir);
    else escribir();
    this.minutos = (this.minutos || 0) + 1;
    if (this.minutos % 5 === 0) this.purgar(ahora);
    if (this.minutos % 10 === 0) this.almacen.purgarSeries(ahora, new Set(this.rastreados())).catch(() => null);
    this.emitirVentanas(null, ahora);
    if (this.medir) {
      this.medirCobertura(ahora);
      this.mostrarMedidas();
    }
    if (this.ritmo() !== 'pausa') this.plan.poner('minuto', this.ahoraMs() + MINUTO_S * 1000, () => this.tareaMinuto(), 8);
  }

  purgar(ahora) {
    const vivos = new Set(this.rastreados());
    for (const [c, t] of this.extras) if (t !== Infinity && ahora - t > EXTRA_S && c !== this.fichaC) this.extras.delete(c);
    this.historial.purgar(ahora, vivos);
    this.anillos.purgar(ahora, vivos);
    for (const mapa of [this.fotos5, this.fotos1h]) {
      const lim = ahora - (mapa === this.fotos5 ? FOTOS5_S : FOTOS1H_S);
      for (const [c, l] of mapa) {
        const r = l.filter((f) => f.t >= lim);
        if (r.length) mapa.set(c, r);
        else mapa.delete(c);
      }
    }
    for (const [c, n] of this.nube) {
      if (!vivos.has(c) && ahora - n.tVisto > EXTRA_S) {
        this.nube.delete(c);
        delete this.vivo.jup[c];
        delete this.vivo.precios[c];
        delete this.vivo.ents[c];
        for (const mapa of [this.shield, this.honeypot, this.v3, this.velas1m, this.velas15, this.pool, this.cot]) mapa.delete(c);
      }
    }
    for (const c of [...this.seguidasMeta.keys()]) if (!this.seguidasLista().includes(c)) this.seguidasMeta.delete(c);
  }

  tareaFuentes() {
    if (!this.conectado || this.oculta()) return;
    this.directo.cupo.revisar(this.ahora());
    this.emitirFuentes();
    if (this.ritmo() !== 'pausa') this.plan.poner('fuentes', this.ahoraMs() + FUENTES_S * 1000, () => this.tareaFuentes(), 9);
  }

  tareaPing() {
    if (!this.puedeRed()) return;
    this.emitir('ping', { ahora: this.ahora() });
    this.plan.poner('ping', this.ahoraMs() + PING_S * 1000, () => this.tareaPing(), 9);
  }

  // ---------------------------------------------------------------- ?medir=1 (§5.6, P10, P27 y P35)
  anotar(clave, valor) {
    if (!this.medir || !num(valor)) return;
    const l = this.medidas_[clave] || (this.medidas_[clave] = []);
    l.push(valor);
    if (l.length > 20000) l.splice(0, 10000);
  }

  // Cada segundo: F2 (edad del precio mostrada en las filas visibles), F7 (el SÍ que cae a «?» por la edad del precio)
  // y F8 (edad de t_act mostrada en SÍ y pre-SÍ, y el SÍ que cae a «?» por la actividad).
  tareaSegundo() {
    if (!this.conectado || this.oculta()) return;
    const ahora = this.ahora();
    const directo = this.directo.cupo.modo === 'directo';
    if (directo) {
      for (const c of this.visiblesLista) {
        const p = this.vivo.precios[c] || this.vivo.jup[c];
        const t = Array.isArray(p) ? p[1] : p?.t_precio;
        if (num(t)) this.anotar('f2', ahora - t);
      }
    }
    const { m, app } = this.perfilActual;
    const S = this.solUsd();
    const fr = esObj(this.cfg?.frescura_s) ? this.cfg.frescura_s : CONFIG_POR_DEFECTO.frescura_s;
    for (const c of new Set([...this.si, ...this.presi, ...this.siVistos()])) {
      const ent = this.entMezclado(c, ahora);
      if (this.si.includes(c) || this.presi.includes(c)) {
        if (num(ent.t_act)) this.medidas_.f8.edades.push(ahora - ent.t_act);
      }
      const fresco = decidir({ ...ent, t_precio: ahora, t_act: ahora }, m, app, S, ahora, this.cfg);
      if (fresco.veredicto !== 'si') continue;
      const real = decidir(ent, m, app, S, ahora, this.cfg);
      if (directo) {
        this.medidas_.f7.n++;
        if (real.veredicto === '?' && num(ent.t_precio) && ahora - ent.t_precio > fr.precio_si) this.medidas_.f7.q++;
      }
      this.medidas_.f8.n++;
      if (real.veredicto === '?' && num(ent.t_act) && ahora - ent.t_act > fr.actividad_si) this.medidas_.f8.q++;
    }
    if (this.medidas_.f8.edades.length > 20000) this.medidas_.f8.edades.splice(0, 10000);
    this.plan.poner('segundo', this.ahoraMs() + 1000, () => this.tareaSegundo(), 9);
  }

  siVistos() {
    if (!this.siHistorico) this.siHistorico = new Set();
    for (const c of this.si) this.siHistorico.add(c);
    return this.siHistorico;
  }

  medirCobertura(ahora) {
    const filas = this.universo;
    const seg = this.seguidasLista().filter((c) => this.pools.has(c));
    const por = {};
    const ws = new Map(filas.map((c) => [c, this.wDe(c, ahora)]));
    // Con valor: un cambio, o una moneda más joven que el lapso («no existía»: no le falta ningún dato), como cuenta
    // app.js las filas para «4 H · abre la ficha».
    const conValor = (b) => num(b?.p) || b?.motivo === 'no_existia';
    for (const l of LAPSOS) por[l] = filas.length ? r1d((100 * filas.filter((c) => conValor(ws.get(c)?.[l])).length) / filas.length) : null;
    const estrellas = {};
    for (const l of SOLO_FICHA) {
      estrellas[l] = seg.length ? r1d((100 * seg.filter((c) => conValor((ws.get(c) || this.wDe(c, ahora))?.[l])).length) / seg.length) : null;
    }
    // Botón X (P18): el perfil declarado o, si no hay, la búsqueda del contrato en X.
    const pct = (f) => (filas.length ? r1d((100 * filas.filter(f).length) / filas.length) : null);
    this.medidas_.cobertura = {
      t: ahora, filas: filas.length, lapsos: por, estrellas,
      con_x: pct((c) => esObj(this.redesDe(c)?.x)),
      boton_x: pct((c) => { const red = this.redesDe(c); return esObj(red?.x) || typeof red?.buscar_x === 'string'; }),
    };
  }

  /** F1–F8, el gasto de Jupiter y la cobertura de P35, en memoria. */
  medidas() {
    const md = this.medidas_;
    const ahora = this.ahora();
    return {
      F1: resumenLista(md.f1), F2: resumenLista(md.f2), F3: resumenLista(md.f3), F4: resumenLista(md.f4),
      F5: resumenLista(md.f5), F6: this.cripto?.medir ? this.cripto.medir() : null,
      F7: { n: md.f7.n, pct: md.f7.n ? r1d((100 * md.f7.q) / md.f7.n) : null },
      F8: { ...resumenLista(md.f8.edades), n_si: md.f8.n, pct_act: md.f8.n ? r1d((100 * md.f8.q) / md.f8.n) : null },
      jupiter: { modo: this.directo.cupo.modo, llamadas_min: this.directo.cupo.gasto(ahora, 60), cambios: this.directo.cupo.cambios },
      cobertura: md.cobertura,
    };
  }

  mostrarMedidas() {
    try {
      const m = this.medidas();
      const filas = {};
      for (const k of ['F1', 'F2', 'F3', 'F4', 'F5']) filas[k] = m[k];
      filas.F6 = m.F6;
      filas.F7 = { pct: m.F7.pct, n: m.F7.n };
      filas.F8 = { p90: m.F8.p90, pct: m.F8.pct_act, n: m.F8.n_si };
      this.consola?.table?.(filas);
      if (m.cobertura) this.consola?.table?.(m.cobertura.lapsos);
    } catch { /* nada */ }
  }

  // ---------------------------------------------------------------- estado del transporte
  estadoTransporte() {
    const ahora = this.ahora();
    const j = this.directo.resumen();
    return {
      modo: this.modo(),
      ritmo: this.ritmo(),
      conexion: this.conexion,
      jup: { restantes: j.restantes, pausa_s: j.pausa_s, llamadas_10s: j.llamadas_10s, vuelve_s: j.vuelve_s, base: j.base, espera_min: j.espera_min },
      nube: { edad_s: num(this.estadoCrudo?.publicado) ? r1(Math.max(0, ahora - this.estadoCrudo.publicado)) : null,
        limite_s: Math.max(0, Math.ceil(this.limiteRadarHasta - ahora)) },
      bin: this.cripto ? this.cripto.resumen() : null,
    };
  }

  // ---------------------------------------------------------------- demo (?demo=1), como vivo.js de la v2
  // cargarEstado lee demo/estado.json y corre todas las horas para que «publicado» sea «hace 2 s». conectar
  // reproduce demo/vivo.txt en bucle, con las horas corridas y un paseo aleatorio de ±0,4 % por paso en los precios.
  // Con &congelar=N, en los últimos N s de cada minuto los precios y sus horas dejan de moverse (A5).
  async estadoDemo() {
    try {
      if (!this.demoEstado) {
        const r = await this.fetch('demo/estado.json');
        if (!r.ok) return { tipo: 'error' };
        this.demoEstado = await r.json();
      }
      const estado = structuredClone(this.demoEstado);
      if (!esObj(estado) || typeof estado.publicado !== 'number') return { tipo: 'vacio', estado: esObj(estado) ? estado : {} };
      correrEstado(estado, this.ahoraMs() / 1000 - 2 - estado.publicado);
      if (this.congelado() && this.demoUltimosPrecios) congelarEstado(estado, this.demoUltimosPrecios);
      const ahora = this.ahora();
      this.cfg = esObj(estado.decision) ? estado.decision : CONFIG_POR_DEFECTO;
      // Los contratos de la demo de la v2 son inventados (GATOxy… lleva una «O», que no es base58): aquí no se exige
      // que sean contratos válidos, porque la demo no pide nada a la red.
      const esDemo = (c) => esObj(c) && typeof c.contrato === 'string' && c.contrato.length >= 32;
      this.universo = arr(estado.candidatos).filter(esDemo).map((c) => c.contrato);
      for (const c of arr(estado.candidatos)) {
        if (!esDemo(c)) continue;
        if (!esObj(c.w)) c.w = wDeEntDemo(c.ent);
        this.registrarNube(c, 'estado', estado.generado, ahora);
      }
      estado.publico = true;
      // Pro no tiene lo privado del PC (R1 y §6.5 de la v3): ni X en vivo ni la revisión de Claude, ni alertas del
      // servidor ni posiciones. Las ★ y sus avisos son los del dispositivo, como fuera de la demo.
      sinLoPrivado(estado);
      estado.seguidas = this.seguidasLista();
      estado.seguidas_meta = [];
      estado.alertas = this.almacen.alertas();
      for (const c of estado.candidatos || []) {
        if (!esObj(c)) continue;
        c.redes = esObj(c.redes) ? c.redes : construirRedes({ mint: c.contrato, simbolo: c.simbolo });
        if (esDemo(c)) c.w = this.wDe(c.contrato, ahora);
      }
      return { tipo: 'nuevo', estado };
    } catch {
      return { tipo: 'error' };
    }
  }

  fichaDemo(c) {
    const cand = arr(this.demoEstado?.candidatos).find((x) => esObj(x) && x.contrato === c);
    if (!cand) throw new ErrorFuente(404, 'no encontrada');
    const ahora = this.ahora();
    return this.fichaMezclada(c, { v: 2, pro: 1, ahora, contrato: c, pendiente: [], moneda: { ...cand }, seguridad: null, ops: null, velas: null, cot: null }, ahora);
  }

  congelado() {
    const n = Number(this.parametro('congelar'));
    if (!Number.isFinite(n) || n <= 0) return false;
    const s = Math.min(60, Math.floor(n));
    return Math.floor(this.ahoraMs() / 1000) % 60 >= 60 - s;
  }

  async guionDemo() {
    if (this.demoGuion) return this.demoGuion;
    try {
      const r = await this.fetch('demo/vivo.txt');
      if (!r.ok) return null;
      const eventos = parsearSSE(await r.text());
      const iHola = eventos.findIndex((e) => e.nombre === 'hola');
      if (iHola < 0 || !esObj(eventos[iHola].datos) || typeof eventos[iHola].datos.ahora !== 'number') return null;
      const hola = eventos[iHola].datos;
      let previo = hola.ahora;
      const rafaga = [];
      const bucle = [];
      for (const e of eventos.slice(iHola + 1)) {
        if (e.nombre === 'expulsada' || e.nombre === 'hola') continue;
        const propia = horaPropia(e);
        const t = Math.max(previo, propia ?? previo);
        previo = t;
        (t > hola.ahora ? bucle : rafaga).push({ nombre: e.nombre, datos: e.datos, dt: t - hola.ahora });
      }
      const cadencia = Number(hola.cadencia?.precios_s) > 0 ? Number(hola.cadencia.precios_s) : 6;
      const periodo = Math.max(cadencia, Math.ceil((previo - hola.ahora) / cadencia) * cadencia);
      this.demoGuion = { hola, rafaga, bucle, periodo };
      return this.demoGuion;
    } catch {
      return null;
    }
  }

  async iniciarDemo() {
    if (!this.conectado || this.oculta()) return;
    const sesion = ++this.demoSesion;
    const g = await this.guionDemo();
    if (sesion !== this.demoSesion || !this.conectado) return;
    if (!g) {
      this.fijar('sin_conexion');
      return;
    }
    this.fijar('demo');
    const t0 = this.ahoraMs() / 1000;
    const delta = t0 - g.hola.ahora;
    const inicio = [{ nombre: 'hola', datos: g.hola, dt: 0 }, ...g.rafaga];
    let i = 0;
    let vuelta = 0;
    const siguiente = () => {
      if (sesion !== this.demoSesion) return;
      let e, corrido, cuando;
      if (i < inicio.length) {
        e = inicio[i];
        corrido = delta;
        cuando = t0;
      } else {
        if (!g.bucle.length) return;
        const j = (i - inicio.length) % g.bucle.length;
        if (i > inicio.length && j === 0) vuelta++;
        e = g.bucle[j];
        corrido = delta + vuelta * g.periodo;
        cuando = t0 + e.dt + vuelta * g.periodo;
      }
      const espera = Math.max(0, (cuando - this.ahoraMs() / 1000) * 1000);
      this.plan.poner('demo', this.ahoraMs() + espera, () => {
        if (sesion !== this.demoSesion || this.oculta()) return;
        this.emitirDemo(e.nombre, e.datos, corrido, cuando);
        i++;
        siguiente();
      }, 1);
    };
    siguiente();
    this.plan.poner('minuto', this.ahoraMs() + MINUTO_S * 1000, () => this.tareaMinutoDemo(), 8);
  }

  tareaMinutoDemo() {
    if (!this.conectado || this.oculta()) return;
    this.anillos.cerrar(this.historial, this.ahora());
    this.emitirVentanas(null, this.ahora());
    this.plan.poner('minuto', this.ahoraMs() + MINUTO_S * 1000, () => this.tareaMinutoDemo(), 8);
  }

  emitirDemo(nombre, crudo, d, cuando) {
    let datos = structuredClone(crudo);
    switch (nombre) {
      case 'hola':
        datos.ahora = redondear1(cuando);
        if (typeof datos.ronda === 'number') datos.ronda = redondear1(datos.ronda + d);
        this.ajustarRelojDemo(datos);
        this.emitir('hola', datos);
        return;
      case 'ping':
        correrHoras(datos, d);
        this.ajustarRelojDemo(datos);
        break;
      case 'precios':
        datos = this.preciosDemo(datos, d);
        for (const [c, v] of Object.entries(esObj(datos?.m) ? datos.m : {})) {
          if (Array.isArray(v) && num(v[0]) && num(v[1]) && this.precioFiable(c, v[0])) {
            this.vivo.precios[c] = [v[0], v[1], 'j', null];
            this.historial.agregar(c, v[1], v[0]);
          }
        }
        break;
      case 'fuentes':
        correrHoras(datos, d);
        if (this.congelado() && this.demoUltimosPrecios && esObj(datos.jup) && typeof datos.ahora === 'number') {
          datos.jup.edad_s = redondear1(Math.max(0, datos.ahora - this.demoUltimosPrecios.ahora));
        }
        if (esObj(datos.jup)) datos.jup.modo = 'demo';
        if (esObj(datos)) datos.x = { edad_s: null };             // sin la revisión de Claude en X (R1)
        break;
      case 'alerta':
        return;                                                  // alertas del servidor de la v2: Pro no las tiene (R1)
      case 'actividad':
        correrHoras(datos, d);
        this.actividadDemo(datos);
        break;
      default:
        if (esObj(datos)) correrHoras(datos, d);
    }
    this.emitir(nombre, datos);
  }

  ajustarRelojDemo(datos) {
    const a = esObj(datos) ? datos.ahora : null;
    if (typeof a === 'number' && Number.isFinite(a)) this.desfase = a - this.ahoraMs() / 1000;
  }

  preciosDemo(datos, d) {
    if (this.congelado() && this.demoUltimosPrecios) return structuredClone(this.demoUltimosPrecios);
    if (!esObj(datos)) return datos;
    if (typeof datos.ahora === 'number') datos.ahora = redondear1(datos.ahora + d);
    if (Array.isArray(datos.sol)) {
      datos.sol[0] = this.paseo('·sol', datos.sol[0]);
      if (typeof datos.sol[1] === 'number') datos.sol[1] = redondear1(datos.sol[1] + d);
    }
    const ahora = typeof datos.ahora === 'number' ? datos.ahora : this.ahora();
    for (const [c, v] of Object.entries(esObj(datos.m) ? datos.m : {})) {
      if (!Array.isArray(v)) continue;
      v[0] = this.paseo(c, v[0]);
      if (typeof v[1] === 'number') v[1] = redondear1(v[1] + d);
      // Los cambios grabados (c_m5 y c_h1 del buffer de la v2) no van con el precio que pasea: la tupla es la de Pro,
      // con los cambios del buffer de aquí, como en emitirPrecios (D13). Sin historia, null.
      datos.m[c] = [v[0], v[1], v[2] ?? 'j', ...this.cambiosBuffer(c, v[0], ahora)];
    }
    this.demoUltimosPrecios = structuredClone(datos);
    return datos;
  }

  // `actividad` de la grabación: c_m5, c_h1 y su historia, como en entMezclado (del buffer de aquí y, sin él, los de
  // demo/estado.json), para que no salten entre las cifras grabadas (D13). Lo demás (operaciones, volumen…) se queda.
  actividadDemo(datos) {
    const ahora = typeof datos?.ahora === 'number' ? datos.ahora : this.ahora();
    for (const [c, e] of Object.entries(esObj(datos?.m) ? datos.m : {})) {
      if (!esObj(e) || !this.nube.has(c)) continue;
      const mz = this.entMezclado(c, ahora);
      e.c_m5 = mz.c_m5 ?? null;
      e.c_h1 = mz.c_h1 ?? null;
      e.hist = { ...(esObj(e.hist) ? e.hist : {}), m5: mz.hist.m5, h1: mz.hist.h1 };
    }
  }

  paseo(clave, p) {
    if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0) return p;
    const f = this.demoFactores.get(clave) ?? 1;
    const nuevo = 1 + (f * (1 + (this.aleatorio() * 2 - 1) * 0.004) - 1) * 0.9;   // ±0,4 % por paso; vuelve al dato real
    this.demoFactores.set(clave, nuevo);
    return Number((p * nuevo).toPrecision(6));
  }
}

// ------------------------------------------------------------------ ayudas de la demo (de vivo.js de la v2)
const HORAS = new Set(['t', 't0', 'ahora', 'generado', 'publicado', 'ultimo', 'proxima_financiacion']);

function redondear1(x) {
  return Math.round(x * 10) / 10;
}

function correrHoras(o, d) {
  if (Array.isArray(o)) {
    for (const v of o) if (typeof v === 'object' && v !== null) correrHoras(v, d);
    return;
  }
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'number') {
      if (Number.isFinite(v) && (HORAS.has(k) || k.startsWith('t_'))) o[k] = redondear1(v + d);
    } else if (typeof v === 'object' && v !== null) {
      correrHoras(v, d);
    }
  }
}

function correrEstado(e, d) {
  const anio = partesCR(e.publicado).a;
  correrHoras(e, d);
  if (esObj(e.x)) {
    if (typeof e.x.actualizado === 'string') e.x.actualizado = correrIso(e.x.actualizado, d);
    for (const n of arr(e.x.noticias)) if (esObj(n) && typeof n.hora === 'string') n.hora = correrHoraCorta(n.hora, d, anio);
  }
  for (const a of arr(e.alertas)) if (esObj(a) && typeof a.t === 'number') a.fecha = fechaCR(a.t);
}

// Lo que Pro no tiene (R1 y §6.5 de la v3): «X en vivo», la revisión de Claude (también la de cada moneda y en las
// fuentes), alertas del servidor y posiciones. Queda como lo manda /api/estado. Los archivos de web/demo/ ya vienen
// sin nada de esto (S6: se publican tal cual en /demo/); esto es por si una grabación nueva lo trajera.
function sinLoPrivado(e) {
  e.x = { actualizado: null, fuente: null, monedas: [], noticias: [], tendencias: [], ttwo: null };
  for (const c of arr(e.candidatos)) if (esObj(c) && 'x' in c) c.x = null;
  e.posiciones = [];
  e.alertas = [];
  e.fuentes = arr(e.fuentes).filter((f) => !(esObj(f) && /^X\b|claude/i.test(String(f.nombre ?? ''))));
  if (esObj(e.fuentes_vivo)) e.fuentes_vivo = { ...e.fuentes_vivo, x: { edad_s: null } };
  e.pro = 1;
  e.origen = 'nube';
  e.pc = { en_linea: false };
  e.sse_activas = 0;
}

function congelarEstado(e, precios) {
  const m = esObj(precios.m) ? precios.m : {};
  for (const c of [...arr(e.candidatos), ...arr(e.seguidas_meta)]) {
    const v = esObj(c) ? m[c.contrato] : null;
    if (!Array.isArray(v) || !esObj(c.ent)) continue;
    c.precio = v[0];
    c.ent.precio = v[0];
    c.ent.t_precio = v[1];
  }
  if (Array.isArray(precios.sol) && esObj(e.sol_usd)) {
    e.sol_usd.p = precios.sol[0];
    e.sol_usd.t = precios.sol[1];
  }
}

function correrIso(s, d) {
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return s;
  const p = partesCR(ms / 1000 + d);
  return `${p.a}-${dos(p.me)}-${dos(p.d)}T${dos(p.h)}:${dos(p.mi)}:${dos(p.s)}-06:00`;
}

function correrHoraCorta(s, d, anio) {
  const m = /^(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(s);
  if (!m) return s;
  const p = partesCR(Date.UTC(anio, Number(m[2]) - 1, Number(m[1]), Number(m[3]) + 6, Number(m[4])) / 1000 + d);
  return `${dos(p.d)}-${dos(p.me)} ${dos(p.h)}:${dos(p.mi)}`;
}

function horaPropia(e) {
  const d = e.datos;
  if (!esObj(d)) return null;
  if (typeof d.ahora === 'number') return d.ahora;
  if (e.nombre === 'alerta' && typeof d.t === 'number') return d.t;
  return null;
}

function parsearSSE(texto) {
  const eventos = [];
  for (const bloque of texto.replace(/\r\n?/g, '\n').split('\n\n')) {
    let nombre = 'message';
    const datos = [];
    for (const linea of bloque.split('\n')) {
      if (linea.startsWith('event:')) nombre = linea.slice(6).trim();
      else if (linea.startsWith('data:')) datos.push(linea.slice(5).replace(/^ /, ''));
    }
    if (!datos.length) continue;
    try {
      eventos.push({ nombre, datos: JSON.parse(datos.join('\n')) });
    } catch { /* evento roto: se salta */ }
  }
  return eventos;
}

// La demo de la v2 no trae `w`: se arma con lo que ya tiene el ent (5m, 1h, 6h y 24h de Jupiter).
function wDeEntDemo(ent) {
  const w = {};
  if (!esObj(ent)) return w;
  const t = num(ent.t_act) ? ent.t_act : null;
  const bloque = (p) => { const b = bloqueVacio('jup', 'token', t); b.p = rPct(p); return b; };
  if (num(ent.c_m5)) w.m5 = bloque(ent.c_m5);
  if (num(ent.c_h1)) {
    const b = bloque(ent.c_h1);
    b.vc = r2(ent.bv1);
    b.vv = r2(ent.sv1);
    b.vol = num(ent.bv1) && num(ent.sv1) ? r2(ent.bv1 + ent.sv1) : null;
    b.nc = num(ent.ops_c1) ? ent.ops_c1 : null;
    b.nv = num(ent.ops_v1) ? ent.ops_v1 : null;
    b.bil = num(ent.traders1) ? ent.traders1 : null;
    b.net = num(ent.netos1) ? ent.netos1 : null;
    b.org = num(ent.org_compradores1) ? ent.org_compradores1 : null;
    b.vco = r2(ent.bo1);
    if (num(b.vc) && num(b.vv) && b.vc + b.vv >= 100) [b.pc, b.pc_base] = [rPct((100 * b.vc) / (b.vc + b.vv)), 'vol'];
    w.h1 = b;
  }
  if (num(ent.c_h6)) w.h6 = bloque(ent.c_h6);
  if (num(ent.c_h24)) {
    const b = bloque(ent.c_h24);
    b.vol = r2(ent.vol24);
    w.h24 = b;
  }
  return w;
}

// ------------------------------------------------------------------ API pública (la del navegador)
let motor = null;
function m() {
  if (!motor) {
    motor = new Motor({ cripto: { enlazar: enlazarCripto, resumen: estadoBinance, medir: medirCripto, reprogramar: reprogramarCripto } });
  }
  return motor;
}

/** Segundos epoch del servidor: Date.now()/1000 + desfase (de /api/hora; en la demo, de «hola» y «ping»). */
export function ahoraServidor() { return m().ahora(); }
/** → {tipo: 'nuevo'|'igual'|'copia'|'vacio'|'error', estado?}; las llamadas van en fila. */
export function cargarEstado() { return m().cargarEstado(); }
/** m = {hola, precios, actividad, ronda, alerta, fuentes, ping, conexion, ventanas, version}; perfil = {m, app}.
 *  → {cerrar(), perfil(p), visibles(mints, resto), foco(c|null, {tabla, trades}), lapso(l)}. Los manejadores se llaman
 *  siempre después de que conectar vuelva. */
export function conectar(manejadores, perfil) { return m().conectar(manejadores, perfil); }
/** 10 caracteres al azar, guardado en sessionStorage (no se manda a la nube). */
export function idCliente() { return m().idCliente(); }
/** true con ?demo=1. */
export function modoDemo() { return m().demo; }
export function pedirFicha(c, opciones = {}) { return m().pedirFicha(c, { senal: opciones?.senal ?? opciones?.signal ?? null }); }
export function pedirVelas(c, p, r) { return m().pedirVelas(c, p, r); }
export function pedirPool(c, p, trades) { return m().pedirPool(c, p, trades); }
export function buscar(q) { return m().buscar(q); }
export function seguidas() { return m().seguidasLista(); }
export function seguir(c, on) { return m().seguir(c, on); }
export function exportarSeguidas() { return m().exportarSeguidas(); }
export function enlaceSeguidas() { return m().enlaceSeguidas(); }
export function importarSeguidas(codigo) { return m().importarSeguidas(codigo); }
export function leerCodigoSeguidas(codigo) { return m().leerCodigoSeguidas(codigo); }
export function estadoTransporte() { return m().estadoTransporte(); }
export function despertar() { return m().despertar(); }
export function configurar(opciones) { return m().configurar(opciones); }
export function leerVersion(opciones) { return m().leerVersion(opciones); }
export function aplicarVersion(datos) { return m().aplicarVersion(datos); }
export function medidas() { return m().medidas(); }
