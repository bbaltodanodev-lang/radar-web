// Almacén del dispositivo (§3.6, §5.3 y §6.9 de spec-radar-pro.md).
//
// - localStorage: ★ (`radar2.seguidas`, como mucho 30), el cupo de Jupiter (`radar2.cupo`), los avisos ya dados
//   (`radar2.avisos`, el mismo mapa {clave: hora} que usa app.js), las alertas del dispositivo (`radar2.alertas`, las
//   50 últimas) y la pausa de Binance (`radar2.binance`). sessionStorage: el id del cliente (`radar2.cli`).
// - IndexedDB, base «radar» versión 1, con tres almacenes. Nunca se reescribe la serie entera de un mint: solo los
//   registros pequeños que cambiaron.
//   · m1: un registro por mint y por hora, keyPath ["c", "h"] (h = inicio de la hora): {c, h, m1: [[t, p], …]} con
//     ≤ 60 cierres de 1 min. Los de más de 24 h se purgan.
//   · m15: un registro por mint, keyPath "c": {c, m15: [[t, p], …], t_ult} con ≤ 672 cierres de 15 min (7 d).
//   · fotos: las fotos de stats1h (suma de 4 h y 12 h, §3.4), keyPath ["c", "h"] con h = hora de la foto (s):
//     {c, h, t, stats}. Las de más de 12 h se purgan.
//   Como mucho 200 mints: si se pasa, salen los de dato más viejo (salvo los «vivos»: universo, ★ y ficha).
//
// Todo acceso a localStorage, sessionStorage e IndexedDB va dentro de try/catch: en modo privado (o con el
// almacenamiento lleno o bloqueado) falla, y Radar sigue funcionando solo con la memoria. Ninguna función lanza.
//
// Las pruebas (pruebas/web/almacen.test.mjs) crean un Almacen con un localStorage y un IndexedDB falsos.

export const CLAVES = Object.freeze({
  prefs: 'radar2', seguidas: 'radar2.seguidas', cupo: 'radar2.cupo', avisos: 'radar2.avisos',
  alertas: 'radar2.alertas', binance: 'radar2.binance', persistido: 'radar2.persistido', cli: 'radar2.cli',
});
export const MAX_SEGUIDAS = 30;
export const MAX_ALERTAS = 50;
export const BASE = 'radar';
export const VERSION_BASE = 1;
export const ALMACENES = Object.freeze(['m1', 'm15', 'fotos']);
export const RETENCION_S = Object.freeze({ m1: 86400, m15: 7 * 86400, fotos: 12 * 3600 });
export const MAX_MINTS = 200;
const ESPERA_ABRIR_MS = 4000;      // algunos navegadores en modo privado nunca responden a indexedDB.open

const RE_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const esMint = (c) => typeof c === 'string' && RE_MINT.test(c);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function global(nombre) {
  try {
    return globalThis[nombre] ?? null;
  } catch {
    return null;   // en algunos navegadores, leer localStorage con las cookies bloqueadas ya lanza
  }
}

// Cierres [[t, p], …] válidos y en orden de t.
function cierresValidos(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.filter((c) => Array.isArray(c) && c.length >= 2 && num(c[0]) && num(c[1]) && c[1] > 0)
    .map((c) => [c[0], c[1]]).sort((a, b) => a[0] - b[0]);
}

/** El lote que escribe guardarSeries(), sacado de lo que cambió en los anillos desde la última escritura
 *  (anillos.tomarCambios()): un registro m1 por cada [mint, hora] que tuvo un cierre nuevo, un registro m15 por cada
 *  mint cuyo anillo de 15 min cambió, y las fotos de stats1h nuevas. Así cada escritura solo toca lo que cambió. */
export function loteDeCambios(anillos, cambios, fotos = []) {
  const lote = { m1: [], m15: [], fotos: [] };
  try {
    for (const [c, h] of Array.isArray(cambios?.m1) ? cambios.m1 : []) {
      lote.m1.push({ c, h, m1: anillos.horaM1(c, h) });
    }
    for (const c of Array.isArray(cambios?.m15) ? cambios.m15 : []) {
      const serie = anillos.serie(c, 'm15');
      lote.m15.push({ c, m15: serie, t_ult: serie.length ? serie[serie.length - 1][0] : null });
    }
    for (const f of Array.isArray(fotos) ? fotos : []) {
      if (esObj(f) && typeof f.c === 'string' && num(f.t) && esObj(f.stats)) {
        lote.fotos.push({ c: f.c, h: Math.floor(f.t), t: f.t, stats: f.stats });
      }
    }
  } catch {
    // anillos con otra forma: el lote se queda con lo que haya
  }
  return lote;
}

export class Almacen {
  /** opciones: {local, sesion, idb, rango, temporizador: {setTimeout, clearTimeout}}. Sin opciones, los del
   *  navegador (localStorage, sessionStorage, indexedDB e IDBKeyRange), leídos con cuidado. */
  constructor(opciones = {}) {
    this.local = 'local' in opciones ? opciones.local : global('localStorage');
    this.sesion = 'sesion' in opciones ? opciones.sesion : global('sessionStorage');
    this.idb = 'idb' in opciones ? opciones.idb : global('indexedDB');
    this.rango = 'rango' in opciones ? opciones.rango : global('IDBKeyRange');
    this.temporizador = opciones.temporizador || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id) };
    this.memoria = new Map();      // copia en memoria de lo que no se pudo guardar (modo privado)
    this.pBase = null;
    this.db = null;
    this.idbRota = false;
  }

  // ---------------------------------------------------------------- localStorage
  /** JSON guardado en `clave`, o `defecto` si no hay o no se puede leer. */
  leerLocal(clave, defecto = null) {
    try {
      const texto = this.local ? this.local.getItem(clave) : null;
      if (texto !== null && texto !== undefined) return JSON.parse(texto);
    } catch {
      // sin almacenamiento o JSON roto: vale la memoria
    }
    return this.memoria.has(clave) ? structuredClone(this.memoria.get(clave)) : defecto;
  }

  /** Guarda `valor` como JSON. Devuelve si quedó en localStorage (si no, se queda en memoria). */
  escribirLocal(clave, valor) {
    try {
      this.memoria.set(clave, structuredClone(valor));
    } catch {
      this.memoria.set(clave, valor);
    }
    try {
      if (!this.local) return false;
      this.local.setItem(clave, JSON.stringify(valor));
      return true;
    } catch {
      return false;
    }
  }

  leerSesion(clave) {
    try {
      return this.sesion ? this.sesion.getItem(clave) : null;
    } catch {
      return null;
    }
  }

  escribirSesion(clave, valor) {
    try {
      if (this.sesion) this.sesion.setItem(clave, valor);
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- ★
  /** Las ★ del dispositivo: contratos válidos, sin repetir, como mucho 30, en el orden en que se añadieron. */
  seguidas() {
    const lista = this.leerLocal(CLAVES.seguidas, []);
    const salida = [];
    for (const c of Array.isArray(lista) ? lista : []) {
      if (esMint(c) && !salida.includes(c)) salida.push(c);
      if (salida.length >= MAX_SEGUIDAS) break;
    }
    return salida;
  }

  guardarSeguidas(lista) {
    const limpia = [];
    for (const c of Array.isArray(lista) ? lista : []) if (esMint(c) && !limpia.includes(c)) limpia.push(c);
    return this.escribirLocal(CLAVES.seguidas, limpia.slice(0, MAX_SEGUIDAS));
  }

  // ---------------------------------------------------------------- avisos y alertas
  /** Como mucho un aviso por `clave` cada `cadaS` s (el mapa {clave: hora} de localStorage['radar2.avisos'], el
   *  mismo que usa app.js con el contrato como clave; aquí las claves llevan prefijo: «si:<mint>», «cae:<mint>»). */
  puedeAvisar(clave, ahora, cadaS = 1800) {
    const leido = this.leerLocal(CLAVES.avisos, {});
    const mapa = esObj(leido) ? leido : {};
    if (num(mapa[clave]) && ahora - mapa[clave] < cadaS) return false;
    for (const [k, t] of Object.entries(mapa)) if (!num(t) || ahora - t >= cadaS) delete mapa[k];
    mapa[clave] = ahora;
    this.escribirLocal(CLAVES.avisos, mapa);
    return true;
  }

  alertas() {
    const lista = this.leerLocal(CLAVES.alertas, []);
    return Array.isArray(lista) ? lista.filter(esObj) : [];
  }

  /** Añade una alerta y deja las 50 más nuevas. */
  guardarAlerta(alerta) {
    const lista = this.alertas().filter((a) => a.id !== alerta.id);
    lista.unshift(alerta);
    lista.sort((a, b) => (num(b.t) ? b.t : 0) - (num(a.t) ? a.t : 0));
    return this.escribirLocal(CLAVES.alertas, lista.slice(0, MAX_ALERTAS));
  }

  // ---------------------------------------------------------------- IndexedDB
  /** Abre (o crea) la base. Devuelve la conexión, o null si IndexedDB no está o falla. */
  abrir() {
    if (this.db) return Promise.resolve(this.db);
    if (this.pBase) return this.pBase;
    if (!this.idb || this.idbRota) return Promise.resolve(null);
    this.pBase = new Promise((resolver) => {
      let hecho = false;
      const terminar = (db) => {
        if (hecho) return;
        hecho = true;
        this.temporizador.clearTimeout(espera);
        if (!db) {
          this.idbRota = true;
          this.pBase = null;
        }
        resolver(db);
      };
      const espera = this.temporizador.setTimeout(() => terminar(null), ESPERA_ABRIR_MS);
      let req;
      try {
        req = this.idb.open(BASE, VERSION_BASE);
      } catch {
        terminar(null);
        return;
      }
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains('m1')) db.createObjectStore('m1', { keyPath: ['c', 'h'] });
          if (!db.objectStoreNames.contains('m15')) db.createObjectStore('m15', { keyPath: 'c' });
          if (!db.objectStoreNames.contains('fotos')) db.createObjectStore('fotos', { keyPath: ['c', 'h'] });
        } catch {
          // si no se pueden crear, la transacción de la versión falla y llega onerror
        }
      };
      req.onsuccess = () => {
        let db = null;
        try {
          db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch { /* ya cerrada */ }
            this.db = null;
            this.pBase = null;
          };
        } catch {
          db = null;
        }
        this.db = db;
        terminar(db);
      };
      req.onerror = () => terminar(null);
      req.onblocked = () => terminar(null);
    });
    return this.pBase;
  }

  // Una transacción: `armar(tx, salida)` pide lo que haga falta y llena `salida`. Devuelve `salida` al completar, o
  // null si algo falla (y la transacción se deshace entera).
  async transaccion(almacenes, modo, armar) {
    const db = await this.abrir();
    if (!db) return null;
    return new Promise((resolver) => {
      let tx;
      const salida = {};
      try {
        tx = db.transaction(almacenes, modo);
      } catch {
        resolver(null);
        return;
      }
      tx.oncomplete = () => resolver(salida);
      tx.onerror = () => resolver(null);
      tx.onabort = () => resolver(null);
      try {
        armar(tx, salida);
      } catch {
        try { tx.abort(); } catch { /* ya terminada */ }
        resolver(null);
      }
    });
  }

  /** Escribe el lote ({m1: [{c, h, m1}], m15: [{c, m15, t_ult}], fotos: [{c, h, t, stats}]}) en una sola
   *  transacción. Devuelve cuántos registros escribió, o 0 si no se pudo (o no había nada). */
  async guardarSeries(lote) {
    const m1 = Array.isArray(lote?.m1) ? lote.m1.filter((r) => esMint(r?.c) && num(r.h)) : [];
    const m15 = Array.isArray(lote?.m15) ? lote.m15.filter((r) => esMint(r?.c)) : [];
    const fotos = Array.isArray(lote?.fotos) ? lote.fotos.filter((r) => esMint(r?.c) && num(r.h)) : [];
    const n = m1.length + m15.length + fotos.length;
    if (!n) return 0;
    const almacenes = [...(m1.length ? ['m1'] : []), ...(m15.length ? ['m15'] : []), ...(fotos.length ? ['fotos'] : [])];
    const r = await this.transaccion(almacenes, 'readwrite', (tx) => {
      if (m1.length) {
        const a = tx.objectStore('m1');
        for (const x of m1) {
          const cierres = cierresValidos(x.m1);
          if (cierres.length) a.put({ c: x.c, h: x.h, m1: cierres });
          else a.delete([x.c, x.h]);
        }
      }
      if (m15.length) {
        const a = tx.objectStore('m15');
        for (const x of m15) {
          const cierres = cierresValidos(x.m15);
          if (cierres.length) a.put({ c: x.c, m15: cierres, t_ult: num(x.t_ult) ? x.t_ult : cierres[cierres.length - 1][0] });
          else a.delete(x.c);
        }
      }
      if (fotos.length) {
        const a = tx.objectStore('fotos');
        for (const x of fotos) a.put({ c: x.c, h: x.h, t: num(x.t) ? x.t : x.h, stats: esObj(x.stats) ? x.stats : {} });
      }
    });
    return r ? n : 0;
  }

  /** Lee, por rango de claves, lo guardado de esos mints: los cierres de 1 min de las últimas 24 h, los de 15 min y
   *  las fotos de stats1h de las últimas 12 h. → {m1: {mint: [[t, p]]}, m15: {mint: [[t, p]]}, fotos: {mint: [{t,
   *  stats}]}}; vacío si IndexedDB no está. */
  async leerSeries(mints, ahora) {
    const vacio = { m1: {}, m15: {}, fotos: {} };
    const lista = [...new Set((Array.isArray(mints) ? mints : []).filter(esMint))];
    if (!lista.length || !num(ahora) || !this.rango) return vacio;
    const r = await this.transaccion(ALMACENES, 'readonly', (tx, salida) => {
      salida.m1 = {};
      salida.m15 = {};
      salida.fotos = {};
      const m1 = tx.objectStore('m1'), m15 = tx.objectStore('m15'), fotos = tx.objectStore('fotos');
      for (const c of lista) {
        const desde1 = Math.floor((ahora - RETENCION_S.m1) / 3600) * 3600;
        const q1 = m1.getAll(this.rango.bound([c, desde1], [c, ahora + 3600]));
        q1.onsuccess = () => {
          const cierres = [];
          for (const reg of q1.result || []) cierres.push(...cierresValidos(reg?.m1));
          const ventana = cierres.filter(([t]) => t >= ahora - RETENCION_S.m1);
          if (ventana.length) salida.m1[c] = ventana;
        };
        const q15 = m15.get(c);
        q15.onsuccess = () => {
          const cierres = cierresValidos(q15.result?.m15).filter(([t]) => t >= ahora - RETENCION_S.m15);
          if (cierres.length) salida.m15[c] = cierres;
        };
        const qf = fotos.getAll(this.rango.bound([c, Math.floor(ahora - RETENCION_S.fotos)], [c, ahora + 3600]));
        qf.onsuccess = () => {
          const lista2 = (qf.result || []).filter((f) => esObj(f) && num(f.t) && esObj(f.stats))
            .map((f) => ({ t: f.t, stats: f.stats })).sort((a, b) => a.t - b.t);
          if (lista2.length) salida.fotos[c] = lista2;
        };
      }
    });
    return r && r.m1 ? r : vacio;
  }

  /** Purga: registros m1 de más de 24 h, m15 de más de 7 d y fotos de más de 12 h; y, si quedan más de 200 mints,
   *  los de dato más viejo que no estén en `vivos` (Set o lista). Devuelve {borrados, mints_fuera}. */
  async purgarSeries(ahora, vivos = []) {
    const vive = new Set(vivos instanceof Set ? vivos : Array.isArray(vivos) ? vivos : []);
    const claves = await this.transaccion(ALMACENES, 'readonly', (tx, salida) => {
      const q1 = tx.objectStore('m1').getAllKeys();
      q1.onsuccess = () => { salida.m1 = q1.result || []; };
      const q15 = tx.objectStore('m15').getAll();
      q15.onsuccess = () => { salida.m15 = (q15.result || []).map((r) => [r?.c, num(r?.t_ult) ? r.t_ult : null]); };
      const qf = tx.objectStore('fotos').getAllKeys();
      qf.onsuccess = () => { salida.fotos = qf.result || []; };
    });
    if (!claves || !claves.m1) return { borrados: 0, mints_fuera: [] };
    const borrar = { m1: [], m15: [], fotos: [] };
    const ultimo = new Map();      // mint → hora del dato más nuevo
    const anotar = (c, t) => { if (typeof c === 'string' && num(t)) ultimo.set(c, Math.max(ultimo.get(c) ?? -Infinity, t)); };
    for (const k of claves.m1) {
      if (!Array.isArray(k)) continue;
      if (k[1] + 3600 <= ahora - RETENCION_S.m1) borrar.m1.push(k);
      else anotar(k[0], k[1] + 3600);
    }
    for (const [c, t] of claves.m15) {
      if (t !== null && t < ahora - RETENCION_S.m15) borrar.m15.push(c);
      else anotar(c, t ?? 0);
    }
    for (const k of claves.fotos) {
      if (!Array.isArray(k)) continue;
      if (k[1] < ahora - RETENCION_S.fotos) borrar.fotos.push(k);
      else anotar(k[0], k[1]);
    }
    const fuera = [];
    if (ultimo.size > MAX_MINTS) {
      const candidatos = [...ultimo].filter(([c]) => !vive.has(c)).sort((a, b) => (a[1] - b[1]) || (a[0] < b[0] ? -1 : 1));
      for (const [c] of candidatos.slice(0, ultimo.size - MAX_MINTS)) fuera.push(c);
      const sale = new Set(fuera);
      for (const k of claves.m1) if (Array.isArray(k) && sale.has(k[0])) borrar.m1.push(k);
      for (const [c] of claves.m15) if (sale.has(c)) borrar.m15.push(c);
      for (const k of claves.fotos) if (Array.isArray(k) && sale.has(k[0])) borrar.fotos.push(k);
    }
    const n = borrar.m1.length + borrar.m15.length + borrar.fotos.length;
    if (!n) return { borrados: 0, mints_fuera: fuera };
    const r = await this.transaccion(ALMACENES, 'readwrite', (tx) => {
      for (const almacen of ALMACENES) {
        const a = tx.objectStore(almacen);
        for (const k of new Set(borrar[almacen].map((x) => JSON.stringify(x)))) a.delete(JSON.parse(k));
      }
    });
    return { borrados: r ? n : 0, mints_fuera: r ? fuera : [] };
  }

  /** navigator.storage.persist() una sola vez, con la PWA instalada (§3.6 y §7.6). Devuelve si se pidió. */
  async persistir(instalada, almacenamiento = global('navigator')?.storage) {
    try {
      if (!instalada || this.leerLocal(CLAVES.persistido, false) === true) return false;
      if (!almacenamiento || typeof almacenamiento.persist !== 'function') return false;
      this.escribirLocal(CLAVES.persistido, true);
      await almacenamiento.persist();
      return true;
    } catch {
      return false;
    }
  }
}

let porDefecto = null;
/** El almacén del navegador (se crea al primer uso). */
export function almacen() {
  if (!porDefecto) porDefecto = new Almacen();
  return porDefecto;
}
