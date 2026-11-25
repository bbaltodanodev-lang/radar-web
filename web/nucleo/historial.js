// Buffer de precios por mint (§3.4 de spec-radar-v2.md y §3.6 de spec-radar-pro.md).
//
// Traducción fiel de la clase Historial de monitor/monitor_v2.py (igual que la de diseno/generar_ejemplos.py):
// mismos métodos en camelCase (agregar, precioHace, sigmaH, spark, purgar) y las mismas operaciones en el mismo
// orden. Radar Pro añade sembrar() (los cierres de 1 min guardados en IndexedDB) y cierres() (los cierres de cada
// minuto, para los anillos), y sigmaDeVelas() (sigma_de_velas de monitor_v2.py: σ con las velas de 1 min).
//
// Módulo ES puro (sin DOM, sin red y sin node:), compartido por el navegador y las funciones de Vercel.
import { desviacionTipica, divEntera, finito, maxPy, redondear } from './validar.js';

export const MAX_PUNTOS = 720;          // 1 h a 5 s
export const MAX_SERIES = 150;
export const HUECO_TRAMO_S = 60;        // un hueco de más de 60 s entre dos puntos corta el tramo (t_hist)

/** Lo más lejos (s) que puede estar el precio de entonces del momento justo (spec-lapsos-dinero.md §2.3):
 *  max(min(120, s), 0,1 × s): 60 s en 1 min, 120 s hasta 20 min, 10 % del lapso después; 120 si s no vale. Es la
 *  tolerancia() de lapsos.js y de monitor_v2.py. */
export function toleranciaLapso(s) {
  const x = finito(s);
  return x !== null && x > 0 ? Math.max(Math.min(120, x), 0.1 * x) : 120;
}

// Lo que se pasa como `vivos` a purgar(): Set, lista, Map u objeto.
function enVivos(vivos, mint) {
  if (!vivos) return false;
  if (vivos instanceof Set || vivos instanceof Map) return vivos.has(mint);
  if (Array.isArray(vivos)) return vivos.includes(mint);
  if (typeof vivos === 'object') return Object.prototype.hasOwnProperty.call(vivos, mint);
  return false;
}

export class Historial {
  /** series: Map mint → [[t, precio], …] en orden de t (como mucho 720). */
  constructor(maximoSeries = MAX_SERIES) {
    this.series = new Map();
    this.maximoSeries = maximoSeries;
  }

  /** Añade [t, precio]. Lo ignora si precio ≤ 0 o si t ≤ último t + 4. Como mucho 720 puntos (1 h a 5 s). */
  agregar(mint, t, precio) {
    t = finito(t);
    precio = finito(precio);
    if (t === null || precio === null || precio <= 0) return;
    let serie = this.series.get(mint);
    if (serie === undefined) {
      serie = [];
      this.series.set(mint, serie);
    } else if (t <= serie[serie.length - 1][0] + 4) {
      return;
    }
    serie.push([t, precio]);
    if (serie.length > MAX_PUNTOS) serie.shift();
  }

  /** Último precio en o antes de ahora − segundos, si la serie empieza en o antes de ese momento; si no, null. */
  precioHace(mint, segundos, ahora) {
    const serie = this.series.get(mint);
    if (!serie || serie.length === 0) return null;
    const limite = ahora - segundos;
    if (serie[0][0] > limite) return null;
    for (let i = serie.length - 1; i >= 0; i--) if (serie[i][0] <= limite) return serie[i][1];
    return null;
  }

  /** [t, precio] del último punto con t ≤ tRef − s, si la serie empieza en o antes de ese momento y el punto está a
   *  toleranciaLapso(s) o menos de él (punto_hace de monitor_v2.py, L6 y L7 de spec-lapsos-dinero.md). Si no, null:
   *  tras un hueco (la pestaña dormida 2 h), el precio de hace 2 h no vale como el de «hace 5 min». */
  puntoHace(mint, s, tRef) {
    const serie = this.series.get(mint);
    s = finito(s);
    tRef = finito(tRef);
    if (!serie || serie.length === 0 || s === null || tRef === null) return null;
    const obj = tRef - s;
    if (serie[0][0] > obj) return null;
    for (let i = serie.length - 1; i >= 0; i--) {
      if (serie[i][0] <= obj) return obj - serie[i][0] <= toleranciaLapso(s) ? [serie[i][0], serie[i][1]] : null;
    }
    return null;
  }

  /** t_hist (§2.3 de spec-lapsos-dinero.md): hora del primer punto después del último hueco de más de 60 s entre dos
   *  puntos; null si no hay serie. Se calcula recorriendo la serie. */
  inicioTramo(mint) {
    return inicioTramoSerie(this.series.get(mint));
  }

  /** σ por hora: último precio de cada minuto de la última hora, rendimientos log solo entre minutos seguidos;
   *  con ≥ 20 rendimientos, desviación típica muestral (n − 1) × √60. Si no, null. */
  sigmaH(mint, ahora) {
    const serie = this.series.get(mint);
    if (!serie || serie.length === 0) return null;
    const minutos = new Map();
    for (const [t, p] of serie) if (ahora - 3600 < t && t <= ahora) minutos.set(Math.floor(t / 60), p);
    const claves = [...minutos.keys()].sort((a, b) => a - b);
    const rend = [];
    for (const k of claves) if (minutos.has(k - 1)) rend.push(Math.log(minutos.get(k) / minutos.get(k - 1)));
    if (rend.length < 20) return null;
    return desviacionTipica(rend) * Math.sqrt(60);
  }

  /** {t0, paso, p}: último precio en o antes de cada instante ahora − k·paso (de ahora − 3600 a ahora), en %
   *  respecto al último precio (que vale 0,0), con 1 decimal. Si la serie tiene menos de 1 h, empieza en el primer
   *  instante con datos y ajusta t0. Con menos de 3 puntos (en la serie o en el spark), null. */
  spark(mint, ahora, paso = 150, puntos = 25) {
    const serie = this.series.get(mint);
    if (!serie || serie.length === 0) return null;
    const pts = serie.filter((x) => x[0] <= ahora);
    if (pts.length < 3) return null;
    const ultimo = pts[pts.length - 1][1];
    const n = Math.trunc(divEntera(ahora - maxPy(ahora - paso * (puntos - 1), pts[0][0]), paso));
    if (!(n + 1 >= 3)) return null;
    const t0 = ahora - n * paso;
    const valores = [];
    let j = 0;
    for (let k = 0; k <= n; k++) {
      const t = t0 + k * paso;
      while (j + 1 < pts.length && pts[j + 1][0] <= t) j++;
      valores.push(redondear((pts[j][1] / ultimo - 1) * 100, 1) + 0);   // + 0: nunca «-0»
    }
    return { t0: redondear(t0, 1), paso, p: valores };
  }

  /** Borra las series sin puntos en 3600 s que no están en vivos; con más de maximoSeries, las más viejas. */
  purgar(ahora, vivos) {
    for (const [mint, serie] of [...this.series]) {
      if (!enVivos(vivos, mint) && (serie.length === 0 || serie[serie.length - 1][0] < ahora - 3600)) {
        this.series.delete(mint);
      }
    }
    const sobran = this.series.size - this.maximoSeries;
    if (sobran > 0) {
      const candidatas = [...this.series]
        .filter(([m]) => !enVivos(vivos, m))
        .map(([m, s]) => [s[s.length - 1][0], m])
        .sort((a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      for (const [, mint] of candidatas.slice(0, sobran)) this.series.delete(mint);
    }
  }

  /** Siembra cierres [[t, precio], …] (por ejemplo, los de 1 min de la última hora de IndexedDB, §3.6). Se mezclan
   *  con lo que ya haya en orden de t y se aplica la regla de agregar() (precio > 0 y t > último + 4); se quedan
   *  los 720 más nuevos. Devuelve cuántos puntos tiene la serie. */
  sembrar(mint, cierres) {
    if (!Array.isArray(cierres)) return this.series.get(mint)?.length ?? 0;
    const todos = [...(this.series.get(mint) || [])];
    for (const c of cierres) {
      if (!Array.isArray(c) || c.length < 2) continue;
      const t = finito(c[0]), p = finito(c[1]);
      if (t !== null && p !== null && p > 0) todos.push([t, p]);
    }
    todos.sort((a, b) => a[0] - b[0]);
    const serie = [];
    for (const [t, p] of todos) {
      if (serie.length === 0 || t > serie[serie.length - 1][0] + 4) serie.push([t, p]);
    }
    if (serie.length === 0) return 0;
    this.series.set(mint, serie.slice(-MAX_PUNTOS));
    return this.series.get(mint).length;
  }

  /** Cierres de 1 min de la serie: [[inicio_del_minuto, último precio de ese minuto], …], solo de los minutos ya
   *  terminados antes de `hasta` (inicio + 60 ≤ hasta) y posteriores a `desde` (inicio > desde). */
  cierres(mint, hasta = Infinity, desde = -Infinity) {
    const serie = this.series.get(mint);
    if (!serie) return [];
    const salida = [];
    for (const [t, p] of serie) {
      const m = Math.floor(t / 60) * 60;
      if (m + 60 > hasta || m <= desde) continue;
      if (salida.length > 0 && salida[salida.length - 1][0] === m) salida[salida.length - 1][1] = p;
      else salida.push([m, p]);
    }
    return salida;
  }

  /** [t, precio] del último punto, o null. */
  ultimo(mint) {
    const serie = this.series.get(mint);
    return serie && serie.length > 0 ? [...serie[serie.length - 1]] : null;
  }
}

/** t_hist de una serie [[t, p], …] en orden de t (o null): el primer punto tras el último hueco de más de 60 s. */
export function inicioTramoSerie(serie) {
  if (!Array.isArray(serie) || serie.length === 0) return null;
  let j = 0;
  for (let i = 1; i < serie.length; i++) if (serie[i][0] - serie[i - 1][0] > HUECO_TRAMO_S) j = i;
  return finito(serie[j][0]);
}

/** sigma_de_velas (monitor_v2.py): σ por hora con las velas de 1 min de la ficha ([ts, o, h, l, c, v]): cierres
 *  de la última hora, rendimientos log solo entre minutos seguidos y, con ≥ 20, desviación típica × √60. Si no,
 *  null. Nunca lanza. */
export function sigmaDeVelas(puntos, ahora) {
  if (!Array.isArray(puntos)) return null;
  const cierres = new Map();
  for (const p of puntos) {
    if (!Array.isArray(p) || p.length < 5) continue;
    const ts = finito(p[0]), c = finito(p[4]);
    if (ts === null || c === null) continue;
    if (ahora - 3600 < ts && ts <= ahora && c > 0) cierres.set(Math.floor(Math.trunc(ts) / 60), c);
  }
  const claves = [...cierres.keys()].sort((a, b) => a - b);
  const rend = [];
  for (const k of claves) if (cierres.has(k - 1)) rend.push(Math.log(cierres.get(k) / cierres.get(k - 1)));
  if (rend.length < 20) return null;
  return desviacionTipica(rend) * Math.sqrt(60);
}
