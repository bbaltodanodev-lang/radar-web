// Simulador para las pruebas de web/ (T3): reloj simulado, fetch falso (la nube, Jupiter y Binance), localStorage e
// IndexedDB falsos (un Map) y la ventana y el documento falsos. Ninguna prueba sale a la red.
//
// Los demás archivos de pruebas/web/ lo importan. Si se ejecuta él solo (node --test pruebas/web/simulador.test.mjs)
// prueba sus propias piezas: el reloj, el IndexedDB falso y la nube simulada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Almacen } from '../../web/almacen.js';
import { Motor } from '../../web/fuente.js';
import { construirRedes } from '../../web/nucleo/redes.js';
import { bloqueVacio } from '../../web/nucleo/ventanas.js';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const leerDato = (rel) => JSON.parse(readFileSync(path.join(RAIZ, 'pruebas', 'datos', rel), 'utf8'));
export const SOL = 'So11111111111111111111111111111111111111112';
export const T0 = 1793750000;            // 3-11-2026 17:53:20 en Costa Rica (la hora de los ejemplos de la v2)

/** Un contrato base58 válido a partir de uno de los ejemplos (GATOxy… lleva una «O», que no es base58). */
export const mintValido = (c) => c.replace(/0/g, '1').replace(/O/g, 'o').replace(/I/g, 'i').replace(/l/g, 'L');

/** Los candidatos de pruebas/datos/ejemplos/estado-v2.json, con contratos válidos. */
export function candidatosEjemplo() {
  const e = leerDato('ejemplos/estado-v2.json');
  return e.candidatos.map((c) => {
    const x = structuredClone(c);
    x.contrato = mintValido(x.contrato);
    if (x.ent) x.ent.contrato = x.contrato;
    return x;
  });
}

// ------------------------------------------------------------------ azar con semilla (MINSTD)
export function azarSemilla(semilla = 1) {
  let s = (semilla >>> 0) % 2147483647 || 1;
  return () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function normal(azar) {
  const u = Math.max(1e-12, azar()), v = azar();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function cuantil(lista, q) {
  const v = [...lista].sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
}

// ------------------------------------------------------------------ reloj simulado
export async function vaciar() {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

export class Reloj {
  constructor(inicioS = T0) {
    this.t = inicioS * 1000;
    this.cola = [];
    this.n = 0;
    this.errores = [];
    this.ahoraMs = () => this.t;
    this.setTimeout = (fn, ms) => {
      const id = ++this.n;
      this.cola.push({ id, t: this.t + Math.max(0, Number(ms) || 0), fn });
      return id;
    };
    this.clearTimeout = (id) => {
      if (id === null || id === undefined) return;
      const i = this.cola.findIndex((x) => x.id === id);
      if (i >= 0) this.cola.splice(i, 1);
    };
  }

  get s() {
    return this.t / 1000;
  }

  esperar(ms) {
    return new Promise((r) => this.setTimeout(r, ms));
  }

  /** Avanza `ms` de tiempo simulado: corre los temporizadores en orden y deja terminar las promesas entre uno y otro. */
  async avanzar(ms) {
    const fin = this.t + ms;
    for (;;) {
      await vaciar();
      let i = -1;
      for (let k = 0; k < this.cola.length; k++) {
        const x = this.cola[k];
        if (x.t > fin) continue;
        if (i < 0 || x.t < this.cola[i].t || (x.t === this.cola[i].t && x.id < this.cola[i].id)) i = k;
      }
      if (i < 0) break;
      const x = this.cola.splice(i, 1)[0];
      if (x.t > this.t) this.t = x.t;
      try {
        x.fn();
      } catch (e) {
        this.errores.push(e);
      }
    }
    this.t = fin;
    await vaciar();
  }
}

// ------------------------------------------------------------------ almacenamiento falso
export class AlmacenamientoFalso {
  constructor(roto = false) {
    this.d = new Map();
    this.roto = roto;
  }
  getItem(k) {
    if (this.roto) throw new Error('SecurityError: modo privado');
    return this.d.has(k) ? this.d.get(k) : null;
  }
  setItem(k, v) {
    if (this.roto) throw new Error('QuotaExceededError');
    this.d.set(k, String(v));
  }
  removeItem(k) {
    this.d.delete(k);
  }
}

// Orden de las claves de IndexedDB: número < texto < lista; las listas, elemento a elemento.
export function compararClaves(a, b) {
  const tipo = (x) => (Array.isArray(x) ? 3 : typeof x === 'string' ? 2 : 1);
  if (tipo(a) !== tipo(b)) return tipo(a) - tipo(b);
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = compararClaves(a[i], b[i]);
      if (c) return c;
    }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export const RangoFalso = {
  bound(lower, upper) {
    return { lower, upper, includes: (k) => compararClaves(k, lower) >= 0 && compararClaves(k, upper) <= 0 };
  },
};

/** IndexedDB falso sobre Maps, con lo que usa almacen.js (open, createObjectStore, transaction, put, get, getAll,
 *  getAllKeys, delete). `log` apunta cada escritura: ['put'|'delete', almacén, clave, transacción]. */
export function crearIdbFalso({ roto = false, mudo = false } = {}) {
  const bases = new Map();
  const log = [];
  let nTx = 0;
  const asincrono = (fn) => Promise.resolve().then(fn);
  class Peticion {
    constructor() {
      this.result = undefined;
      this.error = null;
      this.onsuccess = null;
      this.onerror = null;
    }
  }
  class AlmacenFalso {
    constructor(tx, base, nombre) {
      this.tx = tx;
      this.datos = base.almacenes.get(nombre).datos;
      this.keyPath = base.almacenes.get(nombre).keyPath;
      this.nombre = nombre;
    }
    clave(valor) {
      return Array.isArray(this.keyPath) ? this.keyPath.map((k) => valor[k]) : valor[this.keyPath];
    }
    pedir(fn) {
      const p = new Peticion();
      this.tx.pendientes.push(() => {
        p.result = fn();
        p.onsuccess?.({ target: p });
      });
      return p;
    }
    ordenados(rango) {
      return [...this.datos.values()].filter((x) => !rango || rango.includes(x.k)).sort((a, b) => compararClaves(a.k, b.k));
    }
    put(valor) {
      const k = this.clave(valor);
      return this.pedir(() => {
        this.datos.set(JSON.stringify(k), { k, v: structuredClone(valor) });
        log.push(['put', this.nombre, k, this.tx.n]);
        return k;
      });
    }
    get(k) {
      return this.pedir(() => structuredClone(this.datos.get(JSON.stringify(k))?.v));
    }
    getAll(rango) {
      return this.pedir(() => this.ordenados(rango).map((x) => structuredClone(x.v)));
    }
    getAllKeys(rango) {
      return this.pedir(() => this.ordenados(rango).map((x) => x.k));
    }
    delete(k) {
      return this.pedir(() => {
        this.datos.delete(JSON.stringify(k));
        log.push(['delete', this.nombre, k, this.tx.n]);
      });
    }
  }
  class TxFalsa {
    constructor(base, nombres) {
      this.base = base;
      this.nombres = nombres;
      this.pendientes = [];
      this.n = ++nTx;
      this.oncomplete = null;
      this.onerror = null;
      this.onabort = null;
      this.abortada = false;
      asincrono(() => this.correr());
    }
    objectStore(n) {
      if (!this.nombres.includes(n)) throw new Error(`NotFoundError: ${n}`);
      return new AlmacenFalso(this, this.base, n);
    }
    async correr() {
      while (this.pendientes.length && !this.abortada) {
        this.pendientes.shift()();
        await Promise.resolve();
      }
      if (this.abortada) this.onabort?.({});
      else this.oncomplete?.({});
    }
    abort() {
      this.abortada = true;
    }
  }
  class DbFalsa {
    constructor(base) {
      this.base = base;
      this.objectStoreNames = { contains: (n) => base.almacenes.has(n) };
      this.onversionchange = null;
    }
    createObjectStore(n, { keyPath }) {
      this.base.almacenes.set(n, { keyPath, datos: new Map() });
    }
    transaction(nombres, _modo) {
      const lista = Array.isArray(nombres) ? nombres : [nombres];
      for (const n of lista) if (!this.base.almacenes.has(n)) throw new Error(`NotFoundError: ${n}`);
      return new TxFalsa(this.base, lista);
    }
    close() {}
  }
  const indexedDB = {
    open(nombre, version) {
      if (roto) throw new Error('InvalidStateError');
      const req = new Peticion();
      req.onupgradeneeded = null;
      req.onblocked = null;
      if (mudo) return req;            // nunca responde (algunos navegadores en modo privado)
      asincrono(() => {
        let base = bases.get(nombre);
        if (!base) {
          base = { version: 0, almacenes: new Map() };
          bases.set(nombre, base);
        }
        req.result = new DbFalsa(base);
        if (base.version < version) {
          const vieja = base.version;
          base.version = version;
          req.onupgradeneeded?.({ target: req, oldVersion: vieja });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
  const contar = (base, almacen) => bases.get(base)?.almacenes.get(almacen)?.datos.size ?? 0;
  return { indexedDB, IDBKeyRange: RangoFalso, bases, log, contar };
}

// ------------------------------------------------------------------ ventana y documento falsos
export class DocumentoFalso extends EventTarget {
  constructor() {
    super();
    this.hidden = false;
  }
  ocultar(si = true) {
    this.hidden = si;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

export class VentanaFalsa extends EventTarget {
  constructor(busqueda = '') {
    super();
    this.location = { search: busqueda, hash: '' };
    this.navigator = { onLine: true };
  }
  tocar() {
    this.dispatchEvent(new Event('pointerdown'));
  }
}

// ------------------------------------------------------------------ respuestas
export function responder(status, cuerpo = null, cabeceras = {}) {
  const sinCuerpo = status === 304 || status === 204 || cuerpo === null;
  const h = { ...cabeceras };
  if (!sinCuerpo && typeof cuerpo !== 'string') h['content-type'] = 'application/json; charset=utf-8';
  return new Response(sinCuerpo ? null : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), { status, headers: h });
}

// ------------------------------------------------------------------ la nube, Jupiter y Binance simulados
const VACIA = { ok: null, t: null, r: null, m: null, app: null, fallos: 0, trampa: false };

// `w` de la nube a partir del ent (m5, h1, h6 y h24 de Jupiter), como lo arma /api/estado (§2.3.1).
function wNube(ent, t, conGt) {
  const b = (p) => { const x = bloqueVacio('jup', 'token', t); x.p = p; return x; };
  const w = { m5: b(ent.c_m5), h1: b(ent.c_h1), h6: b(ent.c_h6), h24: b(ent.c_h24) };
  const n5 = Math.max(0, Math.round((ent.ops5 ?? 20) / 2));
  Object.assign(w.m5, { vc: 5100, vv: 4300, vol: 9400, nc: n5, nv: n5, bil: 70, net: 12, pc: 54.26, pc_base: 'vol' });
  Object.assign(w.h1, { vc: ent.bv1 ?? 1000, vv: ent.sv1 ?? 900, vol: (ent.bv1 ?? 1000) + (ent.sv1 ?? 900), nc: ent.ops_c1 ?? 100,
    nv: ent.ops_v1 ?? 90, bil: ent.traders1 ?? 50, net: ent.netos1 ?? 5, pc: 52.6, pc_base: 'vol' });
  if (conGt) {
    for (const l of ['m15', 'm30']) {
      const x = bloqueVacio('gt', 'pool', t - 90);
      Object.assign(x, { p: 1.1, nc: 40, nv: 30, vol: 5000, bil: 50, net: 10, aprox: ['bil', 'net'] });
      w[l] = x;
    }
  }
  return w;
}

/** La red simulada. `candidatos`: los de la nube (con su ent); `seguidasFuera`: ★ que no están en el universo.
 *  Opciones: monitor (llamadas a Jupiter de otro equipo de la misma IP por cada 10 s), latenciaMs, sinRuta (Set). */
export class Escenario {
  constructor(reloj, { candidatos = null, decision = null, semilla = 7, sol = 93.3, monitor = 0, latenciaMs = 80,
    sigma = 0.12, deriva = 0.02, conGt = 0.5, desfaseServidor = 0, version = null, seguidasFuera = [] } = {}) {
    this.reloj = reloj;
    this.azar = azarSemilla(semilla);
    this.t0 = reloj.s;
    this.slot0 = 465500000;
    this.sol = sol;
    this.monitor = monitor;
    this.latenciaMs = latenciaMs;
    this.desfaseServidor = desfaseServidor;
    this.sinRuta = new Set();
    this.llamadas = [];
    this.estadoEtags = [];
    this.cdn = { copia: null, G: null, regenerando: false };
    this.version = version ?? { status: 404, datos: null };
    this.ventanaJup = { k: null, n: 0 };
    const base = leerDato('ejemplos/estado-v2.json');
    this.decision = decision ?? base.decision;
    const lista = candidatos ?? candidatosEjemplo();
    this.monedas = new Map();
    let i = 0;
    for (const c of lista) {
      const pool = c.pool && c.pool.length >= 32 ? c.pool : `Poo1${c.contrato.slice(4, 40)}`;
      this.monedas.set(c.contrato, {
        cand: structuredClone(c), pool, gt: this.azar() < conGt, camino: [c.ent?.precio > 0 ? c.ent.precio : 0.001],
        sigmaPaso: sigma / Math.sqrt(720), derivaPaso: deriva / 720, i: i++,
      });
    }
    this.fuera = new Map(seguidasFuera.map((c) => [c.contrato, c]));
    for (const c of seguidasFuera) {
      this.monedas.set(c.contrato, { cand: structuredClone(c), pool: `Poo1${c.contrato.slice(4, 40)}`, gt: false,
        camino: [c.ent?.precio > 0 ? c.ent.precio : 0.001], sigmaPaso: sigma / Math.sqrt(720), derivaPaso: 0, i: i++ });
    }
    this.fetch = (url, opciones = {}) => this.atender(String(url), opciones);
  }

  ahora() {
    return this.reloj.s;
  }

  slot(t) {
    return Math.round(this.slot0 + (t - this.t0) / 0.4);
  }

  // Precio de una moneda en la hora t: paseo aleatorio con deriva, un paso cada 5 s.
  precio(mint, t) {
    const m = this.monedas.get(mint);
    if (!m) return null;
    const k = Math.max(0, Math.floor((t - this.t0) / 5));
    while (m.camino.length <= k) {
      const p = m.camino[m.camino.length - 1];
      m.camino.push(p * Math.exp(m.derivaPaso + m.sigmaPaso * normal(this.azar)));
    }
    return Number(m.camino[k].toPrecision(6));
  }

  // Retraso de Jupiter contra el slot real (§5.1): p50 ≈ 8 s y p90 ≈ 22 s.
  retrasoJup() {
    return Math.min(60, 3 + 8 * -Math.log(Math.max(1e-9, this.azar())));
  }

  llamadasA(host, desdeS = -Infinity, hastaS = Infinity) {
    return this.llamadas.filter((x) => x.host === host && x.t >= desdeS && x.t < hastaS);
  }

  async atender(url, opciones) {
    const u = new URL(url, 'https://radar-memecoins.vercel.app');
    const t = this.ahora();
    this.llamadas.push({ t, host: u.host, ruta: u.pathname, url });
    if (this.latenciaMs) await this.reloj.esperar(this.latenciaMs);
    const T = this.ahora();
    const q = u.searchParams;
    if (u.host === 'lite-api.jup.ag' || u.host === 'api.jup.ag') return this.jupiter(u, T);
    if (u.host.endsWith('binance.com') || u.host.endsWith('binance.vision')) return responder(404, { code: -1 });
    switch (u.pathname) {
      case '/api/hora': return responder(200, { ahora: T + this.desfaseServidor }, { 'cache-control': 'no-store' });
      case '/version.json': return responder(this.version.status, this.version.datos);
      case '/api/estado': return this.estado(T, opciones?.headers?.['If-None-Match'] ?? null);
      case '/api/precios': return this.precios(q.get('ids').split(','), T);
      case '/api/venta': return responder(200, { v: 1, ahora: T, c: q.get('c'), m: Number(q.get('m')), app: q.get('app'), t: T - 1,
        r: 0.962, ruta: ['Pump.fun Amm'], venta_ok: true, slot: this.slot(T - 1), error: null });
      case '/api/seguidas': return responder(200, { v: 2, ahora: T, candidatos: q.get('c').split(',').filter((c) => this.monedas.has(c)).map((c) => this.candidato(c, T)) });
      case '/api/velas': return this.velas(q.get('c'), q.get('p'), q.get('r'), T);
      case '/api/pool': return this.pool(q.get('c'), q.get('p'), q.get('trades') === '1', T);
      case '/api/moneda': return this.moneda(q.get('c'), T);
      case '/api/buscar': return responder(200, { v: 1, q: q.get('q'), resultados: [] });
      default: return responder(404, { error: 'no encontrada' });
    }
  }

  candidato(mint, T) {
    const m = this.monedas.get(mint);
    const c = structuredClone(m.cand);
    const tAct = T - 5 * this.azar() - (5 + 10 * this.azar());
    const tPrecio = T - 5 * this.azar() - this.retrasoJup();
    c.ent = { ...c.ent, contrato: mint, precio: this.precio(mint, tPrecio), t_precio: tPrecio, t_act: tAct,
      hist: { m5: null, h1: null, h6: null, h24: null }, sigma_h: null, sigma_fuente: null, t_shield: T - 120,
      shield_graves: [], venta: { ...VACIA }, cot: null };
    c.precio = c.ent.precio;
    c.pool = m.pool;
    c.icono = '';
    c.spark = null;
    c.w = wNube(c.ent, tAct, m.gt);
    c.redes = construirRedes({ mint, simbolo: c.simbolo, jup: m.i % 3 === 0 ? { twitter: `https://x.com/${(c.simbolo || 'moneda').replace(/[^A-Za-z0-9_]/g, '') || 'moneda'}${m.i}` } : null });
    return c;
  }

  generar(T) {
    const candidatos = [...this.monedas.keys()].filter((c) => !this.fuera.has(c)).map((c) => this.candidato(c, T));
    this.cdn.copia = {
      v: 2, pro: 1, publico: true, origen: 'nube', pc: { en_linea: false }, generado: T, publicado: T + 0.3,
      sol_usd: { p: this.sol, t: T - 3, c24: 1.2 }, decision: this.decision, candidatos, seguidas: [], seguidas_meta: [],
      posiciones: [], alertas: [], x: { actualizado: null, fuente: null, monedas: [], noticias: [], tendencias: [], ttwo: null },
      fuentes_vivo: { ahora: T, jup: { edad_s: 2, cada_s: 10, llamadas_10s: 1, restantes: 3, pausa_s: 0, fallos: 0 },
        dex: { edad_s: 20, cada_s: 30, pausa_s: 0, fallos: 0 }, gt: { edad_s: 60, llamadas_min: 2, pausa_s: 0, fallos: 0 }, x: { edad_s: null } },
      sse_activas: 0,
    };
    this.cdn.G = T;
  }

  // El CDN de Vercel con max-age=10 y stale-while-revalidate=10 (§2.1): HIT, STALE (y renueva por detrás) o MISS.
  estado(T, siNo) {
    const edad = this.cdn.G === null ? Infinity : T - this.cdn.G;
    let cache = 'HIT';
    if (edad >= 20) {
      this.generar(T);
      cache = 'MISS';
    } else if (edad >= 10) {
      cache = 'STALE';
      if (!this.cdn.regenerando) {
        this.cdn.regenerando = true;
        this.reloj.setTimeout(() => { this.generar(this.ahora()); this.cdn.regenerando = false; }, 1000);
      }
    }
    const etag = `"r-${Math.floor(this.cdn.copia.generado * 1000)}"`;
    this.estadoEtags.push({ t: T, cache, generado: this.cdn.copia.generado });
    if (siNo === etag) return responder(304, null, { ETag: etag, 'x-vercel-cache': cache });
    return responder(200, structuredClone(this.cdn.copia), { ETag: etag, 'x-vercel-cache': cache });
  }

  precios(ids, T) {
    const tSol = T - 2;
    const m = {};
    for (const c of ids) {
      if (c === SOL || !this.monedas.has(c)) continue;
      const d = this.retrasoJup();
      m[c] = [this.precio(c, T - d), T - d - 2, 'j', null, null];
    }
    return responder(200, { v: 1, ahora: T, sol: [this.sol, tSol], slot_sol: this.slot(tSol), t_sol: tSol, m });
  }

  // Jupiter: ventana fija de 10 s con 5 llamadas por IP (el monitor gasta `monitor` al empezar cada ventana).
  jupiter(u, T) {
    const k = Math.floor(T / 10);
    if (this.ventanaJup.k !== k) this.ventanaJup = { k, n: this.monitor };
    this.ventanaJup.n++;
    const restantes = Math.max(0, 5 - this.ventanaJup.n);
    const cab = { 'x-ratelimit-remaining': String(restantes), 'x-ratelimit-reset': String((k + 1) * 10), 'access-control-allow-origin': 'https://radar-memecoins.vercel.app' };
    if (this.ventanaJup.n > 5) return responder(429, { error: 'Too many requests' }, cab);
    const q = u.searchParams;
    if (u.pathname === '/price/v3') {
      const datos = {};
      for (const c of (q.get('ids') || '').split(',')) {
        if (c === SOL) {
          const d = 1 + this.azar() * 2;
          datos[c] = { usdPrice: this.sol, blockId: this.slot(T - d), decimals: 9, priceChange24h: 1.2 };
        } else if (this.monedas.has(c)) {
          const d = this.retrasoJup();
          datos[c] = { usdPrice: this.precio(c, T - d), blockId: this.slot(T - d), decimals: 6,
            priceChange24h: this.monedas.get(c).cand.ent?.c_h24 ?? null };
        }
      }
      return responder(200, datos, cab);
    }
    if (u.pathname === '/swap/v1/quote') {
      const entrada = q.get('inputMint'), salida = q.get('outputMint'), cantidad = Number(q.get('amount'));
      const moneda = entrada === SOL ? salida : entrada;
      if (this.sinRuta.has(moneda)) return responder(400, { error: 'No routes found', errorCode: 'COULD_NOT_FIND_ANY_ROUTE' }, cab);
      const sale = entrada === SOL ? Math.floor(cantidad * 1000) : Math.floor((cantidad / 1000) * 0.962);
      return responder(200, { inputMint: entrada, outputMint: salida, inAmount: String(cantidad), outAmount: String(sale),
        contextSlot: this.slot(T), routePlan: [{ swapInfo: { label: 'Pump.fun Amm' }, percent: 100 }] }, cab);
    }
    return responder(404, { error: 'no' }, cab);
  }

  // GeckoTerminal no conoce un «pool» vacío o igual al contrato (la nube lo manda así cuando no sabe el par): 404.
  velas(c, p, r, T) {
    if (!this.monedas.has(c) || !p || p === c) return responder(404, { error: 'no encontrada' });
    const paso = r === '15m' ? 900 : 60;
    const n = r === '15m' ? 673 : 60;
    const fin = Math.floor(T / paso) * paso - paso;
    const puntos = [];
    const base = this.precio(c, this.t0);
    for (let k = n - 1; k >= 0; k--) {
      const ts = fin - k * paso;
      const pr = ts >= this.t0 ? this.precio(c, ts + paso) : Number((base * (1 + 0.05 * Math.sin(ts / 7200))).toPrecision(6));
      puntos.push([ts, pr, pr, pr, pr, 100]);
    }
    return responder(200, { v: 1, ahora: T, c, p, res: r, fuente: 'gt', t: T - 30, rellenadas: 0, aprox: false, puntos, error: null });
  }

  pool(c, p, trades, T) {
    if (!this.monedas.has(c) || !p || p === c) return responder(404, { error: 'no encontrada' });
    const w = {};
    for (const l of ['m5', 'm15', 'm30', 'h1', 'h6', 'h24']) {
      const b = bloqueVacio('gt', 'pool', T - 30);
      Object.assign(b, { p: 1.5, nc: 30, nv: 20, vol: 4000, bil: 40, net: 6, aprox: ['bil', 'net'] });
      w[l] = b;
    }
    let tr = null;
    if (trades) {
      const m1 = bloqueVacio('gtt', 'pool', T - 2);
      Object.assign(m1, { vol: 300, vc: 200, vv: 100, nc: 8, nv: 4, bil: 9, net: 3, pc: 66.67, pc_base: 'vol', aprox: ['net'] });
      tr = { t: T - 2, n: 300, cubre_s: 600, truncado: false, m1 };
    }
    return responder(200, { v: 1, ahora: T, c, p, t: T - 30, dex: 'pumpswap', reserva_usd: 60000, liquidez_bloqueada_pct: 100, w, trades: tr, error: null });
  }

  moneda(c, T) {
    if (!this.monedas.has(c)) return responder(404, { error: 'no encontrada' });
    const cand = this.candidato(c, T);
    return responder(200, { v: 2, pro: 1, ahora: T, contrato: c, pendiente: [],
      moneda: { simbolo: cand.simbolo, nombre: cand.nombre, icono: '', pool: cand.pool, dex: 'pumpswap', ent: cand.ent, spark: null, redes: cand.redes, w: cand.w },
      seguridad: { t: T - 100, holders: 2400, top10: 17, honeypot: 'no', gt_score: 61.2, gt_verificado: false, web: [], twitter: null, shield: [], error: null },
      ops: { t: T - 20, ops5: 96, compras5: 55, ventas5: 41, fuente: 'jup' }, velas: null, cot: null });
  }
}

/** Un motor de fuente.js con todo falso. Devuelve {motor, reloj, red, ventana, documento, local, idb, eventos}. */
export function crearMotor({ reloj = new Reloj(), red = null, opcionesRed = {}, local = new AlmacenamientoFalso(), idb = crearIdbFalso(),
  ventana = new VentanaFalsa(), documento = new DocumentoFalso(), medir = true, demo = false, fetch = null } = {}) {
  const r = red ?? new Escenario(reloj, opcionesRed);
  const almacen = new Almacen({ local, sesion: new AlmacenamientoFalso(), idb: idb.indexedDB, rango: idb.IDBKeyRange, temporizador: reloj });
  const motor = new Motor({ fetch: fetch ?? r.fetch, ahoraMs: reloj.ahoraMs, temporizador: reloj, documento, ventana, almacen,
    aleatorio: azarSemilla(11), cripto: null, ociosa: null, medir, demo, consola: { table() {}, error() {} } });
  const eventos = [];
  const anotar = (nombre) => (datos) => eventos.push({ t: reloj.s, nombre, datos });
  const manejadores = {};
  for (const n of ['hola', 'precios', 'actividad', 'ronda', 'alerta', 'fuentes', 'ping', 'conexion', 'ventanas', 'version']) manejadores[n] = anotar(n);
  return { motor, reloj, red: r, ventana, documento, local, idb, almacen, eventos, manejadores };
}

/** Arranca como app.js: cargarEstado() y conectar(). Devuelve la conexión. */
export async function arrancar(sim, perfil = { m: 100, app: 'pumpfun' }) {
  const p = sim.motor.cargarEstado();
  await sim.reloj.avanzar(500);
  const r = await p;
  const conexion = sim.motor.conectar({
    ...sim.manejadores,
    ronda: (d) => { sim.eventos.push({ t: sim.reloj.s, nombre: 'ronda', datos: d }); sim.motor.cargarEstado(); },
  }, perfil);
  await sim.reloj.avanzar(100);
  return { conexion, primero: r };
}

/** Toca la pantalla cada `cadaS` segundos mientras avanza `totalS` (para seguir en el ritmo activo). */
export async function avanzarTocando(sim, totalS, cadaS = 60) {
  let hecho = 0;
  while (hecho < totalS) {
    const paso = Math.min(cadaS, totalS - hecho);
    await sim.reloj.avanzar(paso * 1000);
    hecho += paso;
    if (cadaS > 0) sim.ventana.tocar();
  }
}

// ------------------------------------------------------------------ pruebas de las piezas (solo si se ejecuta este archivo)
const esPrincipal = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esPrincipal) {
  test('el reloj simulado corre los temporizadores en orden y deja terminar las promesas', async () => {
    const r = new Reloj(1000);
    const orden = [];
    r.setTimeout(() => orden.push('b'), 200);
    r.setTimeout(() => orden.push('a'), 100);
    const id = r.setTimeout(() => orden.push('nunca'), 150);
    r.clearTimeout(id);
    r.setTimeout(async () => { await Promise.resolve(); orden.push('c'); r.setTimeout(() => orden.push('d'), 50); }, 300);
    await r.avanzar(1000);
    assert.deepEqual(orden, ['a', 'b', 'c', 'd']);
    assert.equal(r.s, 1001);
  });

  test('el IndexedDB falso guarda, lee por rango y borra', async () => {
    const f = crearIdbFalso();
    const a = new Almacen({ local: new AlmacenamientoFalso(), idb: f.indexedDB, rango: f.IDBKeyRange, temporizador: new Reloj() });
    const c = mintValido('GATOxyPMb4Ts9dEXq1aQvTMuHk2ScZbD7nRuTfLwpump');
    const n = await a.guardarSeries({ m1: [{ c, h: 3600, m1: [[3600, 1], [3660, 2]] }, { c, h: 7200, m1: [[7200, 3]] }] });
    assert.equal(n, 2);
    const leido = await a.leerSeries([c], 7300);
    assert.deepEqual(leido.m1[c], [[3600, 1], [3660, 2], [7200, 3]]);
    assert.equal(f.contar('radar', 'm1'), 2);
  });

  test('la nube simulada responde 304 con el mismo ETag y Jupiter da 429 al pasar de 5 por ventana', async () => {
    const reloj = new Reloj();
    const e = new Escenario(reloj, { latenciaMs: 0 });
    const r1 = await e.fetch('/api/estado');
    const etag = r1.headers.get('ETag');
    assert.equal(r1.status, 200);
    const r2 = await e.fetch('/api/estado', { headers: { 'If-None-Match': etag } });
    assert.equal(r2.status, 304);
    const estados = [];
    for (let i = 0; i < 6; i++) estados.push((await e.fetch(`https://lite-api.jup.ag/price/v3?ids=${SOL}`)).status);
    assert.deepEqual(estados, [200, 200, 200, 200, 200, 429]);
  });
}
