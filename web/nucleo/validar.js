// Reglas comunes de §2.2 de spec-radar-pro.md: validación de los parámetros de la API y números para serializar.
//
// Módulo ES puro (sin DOM, sin red y sin node:): lo importan el navegador y las funciones de Vercel
// (../web/nucleo/validar.js). Ninguna función exportada lanza excepciones.
//
// Los números siguen a Python, porque el monitor y la referencia (monitor/diseno/generar_ejemplos.py) son Python:
// - finito() es _num(): un número finito que no sea booleano; numero() es num() de monitor.py: float(x) si es
//   finito (acepta textos como «1.5», « 2 » o «1_000», y True/False como 1/0).
// - redondear(x, n) es round(x, n) de Python: redondea el valor exacto del double a n decimales, con la mitad al
//   par (round(0.125, 2) = 0.12, mientras que (0.125).toFixed(2) = «0.13»). redondearCifras(x, n) es
//   float(f"{x:.{n}g}"). Las dos trabajan con el valor decimal exacto (BigInt), así que dan el mismo double.
// - divEntera(a, b) es a // b de Python con floats, y desviacionTipica() es statistics.stdev (suma exacta con
//   fracciones y raíz bien redondeada).

// ------------------------------------------------------------------ parámetros (§2.2, «Validación»)
export const RE_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const RE_BUSQUEDA = /^[\p{L}\p{N} $._-]+$/u;
export const MONTOS = Object.freeze([10, 25, 50, 100, 250, 500, 1000]);
export const APPS = Object.freeze(['pumpfun', 'fomo']);
export const RESOLUCIONES = Object.freeze(['1m', '15m']);
export const RUTAS = Object.freeze(['estado', 'precios', 'moneda', 'pool', 'velas', 'seguidas', 'buscar', 'venta',
  'grandes', 'hora', 'salud', 'seguir']);
export const ERRORES = Object.freeze({
  contrato: 'contrato no válido',
  pool: 'pool no válido',
  ids: 'ids no válidos',
  orden: 'lista no ordenada',
  monto: 'monto no válido',
  app: 'app no válida',
  resolucion: 'resolución no válida',
  parametro: 'parámetro no válido',
  busqueda: 'búsqueda no válida',
});

export const esMint = (c) => typeof c === 'string' && RE_MINT.test(c);

const bien = (valor) => ({ ok: true, valor });
const mal = (error) => ({ ok: false, error });

/** Un contrato (o pool) válido: {ok, valor} | {ok: false, error}. */
export function validarMint(texto, error = ERRORES.contrato) {
  return esMint(texto) ? bien(texto) : mal(error);
}

/** Lista «a,b,c» de 1 a `maximo` contratos válidos, sin repetir y en orden ascendente (comparación de cadenas
 *  JS). Así todos los clientes piden la misma URL para lo mismo (§2.2). */
export function validarLista(texto, maximo = 50) {
  if (typeof texto !== 'string' || texto === '') return mal(ERRORES.ids);
  const ids = texto.split(',');
  if (ids.length < 1 || ids.length > maximo || !ids.every(esMint)) return mal(ERRORES.ids);
  for (let i = 1; i < ids.length; i++) {
    if (ids[i] === ids[i - 1]) return mal(ERRORES.ids);
    if (!(ids[i - 1] < ids[i])) return mal(new Set(ids).size === ids.length ? ERRORES.orden : ERRORES.ids);
  }
  return bien(ids);
}

/** m (venta): exactamente uno de los montos estándar, escrito tal cual («100», no «100.0»). */
export function validarMonto(texto) {
  const m = MONTOS.find((x) => String(x) === texto);
  return m === undefined ? mal(ERRORES.monto) : bien(m);
}

export const validarApp = (texto) => (APPS.includes(texto) ? bien(texto) : mal(ERRORES.app));
export const validarResolucion = (texto) => (RESOLUCIONES.includes(texto) ? bien(texto) : mal(ERRORES.resolucion));

/** trades: «0» o «1»; si falta, 0. */
export function validarTrades(texto) {
  if (texto === undefined || texto === null) return bien(0);
  return texto === '0' ? bien(0) : texto === '1' ? bien(1) : mal(ERRORES.parametro);
}

/** q: 2–44 caracteres tras recortar, con letras, números, espacio, $, punto, guion bajo y guion. */
export function validarBusqueda(texto) {
  if (typeof texto !== 'string') return mal(ERRORES.busqueda);
  const q = texto.trim();
  const largo = Array.from(q).length;
  return largo >= 2 && largo <= 44 && RE_BUSQUEDA.test(q) ? bien(q) : mal(ERRORES.busqueda);
}

const req = (validar, error) => ({ validar, requerido: true, error });
const opc = (validar) => ({ validar, requerido: false });

/** Parámetros de cada ruta de §2.1 (la ruta `ruta` la pone el rewrite y no va aquí). `moneda` es la ficha v2
 *  (`?c=`) y `moneda_v1` la de compatibilidad (`?contrato=&pool=`). */
export const ESQUEMAS = Object.freeze({
  estado: {},
  precios: { ids: req((t) => validarLista(t, 50), ERRORES.ids) },
  moneda: { c: req((t) => validarMint(t, ERRORES.contrato), ERRORES.contrato) },
  moneda_v1: {
    contrato: req((t) => validarMint(t, ERRORES.contrato), ERRORES.contrato),
    pool: req((t) => validarMint(t, ERRORES.pool), ERRORES.pool),
  },
  pool: {
    c: req((t) => validarMint(t, ERRORES.contrato), ERRORES.contrato),
    p: req((t) => validarMint(t, ERRORES.pool), ERRORES.pool),
    trades: opc(validarTrades),
  },
  velas: {
    c: req((t) => validarMint(t, ERRORES.contrato), ERRORES.contrato),
    p: req((t) => validarMint(t, ERRORES.pool), ERRORES.pool),
    r: req(validarResolucion, ERRORES.resolucion),
  },
  seguidas: { c: req((t) => validarLista(t, 30), ERRORES.ids) },
  buscar: { q: req(validarBusqueda, ERRORES.busqueda) },
  venta: {
    c: req((t) => validarMint(t, ERRORES.contrato), ERRORES.contrato),
    m: req(validarMonto, ERRORES.monto),
    app: req(validarApp, ERRORES.app),
  },
  grandes: {},
  hora: {},
  salud: {},
  seguir: {},
});

/** [[clave, valor], …] de un URLSearchParams, de un objeto {clave: valor | [valores]} o de una lista de pares. */
function pares(params) {
  try {
    if (params === null || params === undefined) return [];
    if (typeof params.entries === 'function' && typeof params.getAll === 'function') return [...params.entries()];
    if (Array.isArray(params)) return params.filter((p) => Array.isArray(p) && p.length === 2).map((p) => [String(p[0]), p[1]]);
    if (typeof params === 'object') {
      const salida = [];
      for (const [k, v] of Object.entries(params)) {
        if (Array.isArray(v)) for (const x of v) salida.push([k, x]);
        else if (v !== undefined) salida.push([k, v]);
      }
      return salida;
    }
  } catch {
    // un objeto raro: sin parámetros válidos
  }
  return null;
}

/** Valida la consulta de una ruta: {ok: true, valores} o {ok: false, error} con el texto de §2.2.
 *  - esquema: ESQUEMAS[ruta] (o uno propio con la misma forma);
 *  - conRuta: exige `ruta` una sola vez y que sea de RUTAS (la pone el rewrite de vercel.json); va en valores.ruta;
 *  - cualquier parámetro repetido o desconocido da «parámetro no válido» (partiría la caché). */
export function validarConsulta(params, esquema, { conRuta = false } = {}) {
  const lista = pares(params);
  if (lista === null || typeof esquema !== 'object' || esquema === null) return mal(ERRORES.parametro);
  const vistos = new Map();
  for (const [k, v] of lista) {
    if (vistos.has(k)) return mal(ERRORES.parametro);
    vistos.set(k, typeof v === 'string' ? v : String(v));
  }
  const valores = {};
  if (conRuta) {
    const ruta = vistos.get('ruta');
    if (ruta === undefined || !RUTAS.includes(ruta)) return mal(ERRORES.parametro);
    valores.ruta = ruta;
  }
  for (const k of vistos.keys()) {
    if (k === 'ruta' && conRuta) continue;
    if (!Object.prototype.hasOwnProperty.call(esquema, k)) return mal(ERRORES.parametro);
  }
  for (const [k, regla] of Object.entries(esquema)) {
    const texto = vistos.get(k);
    if (texto === undefined && regla.requerido) return mal(regla.error || ERRORES.parametro);
    const r = regla.validar(texto);
    if (!r.ok) return r;
    valores[k] = r.valor;
  }
  return bien(valores);
}

// ------------------------------------------------------------------ números (§2.2, «Serialización»), como Python
/** _num(): el número si es finito (los booleanos y los textos no cuentan); si no, null. */
export const finito = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** _primero(): el primer número finito de la lista (tal cual), o null. */
export function primero(...valores) {
  for (const v of valores) if (finito(v) !== null) return v;
  return null;
}

// float() de Python: signo, dígitos con «_» sueltos entre ellos, punto y exponente (sin «inf» ni «nan», que no son
// finitos y darían null igualmente).
const RE_FLOAT = /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
// Espacios que quita str.strip() de Python (no incluye U+FEFF, que sí quita trim() de JS).
const ESPACIOS = '\t\n\v\f\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000';
const RE_BORDES = new RegExp(`^[${ESPACIOS}]+|[${ESPACIOS}]+$`, 'g');
export const quitarBordes = (texto) => String(texto).replace(RE_BORDES, '');

/** num() de monitor.py: float(x) si se puede y es finito; si no, null. */
export function numero(x) {
  if (x === true) return 1;
  if (x === false) return 0;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x === 'bigint') {
    const v = Number(x);
    return Number.isFinite(v) ? v : null;
  }
  if (typeof x !== 'string') return null;
  const s = quitarBordes(x);
  if (!RE_FLOAT.test(s)) return null;
  const v = Number(s.replace(/_/g, ''));
  return Number.isFinite(v) ? v : null;
}

// |x| = m × 2^e de un double finito, con m entero (BigInt).
function partes(x) {
  const vista = new DataView(new ArrayBuffer(8));
  vista.setFloat64(0, x);
  const alto = vista.getUint32(0), bajo = vista.getUint32(4);
  const exp = (alto >>> 20) & 0x7ff;
  const m = (BigInt(alto & 0xfffff) << 32n) | BigInt(bajo);
  return exp === 0 ? [m, -1074] : [m | (1n << 52n), exp - 1075];
}

// round_half_even(|x| × 10^k) exacto, para k entero (positivo o negativo).
function escalar(x, k) {
  const [m, e] = partes(x);
  let num = m, den = 1n;
  if (e >= 0) num <<= BigInt(e);
  else den <<= BigInt(-e);
  if (k >= 0) num *= 10n ** BigInt(k);
  else den *= 10n ** BigInt(-k);
  const q = num / den, doble = 2n * (num % den);
  return doble > den || (doble === den && (q & 1n) === 1n) ? q + 1n : q;
}

/** round(x, n) de Python para un float finito (n ≥ 0): mitad al par sobre el valor exacto. Lo demás, tal cual. */
export function redondear(x, n) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x === 0 || !Number.isInteger(n)) return x;
  const q = escalar(x, n);
  return Number(`${x < 0 ? '-' : ''}${q}e${-n}`);
}

/** float(f"{x:.{n}g}") de Python: n cifras significativas, mitad al par sobre el valor exacto. */
export function redondearCifras(x, n = 6) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x === 0 || !Number.isInteger(n) || n < 1) return x;
  const [m, e] = partes(x);
  // posición decimal de la primera cifra: |x| = D × 10^p0, con D entero de L cifras → primera cifra en 10^(L−1+p0)
  const digitos = e >= 0 ? (m << BigInt(e)).toString() : (m * 5n ** BigInt(-e)).toString();
  const p = digitos.length - 1 + (e >= 0 ? 0 : e);
  const k = n - 1 - p;
  const q = escalar(x, k);
  return Number(`${x < 0 ? '-' : ''}${q}e${-k}`);
}

/** _redondeo(v, n): round(v, n) si v es un número finito; si no, v tal cual. */
export const redondeo = (v, n) => (finito(v) !== null ? redondear(v, n) : v);

/** _cifras(v, n=6): n cifras significativas si v es un número finito; si no, v tal cual. */
export const cifras = (v, n = 6) => (finito(v) !== null ? redondearCifras(v, n) : v);

/** a // b de Python con floats (CPython float_floor_div). Con b = 0, NaN (Python lanzaría ZeroDivisionError). */
export function divEntera(a, b) {
  if (typeof a !== 'number' || typeof b !== 'number' || b === 0) return NaN;
  let mod = a % b;
  let div = (a - mod) / b;
  if (mod) {
    if ((b < 0) !== (mod < 0)) {
      mod += b;
      div -= 1;
    }
  }
  if (div) {
    let piso = Math.floor(div);
    if (div - piso > 0.5) piso += 1;
    return piso;
  }
  const signo = a / b;
  return signo < 0 || Object.is(signo, -0) ? -0 : 0;
}

// Un double finito como entero exacto en unidades de 2^-1074.
function enUnidades(x) {
  const [m, e] = partes(x);
  const a = m << BigInt(e + 1074);
  return x < 0 ? -a : a;
}

const bits = (n) => (n === 0n ? 0 : n.toString(2).length);

function raizEntera(n) {   // ⌊√n⌋ para n ≥ 0 (Newton)
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(bits(n) / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** statistics.stdev de Python: desviación típica muestral (n − 1), exacta y bien redondeada. Con menos de 2
 *  valores o alguno no finito, null (Python lanzaría). */
export function desviacionTipica(valores) {
  if (!Array.isArray(valores) || valores.length < 2 || !valores.every((v) => finito(v) !== null)) return null;
  let s1 = 0n, s2 = 0n;
  for (const v of valores) {
    const a = enUnidades(v);
    s1 += a;
    s2 += a * a;
  }
  const n = BigInt(valores.length);
  const num = n * s2 - s1 * s1;          // varianza = num / den × 2^-2148, exacta
  const den = n * (n - 1n);
  if (num <= 0n) return 0;
  // r = ⌊√(num/den) × 2^s⌋ con unos 66 bits, más un bit «pegajoso» si la raíz no es exacta: así Number(BigInt),
  // que redondea al más cercano (mitad al par), da la raíz bien redondeada.
  const s = 66 - Math.floor((bits(num) - bits(den)) / 2);
  const escalado = s >= 0 ? num << BigInt(2 * s) : num;
  const divisor = s >= 0 ? den : den << BigInt(-2 * s);
  const cociente = escalado / divisor;
  const r = raizEntera(cociente);
  const exacta = escalado % divisor === 0n && r * r === cociente;
  let v = Number((r << 1n) | (exacta ? 0n : 1n));
  // v × 2^-(s + 1 + 1074), por pasos para no pasar por una potencia de 2 que no cabe en un double
  let e = -(s + 1 + 1074);
  while (e < -1000) {
    v *= 2 ** -1000;
    e += 1000;
  }
  while (e > 1000) {
    v *= 2 ** 1000;
    e -= 1000;
  }
  return v * 2 ** e;
}

// ------------------------------------------------------------------ semántica de Python (para las traducciones)
// Las funciones de ent.js y precio.js son traducciones de Python. Estos ayudantes hacen lo mismo que la operación
// de Python con cualquier entrada: donde Python lanza (KeyError, TypeError, AttributeError), lanzan un TypeError, y
// quien llama lo atrapa en el mismo sitio que Python (construirEnt devuelve el ent vacío).
export const esDict = (o) => typeof o === 'object' && o !== null && !Array.isArray(o) && !(o instanceof Map);
const propia = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** d.get(k) de Python: el valor o null; lanza si d no es un diccionario (objeto o Map). */
export function obtener(d, k) {
  if (d instanceof Map) {
    const v = d.get(k);
    return v === undefined ? null : v;
  }
  if (!esDict(d)) throw new TypeError(`get sobre ${d === null ? 'None' : typeof d}`);
  const v = propia(d, k) ? d[k] : undefined;
  return v === undefined ? null : v;
}

/** d.get(k, defecto) de Python: el defecto solo si la clave no existe. */
export function obtenerO(d, k, defecto) {
  if (d instanceof Map) return d.has(k) ? (d.get(k) === undefined ? null : d.get(k)) : defecto;
  if (!esDict(d)) throw new TypeError('get sobre algo que no es un diccionario');
  return propia(d, k) ? (d[k] === undefined ? null : d[k]) : defecto;
}

/** d[k] de Python: lanza si la clave no existe (KeyError) o si d no se puede indexar así. */
export function clave(d, k) {
  if (d instanceof Map) {
    if (!d.has(k)) throw new TypeError(`falta la clave ${k}`);
    const v = d.get(k);
    return v === undefined ? null : v;
  }
  if (Array.isArray(d) || typeof d === 'string') {
    if (!Number.isInteger(k)) throw new TypeError('índice no entero');
    const i = k < 0 ? d.length + k : k;
    if (i < 0 || i >= d.length) throw new TypeError('índice fuera de rango');
    return Array.isArray(d) ? (d[i] === undefined ? null : d[i]) : Array.from(d)[i];
  }
  if (!esDict(d) || !propia(d, k)) throw new TypeError(`falta la clave ${k}`);
  return d[k] === undefined ? null : d[k];
}

/** bool(v) de Python (NaN es verdadero; un diccionario o una lista vacíos, falsos). */
export function verdadero(v) {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'bigint') return v !== 0n;
  if (typeof v === 'string' || Array.isArray(v)) return v.length > 0;
  if (v instanceof Map || v instanceof Set) return v.size > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

/** `a or b` de Python. */
export const o = (a, b) => (verdadero(a) ? a : b);

/** str(v) de Python para lo que llega en un JSON: exacto con textos, None, booleanos y enteros. */
export function texto(v) {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'nan';
    if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
    return String(v);
  }
  return String(v);
}

/** Recorrer v como en un `for` de Python: lista → elementos, texto → caracteres, diccionario → claves. */
export function iterar(v) {
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : x));
  if (typeof v === 'string') return Array.from(v);
  if (v instanceof Map) return [...v.keys()];
  if (esDict(v)) return Object.keys(v);
  throw new TypeError('no se puede recorrer');
}

/** `x in cont` de Python: en una lista, igualdad; en un texto, subcadena; en un diccionario, clave. */
export function contiene(x, cont) {
  if (Array.isArray(cont)) return cont.some((y) => y === x || (typeof x === 'number' && typeof y === 'number' && x === y));
  if (typeof cont === 'string') {
    if (typeof x !== 'string') throw new TypeError("'in <string>' requiere un texto");
    return cont.includes(x);
  }
  if (cont instanceof Map) return cont.has(x);
  if (esDict(cont)) return typeof x === 'string' && propia(cont, x);
  throw new TypeError('no se puede buscar en eso');
}

/** max(a, b) y min(a, b) de Python con dos valores: devuelven el primero salvo que el segundo sea mayor (menor). */
export const maxPy = (a, b) => (b > a ? b : a);
export const minPy = (a, b) => (b < a ? b : a);

/** Leer y escribir en los mapas de `vivo` (objeto o Map), sin tropezar con claves como «__proto__». */
export const leer = (mapa, k) => obtener(mapa, k);
export function poner(mapa, k, v) {
  if (mapa instanceof Map) mapa.set(k, v);
  else Object.defineProperty(mapa, k, { value: v, writable: true, enumerable: true, configurable: true });
  return v;
}
