// Anillos de cierres del navegador (§3.4 y §3.6 de spec-radar-pro.md): por mint, hasta 1440 cierres de 1 min
// (24 h) y 672 de 15 min (7 d). Un cierre es [inicio_del_minuto (o del cuarto de hora), último precio en él].
//
// - cerrar(historial, ahora) pasa al anillo m1 los minutos ya terminados del Historial (y de ahí, al m15, los
//   cuartos de hora terminados); sembrar() mete cierres de IndexedDB o de velas de 15 min (las ★ en segundo plano).
// - precioEn(mint, t, anillo, s) da el cierre cuyo final (inicio + paso, como las velas) está más cerca de t dentro de
//   ± tol, con tol = max(min(120, s), 0,1 × s) en m1 y max(1800 s, 0,1 × s) en m15 (§2.3 de spec-lapsos-dinero.md);
//   si hay dos a la misma distancia, el anterior. Devuelve la hora de ese final. Si se aleja más de
//   max(min(60, 0,25 × s), 0,02 × s), va con aprox. Sin cierre: motivo «calentando» (la serie no llega) o
//   «sin_fuente» (hueco).
// - inicioTramo(mint, anillo) da t_m1 o t_m15: el final del primer cierre tras el último hueco de 3 o más minutos sin
//   cierre (m1) o de 67 o más cuartos de hora (m15). Los cierres que vienen de velas no se distinguen (en IndexedDB son
//   [t, p], §10 de spec-lapsos-dinero.md): cuentan como propios.
// - exportar()/importar() y tomarCambios() son para almacen.js (IndexedDB: registros por mint y hora en m1, por
//   mint en m15; cada minuto solo se reescriben los que cambiaron).
//
// Módulo ES puro (sin DOM, sin red y sin node:). Ninguna función lanza excepciones.
import { finito } from './validar.js';
import { toleranciaLapso } from './historial.js';

export const ANILLOS = Object.freeze({
  m1: Object.freeze({ paso: 60, maximo: 1440, tolMin: 120 }),
  m15: Object.freeze({ paso: 900, maximo: 672, tolMin: 1800 }),
});
export const MAX_MINTS = 200;
// Cierres seguidos sin dato que cortan el tramo (t_m1 y t_m15, §2.3 de spec-lapsos-dinero.md).
export const CORTE_TRAMO = Object.freeze({ m1: 3, m15: 67 });

const esAnillo = (a) => a === 'm1' || a === 'm15';

/** Tolerancia de precioEn para un lapso de `s` segundos (§2.3 de spec-lapsos-dinero.md): en m1, la del Historial,
 *  max(min(120, s), 0,1 × s) (60 s en 1 min, 2 min hasta 20 min, 24 min en 4 h, 72 min en 12 h); en m15,
 *  max(1800 s, 0,1 × s) (≈ 17 h en 7 d). */
export const tolerancia = (anillo, s) => (anillo === 'm15' ? Math.max(ANILLOS.m15.tolMin, 0.1 * (finito(s) ?? 0)) : toleranciaLapso(s));
/** Desvío a partir del cual el precio va con «≈» (aprox): max(min(60, 0,25 × s), 0,02 × s): 15 s en 1 min, 60 s hasta
 *  50 min, 2 % del lapso después (288 s en 4 h). Es la limiteAprox() de lapsos.js. */
export const limiteAprox = (s) => {
  const x = finito(s);
  return x !== null && x > 0 ? Math.max(Math.min(60, 0.25 * x), 0.02 * x) : 60;
};

// Primer índice con serie[i][0] > t (búsqueda binaria; la serie va en orden de t).
function despues(serie, t) {
  let a = 0, b = serie.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (serie[m][0] > t) b = m;
    else a = m + 1;
  }
  return a;
}

export class Anillos {
  constructor(maximoMints = MAX_MINTS) {
    this.m1 = new Map();            // mint → [[t, p], …] en orden de t
    this.m15 = new Map();
    this.maximoMints = maximoMints;
    this.cambios = { m1: new Map(), m15: new Set() };   // m1: mint → Set de horas con cierres nuevos
  }

  /** Añade (o corrige) el cierre de `anillo` que empieza en t (se alinea al paso). Devuelve si cambió algo. */
  agregar(mint, anillo, t, p) {
    try {
      if (typeof mint !== 'string' || !esAnillo(anillo)) return false;
      t = finito(t);
      p = finito(p);
      if (t === null || p === null || p <= 0) return false;
      const { paso, maximo } = ANILLOS[anillo];
      t = Math.floor(t / paso) * paso;
      let serie = this[anillo].get(mint);
      if (!serie) {
        serie = [];
        this[anillo].set(mint, serie);
      }
      const i = despues(serie, t);
      if (i > 0 && serie[i - 1][0] === t) {
        if (serie[i - 1][1] === p) return false;
        serie[i - 1][1] = p;
      } else {
        serie.splice(i, 0, [t, p]);
        if (serie.length > maximo) serie.splice(0, serie.length - maximo);
      }
      this.anotarCambio(mint, anillo, t);
      return true;
    } catch {
      return false;
    }
  }

  anotarCambio(mint, anillo, t) {
    if (anillo === 'm15') {
      this.cambios.m15.add(mint);
      return;
    }
    const h = Math.floor(t / 3600) * 3600;
    if (!this.cambios.m1.has(mint)) this.cambios.m1.set(mint, new Set());
    this.cambios.m1.get(mint).add(h);
  }

  /** Mete varios cierres [[t, p], …] (IndexedDB, velas de 15 min, …). Devuelve cuántos cambiaron. */
  sembrar(mint, anillo, cierres) {
    if (!Array.isArray(cierres)) return 0;
    let n = 0;
    for (const c of cierres) if (Array.isArray(c) && c.length >= 2 && this.agregar(mint, anillo, c[0], c[1])) n++;
    return n;
  }

  /** Pasa al anillo m1 los minutos terminados del Historial (inicio + 60 ≤ ahora) que aún no estaban, y al m15 los
   *  cuartos de hora terminados (su último cierre de 1 min). Se llama al cerrar cada minuto (o al volver de la
   *  pausa: recupera hasta la hora que guarda el Historial). Devuelve {m1, m15}: cuántos cierres nuevos. */
  cerrar(historial, ahora) {
    const nuevos = { m1: 0, m15: 0 };
    try {
      if (!historial || !(historial.series instanceof Map) || finito(ahora) === null) return nuevos;
      for (const mint of historial.series.keys()) {
        // Se repasan también los 2 últimos minutos ya cerrados: el precio llega con su hora real (8–25 s tarde),
        // así que un punto de un minuto ya cerrado puede llegar después.
        const ultimo = this.ultimo(mint, 'm1');
        for (const [t, p] of historial.cierres(mint, ahora, ultimo ? ultimo[0] - 120 : -Infinity)) {
          if (this.agregar(mint, 'm1', t, p)) nuevos.m1++;
        }
      }
      for (const [mint, serie] of this.m1) {
        const ultimo = this.ultimo(mint, 'm15');
        const desde = ultimo ? ultimo[0] : -Infinity;
        let bloque = null, precio = null;
        const cerrarBloque = () => {
          if (bloque !== null && bloque >= desde && bloque + 900 <= ahora && this.agregar(mint, 'm15', bloque, precio)) nuevos.m15++;
        };
        for (const [t, p] of serie) {
          const b = Math.floor(t / 900) * 900;
          if (b < desde) continue;
          if (b !== bloque) cerrarBloque();
          bloque = b;
          precio = p;
        }
        cerrarBloque();
      }
    } catch {
      // nada
    }
    return nuevos;
  }

  /** El cierre cuyo final (inicio + paso) está más cerca de t (± tolerancia del lapso s): {p, t (ese final), desvio,
   *  aprox, motivo}. Así un cierre de 15 min no esconde 450 s de desfase. Sin cierre, p null y el motivo
   *  («calentando» si la serie empieza después; «sin_fuente» si hay un hueco o la serie acabó antes). */
  precioEn(mint, t, anillo = 'm1', s = 0) {
    const vacio = (motivo) => ({ p: null, t: null, desvio: null, aprox: false, motivo });
    try {
      if (!esAnillo(anillo) || finito(t) === null) return vacio('sin_fuente');
      const serie = this[anillo].get(mint);
      if (!serie || serie.length === 0) return vacio('calentando');
      const { paso } = ANILLOS[anillo];
      const tol = tolerancia(anillo, s);
      const i = despues(serie, t - paso);              // el primero que acaba después de t
      const antes = i > 0 ? serie[i - 1] : null, luego = i < serie.length ? serie[i] : null;
      let elegido = null, fin = null;
      if (antes && t - (antes[0] + paso) <= tol) { elegido = antes; fin = antes[0] + paso; }
      if (luego && luego[0] + paso - t <= tol && (!elegido || luego[0] + paso - t < t - fin)) { elegido = luego; fin = luego[0] + paso; }
      if (!elegido) return vacio(serie[0][0] + paso > t + tol ? 'calentando' : 'sin_fuente');
      const desvio = fin - t;
      return { p: elegido[1], t: fin, desvio, aprox: Math.abs(desvio) > limiteAprox(s), motivo: null };
    } catch {
      return vacio('sin_fuente');
    }
  }

  /** t_m1 o t_m15 (§2.3 de spec-lapsos-dinero.md): el final del primer cierre después del último hueco de
   *  CORTE_TRAMO[anillo] o más cierres seguidos sin dato; null si no hay serie. Se calcula recorriendo la serie. */
  inicioTramo(mint, anillo = 'm1') {
    try {
      const serie = esAnillo(anillo) ? this[anillo].get(mint) : null;
      if (!serie || serie.length === 0) return null;
      const { paso } = ANILLOS[anillo];
      const corte = CORTE_TRAMO[anillo];
      let j = 0;
      for (let i = 1; i < serie.length; i++) if (Math.round((serie[i][0] - serie[i - 1][0]) / paso) - 1 >= corte) j = i;
      return serie[j][0] + paso;
    } catch {
      return null;
    }
  }

  /** Copia de la serie de un anillo ([] si no hay). */
  serie(mint, anillo = 'm1') {
    const s = esAnillo(anillo) ? this[anillo].get(mint) : null;
    return s ? s.map((c) => [c[0], c[1]]) : [];
  }

  /** Los cierres de m1 de una hora (h = inicio de la hora en epoch s), para el registro {c, h, m1} de IndexedDB. */
  horaM1(mint, h) {
    return this.serie(mint, 'm1').filter(([t]) => t >= h && t < h + 3600);
  }

  primero(mint, anillo = 'm1') {
    const s = esAnillo(anillo) ? this[anillo].get(mint) : null;
    return s && s.length ? [s[0][0], s[0][1]] : null;
  }

  ultimo(mint, anillo = 'm1') {
    const s = esAnillo(anillo) ? this[anillo].get(mint) : null;
    return s && s.length ? [s[s.length - 1][0], s[s.length - 1][1]] : null;
  }

  mints() {
    return [...new Set([...this.m1.keys(), ...this.m15.keys()])];
  }

  /** Quita los cierres de más de 24 h (m1) y 7 d (m15), los mints sin cierres y, si hay más de maximoMints, los de
   *  cierre más viejo que no estén en `vivos` (universo, ★ y ficha). Devuelve los mints quitados. */
  purgar(ahora, vivos = null) {
    const quitados = [];
    try {
      const vive = (m) => (vivos instanceof Set || vivos instanceof Map ? vivos.has(m) : Array.isArray(vivos) ? vivos.includes(m) : false);
      for (const anillo of ['m1', 'm15']) {
        const { paso, maximo } = ANILLOS[anillo];
        const limite = ahora - paso * maximo;
        for (const [mint, serie] of [...this[anillo]]) {
          const i = serie.findIndex(([t]) => t >= limite);
          if (i === -1) this[anillo].delete(mint);
          else if (i > 0) serie.splice(0, i);
        }
      }
      const todos = this.mints();
      const sobran = todos.length - this.maximoMints;
      if (sobran > 0) {
        const tUlt = (m) => Math.max(this.ultimo(m, 'm1')?.[0] ?? -Infinity, this.ultimo(m, 'm15')?.[0] ?? -Infinity);
        const candidatos = todos.filter((m) => !vive(m)).sort((a, b) => (tUlt(a) - tUlt(b)) || (a < b ? -1 : a > b ? 1 : 0));
        for (const m of candidatos.slice(0, sobran)) {
          this.m1.delete(m);
          this.m15.delete(m);
          quitados.push(m);
        }
      }
    } catch {
      // nada
    }
    return quitados;
  }

  /** {v: 1, m1: {mint: [[t, p], …]}, m15: {…}} de los mints pedidos (todos si no se pasa ninguno). */
  exportar(mints = null) {
    const salida = { v: 1, m1: {}, m15: {} };
    const lista = Array.isArray(mints) ? mints : this.mints();
    for (const anillo of ['m1', 'm15']) {
      for (const m of lista) {
        const s = this.serie(m, anillo);
        if (s.length) Object.defineProperty(salida[anillo], m, { value: s, enumerable: true, writable: true, configurable: true });
      }
    }
    return salida;
  }

  /** Mezcla lo que dio exportar() (o una copia de IndexedDB con la misma forma). Devuelve cuántos cierres entraron. */
  importar(datos) {
    let n = 0;
    try {
      if (!datos || typeof datos !== 'object') return 0;
      for (const anillo of ['m1', 'm15']) {
        const grupo = datos[anillo];
        if (!grupo || typeof grupo !== 'object') continue;
        for (const [m, cierres] of Object.entries(grupo)) n += this.sembrar(m, anillo, cierres);
      }
    } catch {
      // nada
    }
    return n;
  }

  /** Lo que cambió desde la última llamada: {m1: [[mint, h], …], m15: [mint, …]}; deja la cuenta a cero. */
  tomarCambios() {
    const m1 = [];
    for (const [mint, horas] of this.cambios.m1) for (const h of [...horas].sort((a, b) => a - b)) m1.push([mint, h]);
    const m15 = [...this.cambios.m15];
    this.cambios = { m1: new Map(), m15: new Set() };
    return { m1, m15 };
  }
}
