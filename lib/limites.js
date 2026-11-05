// Limitadores por fuente (§5.4, §5.5 y §8.4 de spec-radar-pro.md): uno por fuente, compartidos por todas las rutas
// de api/radar.js (D18). Son de la instancia: sin un almacén no hay un tope global (§12).
//
// Cada limitador cuenta las llamadas de una ventana deslizante y, si la fuente lo pide, deja una separación mínima
// entre llamadas y una pausa tras un 429. Las prioridades (0 es la más alta) sirven de dos formas:
// - en la cola: cuando se libera un hueco, pasa primero la de más prioridad;
// - en el cupo: las prioridades bajas no pueden llenar la ventana entera («reserva»). Por ejemplo, en Jupiter sin
//   clave (4 cada 10 s) las tareas P3 y P4 dejan 1 hueco libre y las P5 y P6 dejan 2: así, si alguien está en
//   respaldo, se quedan sin hueco primero las listas y la búsqueda, y nunca el precio ni search del universo. En
//   DexScreener el Radar GTA (P3) deja 3: solo entra cuando los lotes del universo no llenan la ventana, y así la
//   ficha (P1) casi siempre tiene hueco.
// Quien no alcanza hueco dentro de su espera máxima sale con ErrorLimite{reintento_s} y no se llama a la fuente.
import { ahora, dormir } from './reloj.js';

export const NOMBRES_FUENTE = Object.freeze({ jup: 'Jupiter', dex: 'DexScreener', gt: 'GeckoTerminal', bin: 'Binance',
  binf: 'Binance futuros', cg: 'CoinGecko', yahoo: 'Yahoo Finance' });

/** No hay hueco en el limitador (o la fuente respondió 429): no se llamó, o no hay que insistir. */
export class ErrorLimite extends Error {
  constructor(fuente, reintento_s, causa = null) {
    super(causa || `límite de ${NOMBRES_FUENTE[fuente] || fuente}`);
    this.name = 'ErrorLimite';
    this.fuente = fuente;
    this.reintento_s = Math.max(1, Math.ceil(Number.isFinite(reintento_s) ? reintento_s : 10));
    this.limite = true;
  }
}

export class Limitador {
  /** maximo llamadas cada ventana_s; separacion_s entre dos llamadas; pausa429_s tras un 429 (si la respuesta no
   *  dice otra); reserva = [[desde_prioridad, huecos que deja libres], …]. */
  constructor({ fuente, maximo, ventana_s, separacion_s = 0, pausa429_s = 60, reserva = [] }) {
    this.fuente = fuente;
    this.maximo = maximo;
    this.ventana_s = ventana_s;
    this.separacion_s = separacion_s;
    this.pausa429_s = pausa429_s;
    this.reserva = [...reserva].sort((a, b) => a[0] - b[0]);
    this.marcas = [];          // horas de las llamadas (las del último minuto, o de la ventana si es más larga)
    this.ultima = null;
    this.pausa_hasta = 0;
    this.restantes = null;     // x-ratelimit-remaining (Jupiter)
    this.reset = null;         // x-ratelimit-reset (epoch s)
    this.cola = [];
    this.n = 0;
    this.programado = false;
  }

  /** Cuántas llamadas de la ventana puede ocupar una prioridad. */
  cupo(prioridad) {
    let deja = 0;
    for (const [desde, huecos] of this.reserva) if (prioridad >= desde) deja = huecos;
    return Math.max(1, this.maximo - deja);
  }

  podar(t) {
    const limite = t - Math.max(this.ventana_s, 60);
    while (this.marcas.length && this.marcas[0] <= limite) this.marcas.shift();
  }

  // La primera hora ≥ t en la que cabe una llamada de esa prioridad, con estas marcas.
  cuandoCon(t, prioridad, marcas, ultima) {
    let h = Math.max(t, this.pausa_hasta);
    if (this.separacion_s > 0 && ultima !== null) h = Math.max(h, ultima + this.separacion_s);
    // La fuente dijo que no quedan llamadas hasta `reset` (cupo por IP compartido con otros proyectos).
    if (this.restantes !== null && this.restantes <= 0 && this.reset !== null && h < this.reset + 0.5) {
      h = Math.min(this.reset + 0.5, t + 15);
    }
    const cupo = this.cupo(prioridad);
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const dentro = marcas.filter((m) => m > h - this.ventana_s);
      if (dentro.length < cupo) break;
      h = Math.max(h, dentro[dentro.length - cupo] + this.ventana_s);
    }
    return h;
  }

  cuando(t, prioridad) {
    return this.cuandoCon(t, prioridad, this.marcas, this.ultima);
  }

  anotar(t) {
    this.marcas.push(t);
    this.ultima = t;
  }

  /** Espera hueco (como mucho espera_max_ms) y lo ocupa; si no lo hay a tiempo, ErrorLimite. */
  pedir(prioridad = 5, espera_max_ms = 1000) {
    const t = ahora();
    this.podar(t);
    if (!this.cola.length && this.cuando(t, prioridad) <= t) {
      this.anotar(t);
      return Promise.resolve();
    }
    return new Promise((resolver, rechazar) => {
      this.cola.push({ prioridad, orden: this.n++, limite: t + Math.max(0, espera_max_ms) / 1000, resolver, rechazar });
      this.cola.sort((a, b) => a.prioridad - b.prioridad || a.orden - b.orden);
      this.programar();
    });
  }

  programar() {
    const t = ahora();
    this.podar(t);
    while (this.cola.length && this.cuando(t, this.cola[0].prioridad) <= t) {
      const w = this.cola.shift();
      this.anotar(t);
      w.resolver();
    }
    // Quien no tendrá hueco antes de su límite sale ya (la cola va en orden de prioridad).
    const marcas = [...this.marcas];
    let ultima = this.ultima;
    let desde = t;
    const quedan = [];
    for (const w of this.cola) {
      const h = this.cuandoCon(desde, w.prioridad, marcas, ultima);
      if (h > w.limite + 1e-9) {
        w.rechazar(new ErrorLimite(this.fuente, h - t));
        continue;
      }
      marcas.push(h);
      ultima = h;
      desde = h;
      quedan.push(w);
    }
    this.cola = quedan;
    if (this.cola.length && !this.programado) {
      const h = this.cuando(t, this.cola[0].prioridad);
      this.programado = true;
      dormir(Math.max(1, (h - t) * 1000)).then(() => {
        this.programado = false;
        this.programar();
      });
    }
  }

  /** La fuente respondió 429 (o 418): nadie la llama hasta que pase la pausa. */
  registrar429(t, pausa_s = this.pausa429_s) {
    this.pausa_hasta = Math.max(this.pausa_hasta, t + pausa_s);
  }

  /** Lo que dijo la fuente de su cupo (cabeceras x-ratelimit-* de Jupiter). */
  observar(restantes, reset) {
    if (Number.isFinite(restantes)) this.restantes = restantes;
    if (Number.isFinite(reset)) this.reset = reset;
  }

  resumen(t = ahora()) {
    this.podar(t);
    return {
      llamadas_10s: this.marcas.filter((m) => m > t - 10).length,
      llamadas_min: this.marcas.filter((m) => m > t - 60).length,
      pausa_s: Math.max(0, Math.round((this.pausa_hasta - t) * 10) / 10),
      restantes: this.restantes,
      cola: this.cola.length,
    };
  }
}

// §5.4. Jupiter: 4 cada 10 s sin clave (la IP es de Vercel y la comparten otros proyectos) y 9 con JUP_API_KEY.
// GeckoTerminal: 6 por minuto con 4 s entre llamadas. DexScreener: 5 cada 10 s. Binance, CoinGecko y Yahoo: holgados,
// con pausa larga tras un 429 (insistir con Binance trae un 418).
const DEFINICIONES = {
  jup: () => ({ maximo: process.env.JUP_API_KEY ? 9 : 4, ventana_s: 10, pausa429_s: 10, reserva: [[3, 1], [5, 2]] }),
  dex: () => ({ maximo: 5, ventana_s: 10, pausa429_s: 60, reserva: [[1, 1], [3, 3]] }),
  gt: () => ({ maximo: 6, ventana_s: 60, separacion_s: 4, pausa429_s: 60, reserva: [[2, 1], [5, 2]] }),
  bin: () => ({ maximo: 10, ventana_s: 10, pausa429_s: 120 }),
  cg: () => ({ maximo: 5, ventana_s: 60, pausa429_s: 120 }),
  yahoo: () => ({ maximo: 2, ventana_s: 60, pausa429_s: 120 }),
};
// Binance futuros (fapi) comparte el limitador de Binance.
const ALIAS = { binf: 'bin' };

let limitadores = new Map();

/** El limitador de una fuente (jup, dex, gt, bin, binf, cg o yahoo). */
export function limitador(fuente) {
  const k = ALIAS[fuente] || fuente;
  if (!DEFINICIONES[k]) throw new Error(`fuente sin limitador: ${fuente}`);
  if (!limitadores.has(k)) limitadores.set(k, new Limitador({ fuente: k, ...DEFINICIONES[k]() }));
  return limitadores.get(k);
}

/** Vuelve a crear todos los limitadores (solo las pruebas; también relee JUP_API_KEY). */
export function reiniciarLimites() {
  limitadores = new Map();
}
