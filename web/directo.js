// Llamadas directas del navegador a Jupiter (§1.4, §2.17, §5.2 y §5.3 de spec-radar-pro.md): el precio (price v3),
// la cotización de compra y venta (swap/v1/quote, solo lectura: nunca se firma ni se envía nada) y el slot.
//
// - CupoJupiter: el cupo propio del navegador (como mucho 3 llamadas cada 10 s), lo que dicen las cabeceras
//   x-ratelimit-remaining y x-ratelimit-reset, las pausas tras un 429 y los modos: «directo», «respaldo» (el precio
//   va por /api/precios porque la red ya gasta el cupo: el monitor en casa o la red móvil) y «sonda» (al terminar la
//   espera, dos sondas separadas 10 s; solo si las dos dan restantes ≥ 3 se vuelve a directo). Las esperas crecen
//   5 → 10 → 20 → 60 min si vuelve a caer antes de 60 min seguidos en directo, y se guardan en
//   localStorage['radar2.cupo'] para que una recarga no vuelva a castigar el cupo. Si Jupiter no responde por la red
//   (DNS, un bloqueador o una red que lo corta), tras el reintento de §5.3 (y tras probar api.jup.ag si se puede)
//   también se pasa a respaldo: el precio sigue llegando por la nube.
// - Directo: la cola de huecos con prioridades (0 precio, 1 cotización de la ficha, 2 verificación de venta,
//   3 slot): si no hay hueco, la de menor prioridad espera. Pide precios, cotiza y lee el slot.
// - Verificador: la verificación de venta del dispositivo (§3.4 de la v2 adaptado, §5.2): qué moneda toca, el
//   resultado ({ok, t, r, m, app, fallos, trampa}), las compras sin ruta y las monedas apartadas.
//
// Solo llama a lite-api.jup.ag (o a api.jup.ag sin clave si lite-api falla y P0-10 confirmó su CORS). Nunca manda
// una clave de API. Nunca toca el DOM. Ninguna función pública lanza, salvo las que dicen que lanzan un ErrorJupiter.
import { comisionPool, idaVueltaPool, profundidad } from './modelo.js';
import { ESTABLES, SOL_MINT } from './nucleo/precio.js';
import { MONTOS, esMint } from './nucleo/validar.js';

export const USDC = ESTABLES[0];
export const BASES = Object.freeze({ lite: 'https://lite-api.jup.ag', api: 'https://api.jup.ag' });
export const TOPE_10S = 3;                 // llamadas propias como mucho en 10 s
export const ESPERAS_MIN = Object.freeze([5, 10, 20, 60]);
export const DIRECTO_SEGUIDO_S = 3600;     // tras 60 min seguidos en directo, la espera vuelve a 5 min
export const SEPARACION_SONDAS_S = 10;
export const PRIORIDADES = Object.freeze({ precio: 0, ficha: 1, venta: 2, slot: 3 });
export const COMPRA_VALE_S = 20;           // una compra cotizada cuya venta no salió se reutiliza 20 s
export const RENOVAR_VENTA_S = 510;        // venta_max − 2 × 45 s: se renueva antes de caducar
export const APARTAR_SIN_RUTA_S = 1800;
export const TIEMPO_LIMITE_MS = 8000;
export const SLIPPAGE_BPS = 300;
export const FALLOS_RED_RESPALDO = 2;      // un error de red y su reintento (§5.3): después, el precio va por la nube
const CLAVE_CUPO = 'radar2.cupo';
const MODOS = ['directo', 'respaldo', 'sonda'];

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}
const acotar = (x, a, b) => Math.min(b, Math.max(a, x));

/** El error de una llamada a Jupiter que no dice nada de la ruta: 429, 5xx, red, tiempo agotado o sin hueco. */
export class ErrorJupiter extends Error {
  constructor(causa, estado = null) {
    super(causa);
    this.name = 'ErrorJupiter';
    this.causa = causa;
    this.estado = estado;
  }
}

function cabecera(respuesta, nombre) {
  try {
    return respuesta?.headers?.get ? respuesta.headers.get(nombre) : null;
  } catch {
    return null;   // cabecera no expuesta por CORS
  }
}

// ------------------------------------------------------------------ cupo
export class CupoJupiter {
  /** opciones: {almacen (con leerLocal y escribirLocal), ahora: () => s}. */
  constructor({ almacen = null, ahora = () => Date.now() / 1000 } = {}) {
    this.almacen = almacen;
    this.reloj = ahora;
    this.propias = [];         // horas de las llamadas propias (se guardan 10 min, para medir el gasto)
    this.restantes = null;     // x-ratelimit-remaining
    this.reset = null;         // x-ratelimit-reset (epoch s)
    this.pausaHasta = 0;
    this.r429 = [];
    this.bajos = 0;            // respuestas seguidas con restantes ≤ 1
    this.fallos = 0;           // errores seguidos (red o 5xx)
    this.modo = 'directo';
    this.nivel = 0;            // índice en ESPERAS_MIN
    this.hasta = null;         // fin de la espera en respaldo
    this.tDirecto = null;      // desde cuándo está en directo (tras volver de respaldo)
    this.sondas = [];          // horas de las sondas buenas
    this.cambios = 0;          // veces que cambió de modo (para las pruebas y ?medir=1)
    this.cargar();
  }

  cargar() {
    const g = this.almacen ? this.almacen.leerLocal(CLAVE_CUPO, null) : null;
    if (!esObj(g)) return;
    const ahora = this.reloj();
    if (num(g.nivel)) this.nivel = acotar(Math.floor(g.nivel), 0, ESPERAS_MIN.length - 1);
    if (num(g.t_directo)) this.tDirecto = g.t_directo;
    if ((g.modo === 'respaldo' || g.modo === 'sonda') && num(g.hasta)) {
      this.hasta = g.hasta;
      this.modo = g.hasta > ahora ? 'respaldo' : 'sonda';
    }
  }

  guardar() {
    if (!this.almacen) return;
    this.almacen.escribirLocal(CLAVE_CUPO, { modo: this.modo, nivel: this.nivel, hasta: this.hasta, t_directo: this.tDirecto });
  }

  llamadas10s(ahora) {
    let n = 0;
    for (const t of this.propias) if (t > ahora - 10) n++;
    return n;
  }

  /** ¿Puede salir una llamada (o `n` seguidas) ahora? Las tres condiciones de §5.3: sin pausa, menos de 3 propias en
   *  10 s y restantes desconocido, ≥ 2 o ya pasado el reset. La prioridad decide en la cola (Directo.hueco). */
  puede(prioridad, ahora, n = 1) {
    if (!(ahora >= this.pausaHasta)) return false;
    if (this.llamadas10s(ahora) + n > TOPE_10S) return false;
    return this.restantes === null || this.restantes >= 2 || (num(this.reset) && ahora >= this.reset + 0.5);
  }

  /** La primera hora en la que puede() podría ser verdadero (para no revisar a ciegas). */
  proximoHueco(ahora, n = 1) {
    let t = Math.max(ahora, this.pausaHasta);
    const ventana = this.propias.filter((x) => x > ahora - 10).sort((a, b) => a - b);
    const sobran = ventana.length + n - TOPE_10S;
    if (sobran > 0) t = Math.max(t, ventana[sobran - 1] + 10 + 0.001);
    if (this.restantes !== null && this.restantes < 2) t = Math.max(t, num(this.reset) ? this.reset + 0.5 : ahora + 10);
    return t;
  }

  tomar(ahora) {
    this.propias.push(ahora);
    while (this.propias.length && this.propias[0] < ahora - 600) this.propias.shift();
  }

  /** Lee las cabeceras de una respuesta de Jupiter y aplica §5.3. Devuelve el modo resultante. */
  registrar(respuesta, ahora) {
    const estado = numero(respuesta?.status);
    const restantes = numero(cabecera(respuesta, 'x-ratelimit-remaining'));
    const reset = numero(cabecera(respuesta, 'x-ratelimit-reset'));
    if (restantes !== null) this.restantes = restantes;
    if (reset !== null) this.reset = reset;
    this.bajos = restantes !== null && restantes <= 1 ? this.bajos + 1 : 0;
    if (estado === 429) {
      this.pausaHasta = ahora + (reset !== null ? acotar(reset + 0.5 - ahora, 1, 15) : 10);
      this.r429.push(ahora);
    }
    this.r429 = this.r429.filter((t) => t > ahora - 120);
    this.fallos = estado !== null && estado >= 500 ? this.fallos + 1 : 0;
    if (this.modo === 'sonda') {
      const buena = estado === 200 && (restantes === null || restantes >= 3);
      if (!buena) {
        this.entrarRespaldo(ahora, true);
      } else {
        this.sondas.push(ahora);
        if (this.sondas.length >= 2 && this.sondas[this.sondas.length - 1] - this.sondas[0] >= SEPARACION_SONDAS_S - 0.5) {
          this.volverDirecto(ahora);
        }
      }
    } else if (this.modo === 'directo' && (this.r429.length >= 2 || this.bajos >= 3)) {
      this.entrarRespaldo(ahora, false);
    }
    return this.modo;
  }

  /** Un error de red (o un tiempo agotado): no dice nada del cupo. En una sonda cuenta como sonda mala. */
  errorRed(ahora) {
    this.fallos++;
    if (this.modo === 'sonda') this.entrarRespaldo(ahora, true);
  }

  entrarRespaldo(ahora, sondaMala) {
    if (sondaMala) {
      this.nivel = Math.min(this.nivel + 1, ESPERAS_MIN.length - 1);
    } else if (this.tDirecto !== null && ahora - this.tDirecto < DIRECTO_SEGUIDO_S) {
      this.nivel = Math.min(this.nivel + 1, ESPERAS_MIN.length - 1);   // vuelve a caer antes de 60 min en directo
    } else {
      this.nivel = 0;
    }
    this.modo = 'respaldo';
    this.hasta = ahora + ESPERAS_MIN[this.nivel] * 60;
    this.sondas = [];
    this.bajos = 0;
    this.cambios++;
    this.guardar();
  }

  volverDirecto(ahora) {
    this.modo = 'directo';
    this.hasta = null;
    this.tDirecto = ahora;
    this.sondas = [];
    this.bajos = 0;
    this.r429 = [];
    this.cambios++;
    this.guardar();
  }

  /** Pasa el tiempo: termina la espera (→ sonda) y, tras 60 min seguidos en directo, la espera vuelve a 5 min. */
  revisar(ahora) {
    if (this.modo === 'respaldo' && num(this.hasta) && ahora >= this.hasta) {
      this.modo = 'sonda';
      this.sondas = [];
      this.cambios++;
      this.guardar();
    } else if (this.modo === 'directo' && this.nivel > 0 && this.tDirecto !== null && ahora - this.tDirecto >= DIRECTO_SEGUIDO_S) {
      this.nivel = 0;
      this.guardar();
    }
    return this.modo;
  }

  /** ¿Toca una sonda? (modo sonda y la anterior hace ≥ 10 s). */
  tocaSonda(ahora) {
    if (this.modo !== 'sonda') return false;
    const ultima = this.sondas[this.sondas.length - 1];
    return ultima === undefined || ahora - ultima >= SEPARACION_SONDAS_S;
  }

  /** Llamadas propias en los últimos `s` segundos. */
  gasto(ahora, s = 60) {
    return this.propias.filter((t) => t > ahora - s).length;
  }

  resumen(ahora) {
    return {
      modo: this.modo,
      restantes: this.restantes,
      pausa_s: Math.max(0, Math.ceil(this.pausaHasta - ahora)),
      llamadas_10s: this.llamadas10s(ahora),
      vuelve_s: this.modo === 'respaldo' && num(this.hasta) ? Math.max(0, Math.ceil(this.hasta - ahora)) : null,
      espera_min: ESPERAS_MIN[this.nivel],
      fallos: this.fallos,
    };
  }
}

// ------------------------------------------------------------------ ids y URLs
/** Los ids del precio directo (§5.2), como mucho `maximo`: SOL; la ficha; las SÍ; las pre-SÍ; las filas visibles, de
 *  arriba abajo; las ★ (como mucho 10); el resto (el filtro actual o el universo). Sin repetir y solo contratos. */
export function ordenIds({ ficha = null, si = [], presi = [], visibles = [], seguidas = [], resto = [] } = {}, maximo = 50) {
  const ids = [SOL_MINT];
  const vistos = new Set(ids);
  const meter = (lista, tope = Infinity) => {
    let n = 0;
    for (const c of Array.isArray(lista) ? lista : [lista]) {
      if (ids.length >= maximo || n >= tope) return;
      if (!esMint(c) || vistos.has(c)) continue;
      vistos.add(c);
      ids.push(c);
      n++;
    }
  };
  if (ficha) meter([ficha]);
  meter(si);
  meter(presi);
  meter(visibles);
  meter(seguidas, 10);
  meter(resto);
  return ids;
}

/** El monto estándar más cercano (para /api/venta, que solo acepta 10, 25, 50, 100, 250, 500 o 1000). */
export function montoEstandar(m) {
  const x = numero(m);
  if (x === null || x <= 0) return 100;
  let mejor = MONTOS[0];
  for (const v of MONTOS) if (Math.abs(v - x) < Math.abs(mejor - x)) mejor = v;
  return mejor;
}

export const lamportsDe = (m, solUsd) => Math.round((m / solUsd) * 1e9);
const dexesDe = (pump) => (pump ? '&dexes=Pump.fun,Pump.fun%20Amm' : '');
export const urlPrecios = (base, ids) => `${base}/price/v3?ids=${ids.join(',')}`;
export const urlCompra = (base, c, lamports, pump) =>
  `${base}/swap/v1/quote?inputMint=${SOL_MINT}&outputMint=${c}&amount=${lamports}&slippageBps=${SLIPPAGE_BPS}${dexesDe(pump)}`;
export const urlVenta = (base, c, cantidad, pump) =>
  `${base}/swap/v1/quote?inputMint=${c}&outputMint=${SOL_MINT}&amount=${cantidad}&slippageBps=${SLIPPAGE_BPS}${dexesDe(pump)}`;
export const urlSlot = (base) => `${base}/swap/v1/quote?inputMint=${SOL_MINT}&outputMint=${USDC}&amount=1000000&slippageBps=50`;

// ------------------------------------------------------------------ verificación de venta
export class Verificador {
  constructor() {
    this.ventas = new Map();   // mint → {ok, t, r, m, app, fallos, trampa, sin_ruta, apartada_hasta, t_intento}
    this.compras = new Map();  // `${c}|${m}|${app}|${pump}` → {compra, t}
    this.reintento = null;     // la moneda cuya verificación falló por la red: va primero en la siguiente pasada
  }

  /** La venta del dispositivo con la forma del ent ({ok, t, r, m, app, fallos, trampa}), o null. */
  venta(c) {
    const v = this.ventas.get(c);
    if (!v || v.t === null || v.t === undefined) return null;
    return { ok: v.ok, t: v.t, r: v.r, m: v.m, app: v.app, fallos: v.fallos, trampa: v.trampa };
  }

  apartada(c, ahora) {
    const v = this.ventas.get(c);
    return Boolean(v && num(v.apartada_hasta) && v.apartada_hasta > ahora);
  }

  /** Hora del último intento (cotización hecha o compra sin ruta), o null. */
  ultimoIntento(c) {
    const v = this.ventas.get(c);
    if (!v) return null;
    const ts = [v.t, v.t_intento].filter(num);
    return ts.length ? Math.max(...ts) : null;
  }

  /** Guarda una cotización con ruta de compra: ok, r, fallos y la marca de trampa (r < venta_trampa × la ida y
   *  vuelta que espera el modelo para ese pool). `ent` es el de la moneda, `S` el precio de SOL y `cfg` la decisión. */
  guardar(c, resultado, { ent = null, S = null, cfg = null } = {}) {
    const previa = this.ventas.get(c) || {};
    const ok = resultado?.venta_ok === true;
    const r = ok && num(resultado.r) ? resultado.r : null;
    let trampa = false;
    if (ok && ent) {
      try {
        const m = numero(resultado.m);
        const ida = idaVueltaPool(m, profundidad(ent, S, cfg).X, comisionPool(ent, S, cfg));
        const u = esObj(cfg?.umbrales) && num(cfg.umbrales.venta_trampa) ? cfg.umbrales.venta_trampa : 0.75;
        trampa = Boolean(ida !== null && r !== null && r < u * ida);
      } catch {
        trampa = false;   // sin cuenta de trampa, la venta se guarda igual
      }
    }
    const v = {
      ok, t: num(resultado?.t) ? resultado.t : null, r, m: resultado?.m ?? null, app: resultado?.app ?? null,
      fallos: ok ? 0 : (num(previa.fallos) ? previa.fallos : 0) + 1, trampa, sin_ruta: 0, apartada_hasta: null,
      t_intento: num(resultado?.t) ? resultado.t : null,
    };
    this.ventas.set(c, v);
    if (this.reintento === c) this.reintento = null;
    return this.venta(c);
  }

  /** La compra no tiene ruta: no es un fallo de venta. Con 2 seguidas, la moneda se aparta 30 min. */
  sinRuta(c, t) {
    const v = { ok: null, t: null, r: null, m: null, app: null, fallos: 0, trampa: false, sin_ruta: 0, apartada_hasta: null, ...(this.ventas.get(c) || {}) };
    v.sin_ruta = (num(v.sin_ruta) ? v.sin_ruta : 0) + 1;
    v.t_intento = t;
    if (v.sin_ruta >= 2) v.apartada_hasta = t + APARTAR_SIN_RUTA_S;
    this.ventas.set(c, v);
    if (this.reintento === c) this.reintento = null;
  }

  /** La moneda que toca verificar (una por pasada), en el orden de §5.2: (1) en SÍ con venta de más de 510 s; (2)
   *  pre-SÍ sin venta vigente; (3) la de la ficha si no se cotizó en 30 s; (4) ★ sin verificar en 10 min; (5) una
   *  con veredicto distinto de NO sin verificar en 30 min. En respaldo, solo (1), (2) y (3). Salta las apartadas.
   *  Dentro de cada grupo, la de verificación más vieja. null si no toca ninguna. */
  elegir({ si = [], presi = [], ficha = null, tCotFicha = null, seguidas = [], noNo = [], respaldo = false } = {}, ahora) {
    const sinVigente = (c) => {
      const v = this.ventas.get(c);
      return !(v && v.ok === true && num(v.t) && ahora - v.t <= RENOVAR_VENTA_S);
    };
    const sinIntento = (s) => (c) => {
      const t = this.ultimoIntento(c);
      return t === null || ahora - t > s;
    };
    const grupos = [
      [si, sinVigente],
      [presi, sinVigente],
      [ficha ? [ficha] : [], () => !(num(tCotFicha) && ahora - tCotFicha <= 30)],
    ];
    if (!respaldo) grupos.push([seguidas, sinIntento(600)], [noNo, sinIntento(1800)]);
    if (this.reintento && !this.apartada(this.reintento, ahora)) {
      for (const [lista, falta] of grupos) if (lista.includes(this.reintento) && falta(this.reintento)) return this.reintento;
    }
    for (const [lista, falta] of grupos) {
      let mejor = null, tMejor = Infinity;
      for (const c of lista) {
        if (!esMint(c) || this.apartada(c, ahora) || !falta(c)) continue;
        const t = this.ultimoIntento(c) ?? -Infinity;
        if (t < tMejor) {
          mejor = c;
          tMejor = t;
        }
      }
      if (mejor) return mejor;
    }
    return null;
  }

  compraGuardada(clave, ahora) {
    for (const [k, v] of this.compras) if (ahora - v.t > COMPRA_VALE_S) this.compras.delete(k);
    return this.compras.get(clave)?.compra ?? null;
  }

  guardarCompra(clave, compra, t) {
    this.compras.set(clave, { compra, t });
    while (this.compras.size > 50) this.compras.delete(this.compras.keys().next().value);
  }

  soltarCompra(clave) {
    this.compras.delete(clave);
  }
}

// ------------------------------------------------------------------ llamadas
export class Directo {
  /** entorno: {fetch, ahora: () => s (hora del servidor), temporizador: {setTimeout, clearTimeout}, almacen,
   *  capacidades: () => {cotizar_directo, jup_expone_cupo, jup_base, jup_api_cors}, enLinea: () => bool,
   *  alSlot: (slot, t) => void}. */
  constructor(entorno = {}) {
    this.fetch = entorno.fetch || ((url, o) => fetch(url, o));
    this.ahora = entorno.ahora || (() => Date.now() / 1000);
    this.temporizador = entorno.temporizador || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id) };
    this.capacidades = entorno.capacidades || (() => ({}));
    this.enLinea = entorno.enLinea || (() => true);
    this.alSlot = entorno.alSlot || (() => {});
    this.cupo = new CupoJupiter({ almacen: entorno.almacen || null, ahora: this.ahora });
    this.verificador = new Verificador();
    this.espera = [];          // cola de huecos: {prioridad, orden, hasta, resolver, rechazar}
    this.orden = 0;
    this.timerCola = null;
    this.fallosBase = 0;       // fallos seguidos de lite-api (red o 404): con 3, se prueba api.jup.ag
    this.fallosRed = 0;        // errores de red seguidos (sin respuesta de Jupiter): con 2, respaldo
    this.apiHasta = 0;         // hasta cuándo se usa api.jup.ag por esos fallos
    this.tUltimaCot = null;    // hora de la última cotización con contextSlot
  }

  /** «lite» o «api» (§2.17): api.jup.ag si version.json lo dice, o si lite-api falló 3 veces seguidas (con red) y
   *  P0-10 confirmó el CORS de api.jup.ag; en ese caso, durante 30 min. */
  base() {
    const cap = this.capacidades() || {};
    if (cap.jup_api_cors === false) return 'lite';
    if (cap.jup_base === 'api') return 'api';
    return cap.jup_api_cors === true && this.ahora() < this.apiHasta ? 'api' : 'lite';
  }

  url() {
    return BASES[this.base()];
  }

  /** Espera un hueco del cupo con esa prioridad (como mucho limiteS s) y lo toma. Las de mayor prioridad (número más
   *  bajo) salen primero. Rechaza con ErrorJupiter('sin hueco') si no llega a tiempo. */
  hueco(prioridad, limiteS = 5) {
    return new Promise((resolver, rechazar) => {
      this.espera.push({ prioridad, orden: this.orden++, hasta: this.ahora() + limiteS, resolver, rechazar });
      this.espera.sort((a, b) => (a.prioridad - b.prioridad) || (a.orden - b.orden));
      this.revisarCola();
    });
  }

  revisarCola() {
    this.temporizador.clearTimeout(this.timerCola);
    this.timerCola = null;
    let ahora = this.ahora();
    for (const w of [...this.espera]) {
      // En respaldo no se llama a Jupiter; en sonda, solo el precio (la sonda).
      const fuera = this.cupo.modo === 'respaldo' || (this.cupo.modo === 'sonda' && w.prioridad !== PRIORIDADES.precio);
      if (ahora > w.hasta || fuera) {
        this.espera.splice(this.espera.indexOf(w), 1);
        w.rechazar(new ErrorJupiter(fuera ? 'respaldo' : 'sin hueco'));
      }
    }
    while (this.espera.length && this.cupo.puede(this.espera[0].prioridad, ahora)) {
      const w = this.espera.shift();
      this.cupo.tomar(ahora);
      w.resolver();
      ahora = this.ahora();
    }
    if (this.espera.length) {
      const proximo = Math.min(this.cupo.proximoHueco(ahora), ...this.espera.map((w) => w.hasta + 0.01));
      const ms = Math.max(20, (proximo - ahora) * 1000);
      this.timerCola = this.temporizador.setTimeout(() => this.revisarCola(), ms);
    }
  }

  /** Suelta las esperas (al pasar a respaldo, pausa u ocultar la pestaña). */
  vaciarCola() {
    for (const w of this.espera.splice(0)) w.rechazar(new ErrorJupiter('cancelada'));
    this.temporizador.clearTimeout(this.timerCola);
    this.timerCola = null;
  }

  // Una llamada a Jupiter: hueco, fetch con tiempo límite y cabeceras al cupo. → {status, datos, t0, t1}. Lanza
  // ErrorJupiter con un 429, un 5xx, un fallo de red o sin hueco; un 4xx vuelve con datos null.
  async pedir(ruta, prioridad, limiteS) {
    await this.hueco(prioridad, limiteS);
    const base = this.base();
    const url = `${BASES[base]}${ruta}`;
    const t0 = this.ahora();
    let r;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const tiempo = this.temporizador.setTimeout(() => { try { ctl?.abort(); } catch { /* nada */ } }, TIEMPO_LIMITE_MS);
    try {
      r = await this.fetch(url, { cache: 'no-store', credentials: 'omit', signal: ctl?.signal });
    } catch {
      this.temporizador.clearTimeout(tiempo);
      const ahora = this.ahora();
      this.cupo.errorRed(ahora);
      this.anotarBase(base, false);
      this.anotarRed(base, ahora);
      throw new ErrorJupiter('red');
    }
    const t1 = this.ahora();
    this.fallosRed = 0;
    this.cupo.registrar(r, t1);
    let datos = null;
    try {
      datos = await r.json();
    } catch {
      datos = null;
    } finally {
      this.temporizador.clearTimeout(tiempo);
    }
    if (r.status === 429) throw new ErrorJupiter('límite de Jupiter', 429);
    if (r.status >= 500) throw new ErrorJupiter('Jupiter no responde', r.status);
    this.anotarBase(base, r.status !== 404 && r.status !== 410);
    return { status: r.status, datos: r.status === 200 ? datos : null, t0, t1 };
  }

  anotarBase(base, bien) {
    if (base !== 'lite') return;
    if (bien) {
      this.fallosBase = 0;
      return;
    }
    if (!this.enLinea()) return;
    this.fallosBase++;
    if (this.fallosBase >= 3 && this.capacidades()?.jup_api_cors === true) {
      this.apiHasta = this.ahora() + 1800;
      this.fallosBase = 0;
    }
  }

  /** Jupiter no responde por la red (DNS, un bloqueador o una red que lo corta; no un 429 ni un 5xx): tras el
   *  reintento de §5.3, el precio pasa a /api/precios (respaldo) con las esperas de siempre (5 → 10 → 20 → 60 min y
   *  dos sondas para volver). Si lite-api puede pasar a api.jup.ag (P0-10), antes se prueba api.jup.ag. Con el
   *  dispositivo sin red no cuenta: la nube tampoco llegaría. */
  anotarRed(base, ahora) {
    if (!this.enLinea() || this.cupo.modo !== 'directo') return;
    if (base === 'lite' && this.base() === 'api') {
      this.fallosRed = 0;                       // anotarBase acaba de pasar a api.jup.ag: se prueba allí
      return;
    }
    this.fallosRed++;
    const cap = this.capacidades() || {};
    if (base === 'lite' && cap.jup_api_cors === true) return;   // al tercer fallo, anotarBase prueba api.jup.ag
    if (this.fallosRed >= FALLOS_RED_RESPALDO) {
      this.fallosRed = 0;
      this.cupo.entrarRespaldo(ahora, false);
    }
  }

  /** price v3 de esos ids (≤ 50). → {datos, t0, t1} (datos: {mint: {usdPrice, blockId, priceChange24h, …}}). En
   *  modo sonda, la respuesta cuenta como sonda. Lanza ErrorJupiter. */
  async precios(ids, limiteS = 4) {
    const lista = (Array.isArray(ids) ? ids : []).filter(esMint).slice(0, 50);
    if (!lista.length) throw new ErrorJupiter('sin ids');
    const r = await this.pedir(`/price/v3?ids=${lista.join(',')}`, PRIORIDADES.precio, limiteS);
    if (r.status !== 200 || !esObj(r.datos)) throw new ErrorJupiter('respuesta no válida', r.status);
    return r;
  }

  /** Cotiza la compra (SOL → c) y la venta (c → SOL) de m USD en la app (§2.6 de la v2) y guarda el resultado en el
   *  verificador. → {t, m, app, r, ruta, venta_ok, error, slot}; error es null o {causa, reintento_s}. Sin ruta de
   *  compra: no cuenta como fallo de venta (sin_ruta). Lanza ErrorJupiter con un 429, un 5xx, la red o sin hueco
   *  (la venta guardada no cambia; la moneda va primera en la siguiente pasada). */
  async cotizar(c, m, app, S, pump, { prioridad = PRIORIDADES.venta, ent = null, cfg = null, limiteS = 15 } = {}) {
    app = app === 'fomo' ? 'fomo' : 'pumpfun';
    const salida = { t: this.ahora(), m, app, r: null, ruta: [], venta_ok: null, error: null, slot: null };
    const mOk = numero(m);
    if (!num(S) || S <= 0 || mOk === null || mOk <= 0 || !esMint(c)) {
      salida.error = { causa: 'sin datos', reintento_s: 5 };
      return salida;
    }
    pump = Boolean(pump) && app === 'pumpfun';
    const clave = `${c}|${mOk}|${app}|${pump}`;
    const v = this.verificador;
    let compra = v.compraGuardada(clave, this.ahora());
    try {
      if (!compra) {
        const rc = await this.pedir(urlCompra('', c, lamportsDe(mOk, S), pump), prioridad, limiteS);
        compra = rc.status === 200 && esObj(rc.datos) ? rc.datos : null;
        const entrada = numero(compra?.inAmount), sale = numero(compra?.outAmount);
        if (!entrada || !sale || entrada <= 0 || sale <= 0) {
          v.sinRuta(c, rc.t1);
          salida.error = { causa: pump ? 'sin ruta en Pump.fun' : 'sin datos', reintento_s: 30 };
          return salida;
        }
        this.observar(compra.contextSlot, rc.t1);
        v.guardarCompra(clave, compra, rc.t1);
      }
      salida.ruta = (Array.isArray(compra.routePlan) ? compra.routePlan : [])
        .filter(esObj).map((p) => String(p.swapInfo?.label ?? '')).slice(0, 6);
      const rv = await this.pedir(urlVenta('', c, Math.trunc(numero(compra.outAmount)), pump), prioridad, limiteS);
      v.soltarCompra(clave);
      const venta = rv.status === 200 && esObj(rv.datos) ? rv.datos : null;
      const vuelta = numero(venta?.outAmount);
      const ok = vuelta !== null && vuelta > 0;
      const entrada = numero(compra.inAmount);
      salida.t = rv.t1;
      salida.venta_ok = ok;
      salida.r = ok ? vuelta / entrada : null;
      if (ok) salida.slot = this.observar(venta.contextSlot, rv.t1);
      salida.error = ok ? null : { causa: 'sin ruta de venta', reintento_s: 30 };
      v.guardar(c, salida, { ent, S, cfg });
      return salida;
    } catch (e) {
      v.reintento = c;
      throw e instanceof ErrorJupiter ? e : new ErrorJupiter('error');
    }
  }

  /** Cotización mínima SOL → USDC solo para leer contextSlot (slot_ahora). → slot o null. Lanza ErrorJupiter. */
  async slot(limiteS = 3) {
    const r = await this.pedir(urlSlot(''), PRIORIDADES.slot, limiteS);
    return this.observar(r.datos?.contextSlot, r.t1);
  }

  observar(slot, t) {
    const s = numero(slot);
    if (s === null || s <= 0) return null;
    this.tUltimaCot = t;
    this.alSlot(s, t);
    return s;
  }

  resumen() {
    return { ...this.cupo.resumen(this.ahora()), base: this.base() };
  }
}
