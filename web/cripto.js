// Las grandes (BTC, ETH, SOL…) desde Binance, con la IP del usuario (§2.12, §2.17, §3.7 y §5.6 F6 de
// spec-radar-pro.md).
//
// - Precio: ticker/price de las 14 cada 3 s (`grandes_s`; 30 s en reposo), solo con la vista Cripto visible o la
//   ficha de una grande abierta. Nunca con la pestaña oculta ni en pausa.
// - Lapsos: en la lista, solo el lapso elegido (ticker?windowSize=, las 14 a la vez) cada 20 s (de 1m a 1h) o cada
//   60 s (de 4h a 7d); en la ficha de una grande, los 10 lapsos de ese símbolo cada 60 s. h24 usa windowSize=1d.
//   F6 (edad del dato) = ahoraServidor() − closeTime/1000 de cada ticker con ventana.
// - Velas: klines de 1 min × 60 (lapsos ≤ 1 h) o de 15 min × 672 (≥ 4 h).
// - Ante un 429 se pausa según Retry-After y nunca se insiste (insistir trae un 418, con bloqueo de minutos a días);
//   ante un 418, lo mismo con una espera más larga. La pausa se guarda en localStorage['radar2.binance'].
// - Si api.binance.com falla (red, 5xx, 451 o 403) se pasa a data-api.binance.vision, solo si P0-4 dio verdadero
//   (`binance_data_cors`); si fallan los dos, el precio sale de /api/grandes. Los metadatos (nombre, logo, X) salen
//   siempre de /api/grandes.
//
// También exporta Planificador, el temporizador de tareas que comparten cripto.js y fuente.js. Sin DOM.
import { LAPSOS, deBinance } from './nucleo/ventanas.js';

export const BASES_BINANCE = Object.freeze({ api: 'https://api.binance.com', data: 'https://data-api.binance.vision' });
export const VENTANAS_BINANCE = Object.freeze({ m1: '1m', m5: '5m', m15: '15m', m30: '30m', h1: '1h', h4: '4h', h6: '6h',
  h12: '12h', h24: '1d', d7: '7d' });
// Las 14 grandes (§3.7) por si /api/grandes todavía no respondió; sus metadatos llegan de allí.
export const GRANDES = Object.freeze([['BTC', 'BTCUSDT'], ['ETH', 'ETHUSDT'], ['SOL', 'SOLUSDT'], ['BNB', 'BNBUSDT'],
  ['XRP', 'XRPUSDT'], ['DOGE', 'DOGEUSDT'], ['ADA', 'ADAUSDT'], ['TRX', 'TRXUSDT'], ['LINK', 'LINKUSDT'],
  ['AVAX', 'AVAXUSDT'], ['SHIB', 'SHIBUSDT'], ['PEPE', 'PEPEUSDT'], ['BONK', 'BONKUSDT'], ['WIF', 'WIFUSDT']]);
const CORTOS = new Set(['m1', 'm5', 'm15', 'm30', 'h1']);
const CLAVE_PAUSA = 'radar2.binance';
const TIEMPO_LIMITE_MS = 6000;
export const CADENCIAS_CRIPTO = Object.freeze({ grandes_s: 3, grandes_reposo_s: 30, lapso_corto_s: 20, lapso_largo_s: 60,
  ficha_s: 60, meta_s: 600, respaldo_s: 10 });

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}
function cuantil(lista, q) {
  const v = lista.filter(num).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
}

// ------------------------------------------------------------------ planificador
/** Tareas de una sola vez a una hora (ms del reloj local); cada tarea se vuelve a poner sola. Un solo temporizador
 *  para todas. Las que vencen a la vez corren por prioridad (número más bajo primero). */
export class Planificador {
  constructor({ ahoraMs = () => Date.now(), setTimeout: st = (f, ms) => setTimeout(f, ms), clearTimeout: ct = (id) => clearTimeout(id), alError = null } = {}) {
    this.ahoraMs = ahoraMs;
    this.st = st;
    this.ct = ct;
    this.alError = alError;
    this.tareas = new Map();   // nombre → {cuando, fn, prioridad}
    this.timer = null;
    this.corriendo = false;
  }

  poner(nombre, cuandoMs, fn, prioridad = 5) {
    if (!num(cuandoMs)) return;
    this.tareas.set(nombre, { cuando: cuandoMs, fn, prioridad });
    if (!this.corriendo) this.armar();
  }

  /** Pone la tarea dentro de `ms`, salvo que ya esté puesta antes. */
  antes(nombre, ms, fn, prioridad = 5) {
    const ya = this.tareas.get(nombre);
    const cuando = this.ahoraMs() + Math.max(0, ms);
    if (ya && ya.cuando <= cuando) return;
    this.poner(nombre, cuando, fn, prioridad);
  }

  quitar(nombre) {
    this.tareas.delete(nombre);
    if (!this.corriendo) this.armar();
  }

  cuando(nombre) {
    return this.tareas.get(nombre)?.cuando ?? null;
  }

  parar() {
    this.tareas.clear();
    this.ct(this.timer);
    this.timer = null;
  }

  armar() {
    this.ct(this.timer);
    this.timer = null;
    let min = Infinity;
    for (const t of this.tareas.values()) if (t.cuando < min) min = t.cuando;
    if (min === Infinity) return;
    this.timer = this.st(() => this.revisar(), Math.max(0, min - this.ahoraMs()));
  }

  revisar() {
    this.timer = null;
    const ahora = this.ahoraMs();
    const vencidas = [...this.tareas].filter(([, t]) => t.cuando <= ahora)
      .sort((a, b) => (a[1].prioridad - b[1].prioridad) || (a[1].cuando - b[1].cuando));
    this.corriendo = true;
    for (const [nombre, t] of vencidas) {
      if (this.tareas.get(nombre) !== t) continue;   // otra tarea la cambió o la quitó
      this.tareas.delete(nombre);
      try {
        const r = t.fn();
        if (r && typeof r.catch === 'function') r.catch((e) => this.error(e));
      } catch (e) {
        this.error(e);
      }
    }
    this.corriendo = false;
    this.armar();
  }

  error(e) {
    if (typeof this.alError === 'function') {
      try { this.alError(e); } catch { /* nada */ }
    }
  }
}

// ------------------------------------------------------------------ Binance
/** Velas de klines ([openTime, open, high, low, close, volume, closeTime, quoteVolume, …]) → [[ts (s), apertura,
 *  máximo, mínimo, cierre, volumen en USDT], …], de la más vieja a la más nueva. */
export function puntosKlines(datos) {
  if (!Array.isArray(datos)) return [];
  const salida = [];
  for (const k of datos) {
    if (!Array.isArray(k) || k.length < 8) continue;
    const v = [numero(k[0]), numero(k[1]), numero(k[2]), numero(k[3]), numero(k[4]), numero(k[7])];
    if (v.every((x) => x !== null) && v[4] > 0) salida.push([v[0] / 1000, v[1], v[2], v[3], v[4], v[5]]);
  }
  return salida.sort((a, b) => a[0] - b[0]);
}

export class Cripto {
  /** entorno: {fetch, ahora: () => s (hora del servidor), ahoraMs, temporizador: {setTimeout, clearTimeout},
   *  almacen (leerLocal/escribirLocal), capacidades: () => {binance_data_cors, binance_ventanas},
   *  cadencias: () => {grandes_s}, ritmo: () => 'activo'|'reposo'|'pausa', oculta: () => bool}. */
  constructor(entorno = {}) {
    this.entorno = {};
    this.medidas = { f6: [] };
    this.estado = { base: 'api', edad: null, tOk: null, pausaHasta: 0, fallos: 0, peso: null, r429: 0 };
    this.meta = null;          // monedas de /api/grandes
    this.precios = new Map();  // id → [precio, t, fuente]
    this.w = new Map();        // id → {lapso: bloque}
    this.m = {};
    this.abierta = false;
    this.verCripto = false;
    this.fichaId = null;
    this.lapsoSel = 'm5';
    this.enlazar(entorno);
  }

  enlazar(entorno = {}) {
    Object.assign(this.entorno, entorno);
    const e = this.entorno;
    e.fetch ||= (url, o) => fetch(url, o);
    e.ahora ||= () => Date.now() / 1000;
    e.ahoraMs ||= () => Date.now();
    e.temporizador ||= { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id) };
    e.capacidades ||= () => ({});
    e.cadencias ||= () => ({});
    e.ritmo ||= () => 'activo';
    e.oculta ||= () => false;
    if (!this.plan || entorno.temporizador || entorno.ahoraMs) {
      this.plan?.parar();
      this.plan = new Planificador({ ahoraMs: () => e.ahoraMs(), setTimeout: e.temporizador.setTimeout, clearTimeout: e.temporizador.clearTimeout });
    }
    const g = e.almacen ? e.almacen.leerLocal(CLAVE_PAUSA, null) : null;
    if (esObj(g) && num(g.pausa_hasta)) this.estado.pausaHasta = Math.max(this.estado.pausaHasta, g.pausa_hasta);
    if (this.abierta) this.reprogramar();
  }

  simbolos() {
    const lista = Array.isArray(this.meta) && this.meta.length
      ? this.meta.filter((x) => esObj(x) && typeof x.binance === 'string').map((x) => [x.id, x.binance])
      : GRANDES.map(([id, s]) => [id, s]);
    return lista;
  }

  idDe(simbolo) {
    return this.simbolos().find(([, s]) => s === simbolo)?.[0] ?? null;
  }

  activa() {
    const e = this.entorno;
    return this.abierta && (this.verCripto || this.fichaId !== null) && !e.oculta() && e.ritmo() !== 'pausa';
  }

  // ---------------------------------------------------------------- conexión con app.js
  /** m = {meta(monedas), precios({ahora, m: {id: [precio, t, fuente]}}), ventanas({ahora, m: {id: w}}),
   *  error(texto)}. → {cerrar(), visible(on), ficha(id|null), lapso(l), velas(id, r)}. */
  conectar(m = {}) {
    this.m = esObj(m) ? m : {};
    this.abierta = true;
    this.pedirMeta();
    this.reprogramar();
    return {
      cerrar: () => this.cerrar(),
      visible: (on) => { this.verCripto = Boolean(on); this.reprogramar(true); },
      ficha: (id) => { this.fichaId = typeof id === 'string' ? id : null; this.reprogramar(true); },
      lapso: (l) => { if (LAPSOS.includes(l) && l !== this.lapsoSel) { this.lapsoSel = l; this.reprogramar(true); } },
      velas: (id, r) => this.velas(id, r),
    };
  }

  cerrar() {
    this.abierta = false;
    this.plan.parar();
  }

  emitir(nombre, datos) {
    const f = this.m[nombre];
    if (typeof f !== 'function') return;
    try {
      f(datos);
    } catch (e) {
      if (typeof reportError === 'function') reportError(e);
    }
  }

  /** Vuelve a poner las tareas según la vista, el ritmo y las cadencias. `ya`: el precio y el lapso, ahora. */
  reprogramar(ya = false) {
    if (!this.abierta) return;
    const e = this.entorno;
    if (!this.activa()) {
      for (const t of ['precio', 'lapso', 'ficha']) this.plan.quitar(t);
      return;
    }
    const ahoraMs = e.ahoraMs();
    if (ya || this.plan.cuando('precio') === null) this.plan.poner('precio', ahoraMs, () => this.tareaPrecio(), 1);
    if (this.verCripto && (ya || this.plan.cuando('lapso') === null)) this.plan.poner('lapso', ahoraMs + 200, () => this.tareaLapso(), 2);
    if (!this.verCripto) this.plan.quitar('lapso');
    if (this.fichaId !== null && (ya || this.plan.cuando('ficha') === null)) this.plan.poner('ficha', ahoraMs + 400, () => this.tareaFicha(), 3);
    if (this.fichaId === null) this.plan.quitar('ficha');
  }

  cadencia(clave) {
    const c = this.entorno.cadencias() || {};
    const reposo = this.entorno.ritmo() === 'reposo';
    if (clave === 'precio') return reposo ? CADENCIAS_CRIPTO.grandes_reposo_s : (num(c.grandes_s) && c.grandes_s > 0 ? c.grandes_s : CADENCIAS_CRIPTO.grandes_s);
    if (clave === 'lapso') return (CORTOS.has(this.lapsoSel) ? CADENCIAS_CRIPTO.lapso_corto_s : CADENCIAS_CRIPTO.lapso_largo_s) * (reposo ? 3 : 1);
    return CADENCIAS_CRIPTO.ficha_s * (reposo ? 2 : 1);
  }

  siguiente(nombre, fn, prioridad, minimoS = 0) {
    if (!this.activa()) return;
    if (nombre === 'lapso' && !this.verCripto) return;
    if (nombre === 'ficha' && this.fichaId === null) return;
    const s = Math.max(this.cadencia(nombre), minimoS);
    const espera = Math.max(s, this.pausaRestante());
    this.plan.poner(nombre, this.entorno.ahoraMs() + espera * 1000, fn, prioridad);
  }

  pausaRestante() {
    return Math.max(0, this.estado.pausaHasta - this.entorno.ahora());
  }

  // ---------------------------------------------------------------- red
  // Pide una ruta de Binance: primero api.binance.com; si falla (red, 5xx, 451 o 403), data-api.binance.vision (si
  // P0-4 dio verdadero). Ante un 429 o un 418 se pausa y no se insiste con el otro (comparten el peso por IP).
  // → datos, o null si no hubo respuesta buena.
  async binance(ruta) {
    if (this.pausaRestante() > 0) return null;
    const bases = ['api'];
    if (this.entorno.capacidades()?.binance_data_cors === true) bases.push('data');
    if (this.estado.base === 'data' && bases.length === 2) bases.reverse();
    for (const b of bases) {
      const r = await this.pedir(`${BASES_BINANCE[b]}${ruta}`);
      if (r.estado === 429 || r.estado === 418) {
        const ra = numero(r.retry);
        const s = r.estado === 418 ? Math.max(ra ?? 600, 120) : Math.max(ra ?? 60, 10);
        this.estado.pausaHasta = this.entorno.ahora() + s;
        this.estado.r429++;
        this.entorno.almacen?.escribirLocal(CLAVE_PAUSA, { pausa_hasta: this.estado.pausaHasta });
        return null;
      }
      if (r.estado === 200 && r.datos !== null) {
        this.estado.base = b;
        this.estado.fallos = 0;
        this.estado.tOk = this.entorno.ahora();
        if (r.peso !== null) this.estado.peso = r.peso;
        return r.datos;
      }
      if (r.estado !== null && r.estado >= 400 && r.estado < 500 && ![403, 451].includes(r.estado)) {
        this.estado.fallos++;
        return null;   // la petición está mal: el otro host diría lo mismo
      }
    }
    this.estado.fallos++;
    return null;
  }

  async pedir(url, propio = false) {
    const e = this.entorno;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const tiempo = e.temporizador.setTimeout(() => { try { ctl?.abort(); } catch { /* nada */ } }, TIEMPO_LIMITE_MS);
    try {
      const r = await e.fetch(url, { cache: 'no-store', credentials: propio ? 'same-origin' : 'omit', signal: ctl?.signal });
      let datos = null;
      try {
        datos = await r.json();
      } catch {
        datos = null;
      }
      const leer = (k) => { try { return r.headers?.get(k) ?? null; } catch { return null; } };
      return { estado: r.status, datos, retry: leer('Retry-After'), peso: numero(leer('x-mbx-used-weight-1m')) };
    } catch {
      return { estado: null, datos: null, retry: null, peso: null };
    } finally {
      e.temporizador.clearTimeout(tiempo);
    }
  }

  // ---------------------------------------------------------------- tareas
  async pedirMeta() {
    const r = await this.pedir('/api/grandes', true);
    if (r.estado === 200 && esObj(r.datos) && Array.isArray(r.datos.monedas)) {
      this.meta = r.datos.monedas.filter((x) => esObj(x) && typeof x.id === 'string');
      this.emitir('meta', this.meta);
      return r.datos;
    }
    if (this.abierta) this.plan.poner('meta', this.entorno.ahoraMs() + 30000, () => this.pedirMeta(), 9);
    return null;
  }

  async tareaPrecio() {
    const simbolos = this.simbolos().map(([, s]) => s);
    const datos = await this.binance(`/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(simbolos))}`);
    const ahora = this.entorno.ahora();
    const m = {};
    let deRadar = false;
    if (Array.isArray(datos)) {
      for (const x of datos) {
        const id = esObj(x) ? this.idDe(x.symbol) : null;
        const p = numero(x?.price);
        if (id && p !== null && p > 0) m[id] = [p, ahora, 'bin'];
      }
    } else {
      // Binance no responde (o está en pausa): el precio de respaldo de /api/grandes (con su propia caché de 10 s).
      deRadar = true;
      const r = await this.pedir('/api/grandes', true);
      if (r.estado === 200 && esObj(r.datos) && Array.isArray(r.datos.monedas)) {
        const t = num(r.datos.t) ? r.datos.t : ahora;
        for (const x of r.datos.monedas) {
          if (esObj(x) && typeof x.id === 'string' && num(x.precio) && x.precio > 0) m[x.id] = [x.precio, t, 'radar'];
        }
      }
    }
    for (const [id, v] of Object.entries(m)) {
      const ya = this.precios.get(id);
      if (!ya || v[1] >= ya[1]) this.precios.set(id, v);
    }
    if (Object.keys(m).length) this.emitir('precios', { ahora, m });
    this.siguiente('precio', () => this.tareaPrecio(), 1, deRadar ? CADENCIAS_CRIPTO.respaldo_s : 0);
  }

  // Un ticker con ventana → bloques por id; mide F6 y aprovecha lastPrice con su closeTime como precio.
  aplicarTickers(datos, lapso) {
    const ahora = this.entorno.ahora();
    const m = {};
    const precios = {};
    for (const x of Array.isArray(datos) ? datos : esObj(datos) ? [datos] : []) {
      const id = esObj(x) ? this.idDe(x.symbol) : null;
      const b = id ? deBinance(x) : null;
      if (!b) continue;
      const cierre = numero(x.closeTime);
      if (cierre !== null) {
        this.medidas.f6.push(ahora - cierre / 1000);
        if (this.medidas.f6.length > 2000) this.medidas.f6.splice(0, 1000);
      }
      const w = this.w.get(id) || {};
      w[lapso] = b;
      this.w.set(id, w);
      m[id] = { [lapso]: b };
      const p = numero(x.lastPrice);
      const ya = this.precios.get(id);
      if (p !== null && p > 0 && cierre !== null && (!ya || cierre / 1000 > ya[1])) {
        this.precios.set(id, [p, cierre / 1000, 'bin']);
        precios[id] = [p, cierre / 1000, 'bin'];
      }
    }
    if (Object.keys(precios).length) this.emitir('precios', { ahora, m: precios });
    return m;
  }

  async tareaLapso() {
    const lapso = this.lapsoSel;
    if (this.entorno.capacidades()?.binance_ventanas !== false) {
      const simbolos = this.simbolos().map(([, s]) => s);
      const datos = await this.binance(`/api/v3/ticker?symbols=${encodeURIComponent(JSON.stringify(simbolos))}&windowSize=${VENTANAS_BINANCE[lapso]}`);
      if (Array.isArray(datos)) {
        const m = this.aplicarTickers(datos, lapso);
        if (Object.keys(m).length) this.emitir('ventanas', { ahora: this.entorno.ahora(), lapso, m });
      }
    }
    this.siguiente('lapso', () => this.tareaLapso(), 2);
  }

  async tareaFicha() {
    const id = this.fichaId;
    const simbolo = this.simbolos().find(([x]) => x === id)?.[1];
    if (simbolo && this.entorno.capacidades()?.binance_ventanas !== false) {
      const w = {};
      for (const l of LAPSOS) {
        if (this.fichaId !== id || !this.activa()) break;
        const datos = await this.binance(`/api/v3/ticker?symbol=${simbolo}&windowSize=${VENTANAS_BINANCE[l]}`);
        if (!datos) break;
        Object.assign(w, this.aplicarTickers([datos], l)[id] || {});
      }
      if (Object.keys(w).length) this.emitir('ventanas', { ahora: this.entorno.ahora(), lapso: null, m: { [id]: this.w.get(id) } });
    }
    this.siguiente('ficha', () => this.tareaFicha(), 3);
  }

  /** Velas de una grande: r = '1m' (60) o '15m' (672). → {id, res, t, puntos} o null. */
  async velas(id, r = '1m') {
    const simbolo = this.simbolos().find(([x]) => x === id)?.[1];
    if (!simbolo || this.entorno.ritmo() === 'pausa') return null;
    const [intervalo, n] = r === '15m' ? ['15m', 672] : ['1m', 60];
    const datos = await this.binance(`/api/v3/klines?symbol=${simbolo}&interval=${intervalo}&limit=${n}`);
    const puntos = puntosKlines(datos);
    return puntos.length ? { id, res: intervalo, t: this.entorno.ahora(), fuente: 'bin', puntos } : null;
  }

  resumen() {
    const ahora = this.entorno.ahora();
    return {
      base: this.estado.base,
      edad_s: num(this.estado.tOk) ? Math.max(0, ahora - this.estado.tOk) : null,
      pausa_s: Math.ceil(this.pausaRestante()),
      fallos: this.estado.fallos,
      peso_1m: this.estado.peso,
      activa: this.activa(),
    };
  }

  /** F6: p50 y p90 de la edad de los tickers con ventana (§5.6). */
  medir() {
    return { n: this.medidas.f6.length, p50: cuantil(this.medidas.f6, 0.5), p90: cuantil(this.medidas.f6, 0.9) };
  }
}

let porDefecto = null;
function instancia() {
  if (!porDefecto) porDefecto = new Cripto();
  return porDefecto;
}

/** Une el reloj del servidor, el ritmo, las cadencias y las capacidades de fuente.js (lo llama fuente.js). */
export function enlazarCripto(entorno) {
  instancia().enlazar(entorno);
}

/** Abre la conexión de la vista Cripto. m = {meta, precios, ventanas, error}. → {cerrar(), visible(on), ficha(id|null),
 *  lapso(l), velas(id, r)}. */
export function conectarCripto(m) {
  return instancia().conectar(m);
}

/** {base, edad_s, pausa_s, fallos, peso_1m, activa}: para el pulso y estadoTransporte(). */
export function estadoBinance() {
  return instancia().resumen();
}

/** F6 (§5.6) para ?medir=1. */
export function medirCripto() {
  return instancia().medir();
}

/** Lo que fuente.js le avisa al cambiar de ritmo o de visibilidad. */
export function reprogramarCripto() {
  const c = instancia();
  if (c.abierta) c.reprogramar(true);
}
