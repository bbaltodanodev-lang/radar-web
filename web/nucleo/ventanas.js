// Lapsos (§3 de spec-radar-pro.md): las métricas `w[lapso]` de cada moneda y de cada grande, por fuente, y su mezcla.
//
// Cada lapso es un bloque con todos sus campos (null si falta): p (cambio de precio, %), vol, vc, vv (USD), nc, nv
// (compras y ventas), bil (billeteras), net (compradores netos), pc y pc_base (porcentaje de compras y su base),
// hold, liq, dvol (%), org, vco (solo Jupiter), ops (solo Binance), f (fuente), a (alcance), t (hora del dato),
// aprox (campos aproximados, «≈»), ini (desde que nació), motivo (por qué falta p), faltan (minutos que faltan con
// «calentando») y desde (hora del precio de referencia de p, para «≈ desde hace 3 h 40 min»).
//
// - deJupiter, deDex, deGtPool, deVelas y deBuffer devuelven un `w` ({lapso: bloque}); deTrades devuelve el objeto
//   `trades` de /api/pool ({t, n, cubre_s, truncado, m1}); deFotos y deBinance devuelven un bloque (o null).
// - mezclar(...ws) junta varios `w` lapso por lapso con el orden de §3.3 (que depende del lapso y de la fuente `f`,
//   no del orden de los argumentos) y la regla de §3.5: p del primero que lo tenga; la actividad, del primer bloque
//   con actividad, sin mezclar fuentes dentro del bloque. Un p imposible (≤ −100 %: precio ≤ 0) no cuenta.
// - aplicarEdad(w, edad_h, 'lista'|'ficha', desdeQueNacio(ws, edad_h)) aplica la regla 4 de §3.5 a un `w` ya mezclado:
//   en los lapsos más largos que la vida de la moneda, la lista dice «no existía» y la ficha, en todos, el mismo cambio
//   desde que nació.
// - Redondeo (§3.4, con D6): p, pc, hold, liq y dvol a 0,0001; volúmenes a 2 decimales; t a 0,1 s. Los porcentajes no
//   van a 0,01: la interfaz los enseña con un decimal, y redondear dos veces sube algunas cifras 0,1 (0,548 → 0,55 →
//   «+0,6 %», cuando es +0,5 %).
//
// Módulo ES puro (sin DOM, sin red y sin node:). Ninguna función lanza excepciones.
import { esDict, finito, numero, redondear } from './validar.js';
import { CORTE_TRAMO, limiteAprox } from './anillos.js';
import { inicioTramoSerie, toleranciaLapso } from './historial.js';

export const LAPSOS = Object.freeze(['m1', 'm5', 'm15', 'm30', 'h1', 'h4', 'h6', 'h12', 'h24', 'd7']);
export const SEGUNDOS = Object.freeze({ m1: 60, m5: 300, m15: 900, m30: 1800, h1: 3600, h4: 14400, h6: 21600,
  h12: 43200, h24: 86400, d7: 604800 });
export const ACTIVIDAD = Object.freeze(['vol', 'vc', 'vv', 'nc', 'nv', 'bil', 'net', 'pc', 'pc_base', 'hold', 'liq',
  'dvol', 'org', 'vco', 'ops']);
export const MOTIVOS = Object.freeze(['limite', 'ficha', 'no_existia', 'calentando', 'sin_fuente']);   // por utilidad
export const DECIMALES_PCT = 4;      // p, pc, hold, liq y dvol: la interfaz redondea una sola vez (D6)

// Orden de preferencia por lapso (§3.3): para p y para la actividad. Las fuentes que no están van después, en el
// orden de los argumentos de mezclar().
const ORDEN_P = Object.freeze({
  m1: ['buf', 'gtt', 'velas', 'bin', 'pc'],
  m5: ['buf', 'jup', 'dex', 'gt', 'velas', 'bin', 'pc'],
  m15: ['buf', 'gt', 'velas', 'bin', 'pc'],
  m30: ['buf', 'gt', 'velas', 'bin', 'pc'],
  h1: ['buf', 'jup', 'dex', 'gt', 'velas', 'bin', 'pc'],
  h4: ['pc', 'buf', 'velas', 'bin'],
  h6: ['jup', 'buf', 'dex', 'gt', 'velas', 'bin', 'pc'],
  h12: ['pc', 'buf', 'velas', 'bin'],
  h24: ['jup', 'buf', 'dex', 'gt', 'velas', 'bin', 'pc'],
  d7: ['pc', 'buf', 'velas', 'bin'],
});
const ORDEN_ACT = Object.freeze({
  m1: ['gtt', 'velas', 'bin', 'pc'],
  m5: ['jup', 'dex', 'gt', 'velas', 'bin', 'pc'],
  m15: ['jsum', 'gt', 'velas', 'bin', 'pc'],
  m30: ['jsum', 'gt', 'velas', 'bin', 'pc'],
  h1: ['jup', 'dex', 'gt', 'velas', 'bin', 'pc'],
  h4: ['jsum', 'velas', 'bin', 'pc'],
  h6: ['jup', 'dex', 'gt', 'velas', 'bin', 'pc'],
  h12: ['jsum', 'velas', 'bin', 'pc'],
  h24: ['jup', 'dex', 'gt', 'velas', 'bin', 'pc'],
  d7: ['velas', 'bin', 'pc'],
});

// ------------------------------------------------------------------ ayudantes
const pct = (x) => (finito(x) === null ? null : redondear(x, DECIMALES_PCT) + 0);   // + 0: nunca «-0»
const usd = (x) => (finito(x) === null ? null : redondear(x, 2) + 0);
const hora = (t) => (finito(t) === null ? null : redondear(t, 1));
const propio = (o, k) => (esDict(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
// Un cambio de precio posible: un número y > −100 % (−100 % sería un precio de 0).
const pValido = (p) => finito(p) !== null && p > -100;

/** Bloque de un lapso con todos los campos en null (aprox [], ini false). */
export function bloqueVacio(f = null, a = null, t = null) {
  return { p: null, vol: null, vc: null, vv: null, nc: null, nv: null, bil: null, net: null, pc: null, pc_base: null,
    hold: null, liq: null, dvol: null, org: null, vco: null, ops: null, f, a, t: hora(t), aprox: [], ini: false,
    motivo: null, faltan: null, desde: null };
}

/** pc y pc_base (§3.4): por volumen si vc + vv ≥ 100; si no, por operaciones si nc + nv ≥ 10; si no, null. */
export function porcentajeCompras(vc, vv, nc, nv) {
  vc = finito(vc); vv = finito(vv); nc = finito(nc); nv = finito(nv);
  if (vc !== null && vv !== null && vc + vv >= 100) return [pct(100 * vc / (vc + vv)), 'vol'];
  if (nc !== null && nv !== null && nc + nv >= 10) return [pct(100 * nc / (nc + nv)), 'ops'];
  return [null, null];
}

// Regla de los contadores (§3.4): con el objeto presente, un contador o volumen que falta vale 0; si viene pero no
// es un número, null.
function contador(objeto, k) {
  const v = propio(objeto, k);
  return v === undefined || v === null ? 0 : numero(v);
}
const cambio = (objeto, k) => {
  const v = propio(objeto, k);
  return v === undefined || v === null ? null : numero(v);
};

const tieneActividad = (b) => ACTIVIDAD.some((k) => k !== 'pc_base' && b[k] !== null && b[k] !== undefined);

// ------------------------------------------------------------------ fuentes
const VENTANAS_JUP = [['m5', 'stats5m'], ['h1', 'stats1h'], ['h6', 'stats6h'], ['h24', 'stats24h']];

/** Jupiter (search o listas): `stats` es el token, con stats5m, stats1h, stats6h y stats24h → m5, h1, h6 y h24.
 *  Sin el objeto statsN, ese lapso no sale. f «jup», alcance «token». */
export function deJupiter(stats, t) {
  const w = {};
  try {
    if (!esDict(stats)) return w;
    for (const [l, k] of VENTANAS_JUP) {
      const s = propio(stats, k);
      if (!esDict(s)) continue;
      const b = bloqueVacio('jup', 'token', t);
      b.p = pct(cambio(s, 'priceChange'));
      const vc = contador(s, 'buyVolume'), vv = contador(s, 'sellVolume');
      b.vc = usd(vc);
      b.vv = usd(vv);
      b.vol = vc !== null && vv !== null ? usd(vc + vv) : null;
      b.nc = contador(s, 'numBuys');
      b.nv = contador(s, 'numSells');
      b.bil = contador(s, 'numTraders');
      b.net = contador(s, 'numNetBuyers');
      [b.pc, b.pc_base] = porcentajeCompras(vc, vv, b.nc, b.nv);
      b.hold = pct(cambio(s, 'holderChange'));
      b.liq = pct(cambio(s, 'liquidityChange'));
      b.dvol = pct(cambio(s, 'volumeChange'));
      b.org = contador(s, 'numOrganicBuyers');
      b.vco = usd(contador(s, 'buyOrganicVolume'));
      w[l] = b;
    }
  } catch {
    // nada
  }
  return w;
}

/** price v3 (un elemento de la respuesta): solo p de h24 (priceChange24h), detrás de stats24h (§3.3). */
export function dePrecioV3(dato, t) {
  try {
    const p = pct(cambio(dato, 'priceChange24h'));
    if (p === null) return {};
    const b = bloqueVacio('jup', 'token', t);
    b.p = p;
    return { h24: b };
  } catch {
    return {};
  }
}

const VENTANAS_DEX = ['m5', 'h1', 'h6', 'h24'];

/** DexScreener (un par): p = priceChange, nc y nv de txns, vol de volume; vc, vv, bil y net en null. Con la regla de
 *  los contadores tomando txns y volume como el objeto. f «dex», alcance «pool» (un par). */
export function deDex(par, t) {
  const w = {};
  try {
    if (!esDict(par)) return w;
    const txns = propio(par, 'txns'), volumen = propio(par, 'volume'), cambios = propio(par, 'priceChange');
    if (!esDict(txns) && !esDict(volumen) && !esDict(cambios)) return w;
    for (const l of VENTANAS_DEX) {
      const b = bloqueVacio('dex', 'pool', t);
      b.p = esDict(cambios) ? pct(cambio(cambios, l)) : null;
      if (esDict(txns)) {
        const tx = propio(txns, l);
        b.nc = esDict(tx) ? contador(tx, 'buys') : tx === undefined || tx === null ? 0 : null;
        b.nv = esDict(tx) ? contador(tx, 'sells') : tx === undefined || tx === null ? 0 : null;
      }
      if (esDict(volumen)) b.vol = usd(contador(volumen, l));
      [b.pc, b.pc_base] = porcentajeCompras(null, null, b.nc, b.nv);
      w[l] = b;
    }
  } catch {
    // nada
  }
  return w;
}

const VENTANAS_GT = ['m5', 'm15', 'm30', 'h1', 'h6', 'h24'];
// Los atributos de un pool de GeckoTerminal, venga la respuesta entera ({data: {attributes}}), data o attributes.
function atributos(x) {
  if (!esDict(x)) return null;
  if (esDict(x.data)) return atributos(x.data);
  if (esDict(x.attributes)) return x.attributes;
  return x;
}

/** GeckoTerminal (un pool, de /pools/{p} o de las listas): p, nc, nv y vol, y bil = buyers + sellers y
 *  net = buyers − sellers, los dos aproximados. Los valores llegan como texto. f «gt», alcance «pool». */
export function deGtPool(attrs, t) {
  const w = {};
  try {
    const a = atributos(attrs);
    if (!a) return w;
    const pcp = propio(a, 'price_change_percentage'), tx = propio(a, 'transactions'), vu = propio(a, 'volume_usd');
    if (!esDict(pcp) && !esDict(tx) && !esDict(vu)) return w;
    for (const l of VENTANAS_GT) {
      const b = bloqueVacio('gt', 'pool', t);
      b.p = esDict(pcp) ? pct(cambio(pcp, l)) : null;
      const tl = esDict(tx) ? propio(tx, l) : undefined;
      if (esDict(tl)) {
        b.nc = cambio(tl, 'buys');
        b.nv = cambio(tl, 'sells');
        const compradores = cambio(tl, 'buyers'), vendedores = cambio(tl, 'sellers');
        if (compradores !== null && vendedores !== null) {
          b.bil = compradores + vendedores;
          b.net = compradores - vendedores;
          b.aprox = ['bil', 'net'];         // una billetera que compra y vende cuenta dos veces
        }
      }
      b.vol = esDict(vu) ? usd(cambio(vu, l)) : null;
      [b.pc, b.pc_base] = porcentajeCompras(null, null, b.nc, b.nv);
      if (b.p !== null || tieneActividad(b)) w[l] = b;
    }
  } catch {
    // nada
  }
  return w;
}

// Atributos de cada operación de GT trades (respuesta entera, data o lista de atributos).
function operaciones(lista) {
  const datos = esDict(lista) && Array.isArray(lista.data) ? lista.data : lista;
  if (!Array.isArray(datos)) return null;
  return datos.map((x) => (esDict(x) && esDict(x.attributes) ? x.attributes : x)).filter(esDict);
}

/** GT trades del pool (las 300 últimas) → el objeto `trades` de /api/pool: {t, n, cubre_s, truncado, m1}. m1 cuenta
 *  las operaciones no anómalas con block_timestamp ≥ ahora − 60: nc y nv por `kind`, vc y vv sumando volume_in_usd,
 *  bil = billeteras distintas y net = compradores − vendedores distintos (≈). Si llegaron las 300 y la más vieja es
 *  posterior a ahora − 60, faltan operaciones (truncado) y todos los contadores van con «≈». Con menos de 300 están
 *  todas (una moneda nueva con pocas operaciones): solo net va con «≈». f «gtt», alcance «pool». */
export const MAX_TRADES = 300;
export function deTrades(lista, ahora) {
  const nada = { t: null, n: 0, cubre_s: null, truncado: false, m1: null };
  try {
    const ops = operaciones(lista);
    if (!ops || finito(ahora) === null) return nada;
    const validas = [];
    for (const a of ops) {
      if (a.is_anomalous === true) continue;
      const ts = Date.parse(String(a.block_timestamp ?? '')) / 1000;
      if (Number.isFinite(ts)) validas.push([ts, a]);
    }
    const tiempos = validas.map((x) => x[0]);
    const viejo = tiempos.length ? Math.min(...tiempos) : null, nuevo = tiempos.length ? Math.max(...tiempos) : null;
    const truncado = ops.length >= MAX_TRADES && viejo !== null && viejo > ahora - 60;
    let nc = 0, nv = 0, vc = 0, vv = 0;
    const billeteras = new Set(), compradores = new Set(), vendedores = new Set();
    for (const [ts, a] of validas) {
      if (ts < ahora - 60) continue;
      const quien = typeof a.tx_from_address === 'string' ? a.tx_from_address : null;
      const v = numero(a.volume_in_usd);
      if (a.kind === 'buy') {
        nc++;
        vc += v ?? 0;
        if (quien) compradores.add(quien);
      } else if (a.kind === 'sell') {
        nv++;
        vv += v ?? 0;
        if (quien) vendedores.add(quien);
      } else {
        continue;
      }
      if (quien) billeteras.add(quien);
    }
    const t = nuevo ?? ahora;
    const b = bloqueVacio('gtt', 'pool', t);
    b.nc = nc;
    b.nv = nv;
    b.vc = usd(vc);
    b.vv = usd(vv);
    b.vol = usd(vc + vv);
    b.bil = billeteras.size;
    b.net = compradores.size - vendedores.size;
    [b.pc, b.pc_base] = porcentajeCompras(vc, vv, nc, nv);
    b.aprox = truncado ? ['vol', 'vc', 'vv', 'nc', 'nv', 'bil', 'net', 'pc'] : ['net'];
    return { t: hora(t), n: ops.length, cubre_s: viejo !== null ? hora(nuevo - viejo) : null, truncado, m1: b };
  } catch {
    return nada;
  }
}

const joven = (edadH, s) => finito(edadH) !== null && edadH * 3600 < s;
// ¿El primer dato (vela o punto del buffer) es de cuando nació la moneda? Como mucho `minimo` s o el 2 % de su vida
// después de nacer. No depende del lapso: así el «desde que nació» es el mismo en todos.
const vioNacer = (tPrimero, ahora, edadH, minimo) => finito(edadH) !== null
  && tPrimero - (ahora - edadH * 3600) <= Math.max(minimo, 0.02 * edadH * 3600);

/** Velas [[ts, apertura, máximo, mínimo, cierre, volumen_usd], …] (rellenadas; 1 min o 15 min) → los lapsos que
 *  cubren (s ≥ paso). p usa como precio de hace s el cierre de la última vela con ts + paso ≤ ahora − s y como
 *  precio de ahora `precio` (el del ent). Si la primera vela es posterior a ahora − s, la moneda es más joven que
 *  el lapso y la primera vela es de cuando nació (± max(2 pasos, 2 % de su vida)), la apertura de la primera con ini.
 *  vol suma las velas con ts > ahora − s. f «velas», alcance «pool». */
export function deVelas(puntos, precio, ahora, edadH = null) {
  const w = {};
  try {
    if (!Array.isArray(puntos) || finito(ahora) === null) return w;
    const velas = puntos
      .filter((v) => Array.isArray(v) && v.length >= 6 && [0, 1, 4, 5].every((i) => finito(v[i]) !== null))
      .sort((a, b) => a[0] - b[0]);
    if (velas.length === 0) return w;
    let paso = Infinity;
    for (let i = 1; i < velas.length; i++) {
      const d = velas[i][0] - velas[i - 1][0];
      if (d > 0 && d < paso) paso = d;
    }
    if (!Number.isFinite(paso)) paso = 60;
    const actual = finito(precio) !== null && precio > 0 ? precio : velas[velas.length - 1][4];
    const ultima = velas[velas.length - 1];
    for (const l of LAPSOS) {
      const s = SEGUNDOS[l];
      if (s < paso) continue;
      const objetivo = ahora - s;
      let base = null, desde = null, ini = false;
      let i = -1;
      for (let k = velas.length - 1; k >= 0; k--) {
        if (velas[k][0] + paso <= objetivo) {
          i = k;
          break;
        }
      }
      if (i >= 0) {
        if (velas[i][0] + paso < objetivo - paso) continue;     // las velas acaban mucho antes: no sirven
        base = velas[i][4];
        desde = velas[i][0] + paso;
      } else if (velas[0][0] <= objetivo) {
        base = velas[0][1];                                     // el objetivo cae dentro de la primera vela
        desde = velas[0][0];
      } else if (joven(edadH, s + paso) && vioNacer(velas[0][0], ahora, edadH, 2 * paso)) {
        base = velas[0][1];                                     // la moneda nació con la primera vela
        desde = velas[0][0];
        ini = true;
      } else {
        continue;                                               // las velas no llegan tan atrás
      }
      if (!(base > 0)) continue;
      const b = bloqueVacio('velas', 'pool', Math.min(ahora, ultima[0] + paso));
      b.p = pct((actual / base - 1) * 100);
      b.ini = ini;
      b.desde = hora(desde);
      if (!ini && Math.abs(desde - objetivo) > limiteAprox(s)) b.aprox = ['p'];
      let vol = 0;
      for (const v of velas) if (v[0] > objetivo) vol += v[5];
      b.vol = usd(vol);
      w[l] = b;
    }
  } catch {
    // nada
  }
  return w;
}

// Por dónde busca deBuffer el precio de hace s en cada lapso (§3.3): el Historial (1 h) y los anillos.
const RUTAS_BUFFER = Object.freeze({
  m1: ['hist'], m5: ['hist'], m15: ['hist', 'm1'], m30: ['hist', 'm1'], h1: ['hist'],
  h4: ['m1', 'm15'], h6: ['m1', 'm15'], h12: ['m1', 'm15'], h24: ['m1', 'm15'], d7: ['m15'],
});

// Los 4 lapsos del modelo cuentan desde ahora, como hasta ahora; los 6 nuevos, desde la hora del último precio (L6).
const DEL_MODELO = new Set(['m5', 'h1', 'h6', 'h24']);
// De qué tramo sin cortes cuenta «calentando» en cada lapso (L8): el del Historial (t_hist) o el de un anillo.
const TRAMO_DE = Object.freeze({ m1: 'hist', m5: 'hist', h1: 'hist', m15: 'm1', m30: 'm1', h4: 'm1', h6: 'm1', h12: 'm1',
  h24: 'm1', d7: 'm15' });
const PASO_ANILLO = Object.freeze({ m1: 60, m15: 900 });

// [t, p] del último punto del Historial en o antes de tRef − s, a toleranciaLapso(s) o menos (punto_hace del PC).
function puntoHace(historial, mint, s, tRef) {
  const serie = historial?.series instanceof Map ? historial.series.get(mint) : null;
  if (!serie || serie.length === 0) return null;
  const obj = tRef - s;
  if (serie[0][0] > obj) return null;
  for (let i = serie.length - 1; i >= 0; i--) if (serie[i][0] <= obj) return obj - serie[i][0] <= toleranciaLapso(s) ? serie[i] : null;
  return null;
}

/** El buffer del navegador (Historial de 1 h y anillos de 24 h y 7 d) → p de los 10 lapsos, con su hora de
 *  referencia (`desde`) y «≈» si el precio de entonces se aleja (§3.4 y §2.3 de spec-lapsos-dinero.md). Los 6 lapsos
 *  nuevos cuentan desde la hora del último precio; los 4 del modelo, desde ahora. Un precio de entonces solo vale a
 *  la tolerancia del lapso o menos. Sin precio de hace s: p null con motivo «calentando» (y los minutos que faltan,
 *  desde el inicio del tramo sin cortes: L8) o «sin_fuente». Si la moneda es más joven que el lapso, p desde el
 *  primer precio con ini si el buffer la vio nacer; si no, «no_existia». f «buf», alcance «token». */
export function deBuffer(historial, anillos, mint, precio, ahora, edadH = null) {
  const w = {};
  try {
    if (finito(ahora) === null) return w;
    const actual = finito(precio);
    const ult = typeof historial?.ultimo === 'function' ? historial.ultimo(mint) : null;
    const t = ult ? ult[0] : ahora;
    const inicios = [];
    const serie = historial?.series instanceof Map ? historial.series.get(mint) : null;
    if (serie && serie.length) inicios.push([serie[0][0], serie[0][1]]);
    for (const a of ['m1', 'm15']) {
      const pr = typeof anillos?.primero === 'function' ? anillos.primero(mint, a) : null;
      if (pr) inicios.push(pr);
    }
    const primerDato = inicios.length ? inicios.reduce((x, y) => (y[0] < x[0] ? y : x)) : null;
    // Inicio del tramo sin cortes que llega hasta ahora. El del anillo, salvo que acabara antes de que empezara el del
    // Historial (la pestaña durmió): entonces cuenta el del Historial.
    const tHist = inicioTramoSerie(serie);
    const tramo = (a) => {
      if (a === 'hist') return tHist;
      const tA = typeof anillos?.inicioTramo === 'function' ? finito(anillos.inicioTramo(mint, a)) : null;
      const ultA = typeof anillos?.ultimo === 'function' ? anillos.ultimo(mint, a) : null;
      if (tHist !== null && (tA === null || !ultA || ultA[0] + PASO_ANILLO[a] * (1 + CORTE_TRAMO[a]) <= tHist)) return tHist;
      return tA;
    };
    for (const l of LAPSOS) {
      const s = SEGUNDOS[l];
      const b = bloqueVacio('buf', 'token', t);
      w[l] = b;
      if (actual === null || actual <= 0) {
        b.motivo = 'sin_fuente';
        continue;
      }
      if (joven(edadH, s)) {
        if (primerDato && vioNacer(primerDato[0], ahora, edadH, 120) && primerDato[1] > 0) {
          b.p = pct((actual / primerDato[1] - 1) * 100);
          b.ini = true;
          b.desde = hora(primerDato[0]);
        } else {
          b.motivo = 'no_existia';
        }
        continue;
      }
      const modelo = DEL_MODELO.has(l);
      const tRef = modelo ? ahora : t;
      let ref = null;
      for (const fuente of RUTAS_BUFFER[l]) {
        if (fuente === 'hist') {
          const pt = puntoHace(historial, mint, s, tRef);
          if (pt) {
            ref = { p: pt[1], t: pt[0], aprox: !modelo && Math.abs(pt[0] - (tRef - s)) > limiteAprox(s) };
            break;
          }
        } else if (typeof anillos?.precioEn === 'function') {
          const r = anillos.precioEn(mint, tRef - s, fuente, s);
          if (r && r.p !== null) {
            ref = r;
            break;
          }
        }
      }
      if (ref && ref.p > 0) {
        b.p = pct((actual / ref.p - 1) * 100);
        b.desde = hora(ref.t);
        if (ref.aprox) b.aprox = ['p'];
      } else {
        const t0 = tramo(TRAMO_DE[l]);
        const faltaS = t0 === null ? s : s - Math.max(0, tRef - t0);
        if (faltaS > 0) {
          b.motivo = 'calentando';
          b.faltan = Math.ceil(faltaS / 60);
        } else {
          b.motivo = 'sin_fuente';
        }
      }
    }
  } catch {
    // nada
  }
  return w;
}

// Suma de fotos (§3.4): cuántas, separadas cuánto y con qué margen.
const SUMAS = Object.freeze({ m15: [3, 300, 30], m30: [6, 300, 30], h4: [4, 3600, 300], h12: [12, 3600, 300] });

/** Suma de fotos de Jupiter («jsum», §3.4) → un bloque, o null. `fotos` = [{t, stats}] (o [[t, stats]]), con t la
 *  hora del dato (t_act) y stats el objeto stats5m (m15 y m30) o stats1h (h4 y h12). Toma la foto más nueva (si no
 *  es más vieja que una separación y su margen) y las anteriores, cada una separada 300 s ± 30 s (o 3600 s ± 300 s)
 *  de la siguiente; si falta una, no hay suma. Suma vc, vv, nc y nv; pc sale de la suma; el resto en null. */
export function deFotos(fotos, lapso, ahora) {
  try {
    const regla = SUMAS[lapso];
    if (!regla || !Array.isArray(fotos) || finito(ahora) === null) return null;
    const [n, sep, tol] = regla;
    const lista = [];
    for (const f of fotos) {
      const t = Array.isArray(f) ? f[0] : esDict(f) ? f.t : null;
      const s = Array.isArray(f) ? f[1] : esDict(f) ? f.stats : null;
      if (finito(t) !== null && t <= ahora && esDict(s)) lista.push({ t, s });
    }
    lista.sort((a, b) => b.t - a.t);
    if (lista.length === 0 || ahora - lista[0].t > sep + tol) return null;
    const elegidas = [lista[0]];
    while (elegidas.length < n) {
      const objetivo = elegidas[elegidas.length - 1].t - sep;
      let mejor = null;
      for (const f of lista) {
        const d = Math.abs(f.t - objetivo);
        if (d <= tol && (!mejor || d < Math.abs(mejor.t - objetivo))) mejor = f;
      }
      if (!mejor) return null;
      elegidas.push(mejor);
    }
    let vc = 0, vv = 0, nc = 0, nv = 0;
    for (const { s } of elegidas) {
      const x = [contador(s, 'buyVolume'), contador(s, 'sellVolume'), contador(s, 'numBuys'), contador(s, 'numSells')];
      if (x.some((v) => v === null)) return null;
      vc += x[0];
      vv += x[1];
      nc += x[2];
      nv += x[3];
    }
    const b = bloqueVacio('jsum', 'token', lista[0].t);
    b.vc = usd(vc);
    b.vv = usd(vv);
    b.vol = usd(vc + vv);
    b.nc = nc;
    b.nv = nv;
    [b.pc, b.pc_base] = porcentajeCompras(vc, vv, nc, nv);
    b.aprox = ['vol', 'vc', 'vv', 'nc', 'nv', 'pc'];
    return b;
  } catch {
    return null;
  }
}

/** Binance (un ticker de 24 h o con ventana) → un bloque: p = priceChangePercent, vol = quoteVolume (USDT ≈ USD),
 *  ops = count; t = closeTime. f «bin», alcance «pool» (un par). Con una lista de tickers, {símbolo: bloque}. */
export function deBinance(ticker) {
  try {
    if (Array.isArray(ticker)) {
      const salida = {};
      for (const x of ticker) {
        const b = deBinance(x);
        if (b && esDict(x) && typeof x.symbol === 'string') salida[x.symbol] = b;
      }
      return salida;
    }
    if (!esDict(ticker)) return null;
    const cierre = numero(ticker.closeTime);
    const b = bloqueVacio('bin', 'pool', cierre !== null ? cierre / 1000 : null);
    b.p = pct(numero(ticker.priceChangePercent));
    b.vol = usd(numero(ticker.quoteVolume));
    b.ops = numero(ticker.count);
    return b;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ mezcla (§3.5)
function rango(f, orden, i) {
  const k = orden.indexOf(f);
  return k === -1 ? orden.length + i : k;
}

/** Junta varios `w` lapso por lapso (§3.5): p del primer bloque que lo tenga (y sea posible: > −100 %) según ORDEN_P;
 *  la actividad, del primer bloque con actividad según ORDEN_ACT, sin mezclar campos de fuentes distintas. f, a y t son los de la
 *  actividad (o los de p si solo hay p). Sin p, el motivo más útil de los que traigan los bloques (límite, ficha,
 *  no existía, calentando con los minutos que faltan) o «sin_fuente». Solo salen los lapsos que trae algún `w`. */
export function mezclar(...ws) {
  const salida = {};
  try {
    for (const l of LAPSOS) {
      const cand = [];
      ws.forEach((w, i) => {
        const b = esDict(w) ? propio(w, l) : undefined;
        if (esDict(b)) cand.push({ b, i });
      });
      if (cand.length === 0) continue;
      const porP = [...cand].sort((x, y) => rango(x.b.f, ORDEN_P[l], x.i) - rango(y.b.f, ORDEN_P[l], y.i));
      const porAct = [...cand].sort((x, y) => rango(x.b.f, ORDEN_ACT[l], x.i) - rango(y.b.f, ORDEN_ACT[l], y.i));
      const bp = porP.find((c) => pValido(c.b.p))?.b ?? null;
      const ba = porAct.find((c) => tieneActividad(c.b))?.b ?? null;
      const r = bloqueVacio();
      const aprox = [];
      if (ba) {
        for (const k of ACTIVIDAD) r[k] = ba[k] ?? null;
        r.f = ba.f ?? null;
        r.a = ba.a ?? null;
        r.t = ba.t ?? null;
        for (const k of Array.isArray(ba.aprox) ? ba.aprox : []) if (k !== 'p' && !aprox.includes(k)) aprox.push(k);
      }
      if (bp) {
        r.p = bp.p;
        r.ini = bp.ini === true;
        r.desde = finito(bp.desde);
        if (Array.isArray(bp.aprox) && bp.aprox.includes('p')) aprox.unshift('p');
        if (!ba) {
          r.f = bp.f ?? null;
          r.a = bp.a ?? null;
          r.t = bp.t ?? null;
        }
      } else {
        let motivo = null, faltan = null;
        for (const m of MOTIVOS) {
          const con = cand.filter((c) => c.b.motivo === m);
          if (con.length) {
            motivo = m;
            if (m === 'calentando') {
              const f = con.map((c) => finito(c.b.faltan)).filter((x) => x !== null);
              faltan = f.length ? Math.min(...f) : null;
            }
            break;
          }
        }
        r.motivo = motivo ?? 'sin_fuente';
        r.faltan = faltan;
        if (!ba) {
          const primero = porP[0].b;
          r.f = primero.f ?? null;
          r.a = primero.a ?? null;
          r.t = primero.t ?? null;
        }
      }
      r.aprox = aprox;
      salida[l] = r;
    }
  } catch {
    // nada
  }
  return salida;
}

/** Añade los lapsos que falten como bloques vacíos con `motivo` (por ejemplo, «ficha» en la lista). */
export function completar(w, motivo = 'sin_fuente') {
  const salida = esDict(w) ? { ...w } : {};
  for (const l of LAPSOS) {
    if (!esDict(salida[l])) {
      const b = bloqueVacio();
      b.motivo = motivo;
      salida[l] = b;
    }
  }
  return salida;
}

// ------------------------------------------------------------------ monedas más jóvenes que el lapso (§3.5, regla 4)
// De dónde sale el cambio «desde que nació», por orden: Jupiter (todos los pools, desde la primera operación), y las
// velas y el buffer que vieron nacer la moneda (con el precio de ahora). El pool de GeckoTerminal y el par de
// DexScreener no valen: un pool más nuevo que la moneda (PumpSwap tras la curva) contaría desde que nació el pool.
const ORDEN_NACIO = Object.freeze(['jup', 'velas', 'buf']);

/** El cambio «desde que nació» de una moneda más joven que algún lapso (§3.5, regla 4), sacado de los `w` sin mezclar:
 *  {p, f, a, t, desde, aprox} o null. Vale un bloque de Jupiter de un lapso más largo que su vida (todo su cambio cae
 *  dentro) o uno de velas o del buffer con ini (la vieron nacer). Entre fuentes manda ORDEN_NACIO; dentro de una, el
 *  lapso más corto. Sin edad, null. */
export function desdeQueNacio(ws, edadH) {
  try {
    if (finito(edadH) === null || edadH < 0 || !Array.isArray(ws)) return null;
    let mejor = null, rMejor = Infinity;
    for (const w of ws) {
      if (!esDict(w)) continue;
      LAPSOS.forEach((l, i) => {
        const b = propio(w, l);
        if (!esDict(b) || !pValido(b.p) || !joven(edadH, SEGUNDOS[l])) return;
        const k = ORDEN_NACIO.indexOf(b.f);
        if (k === -1 || (b.f !== 'jup' && b.ini !== true)) return;
        const r = k * LAPSOS.length + i;
        if (r < rMejor) {
          mejor = b;
          rMejor = r;
        }
      });
    }
    if (!mejor) return null;
    return { p: mejor.p, f: mejor.f, a: mejor.a ?? null, t: hora(mejor.t), desde: finito(mejor.desde),
      aprox: Array.isArray(mejor.aprox) && mejor.aprox.includes('p') };
  } catch {
    return null;
  }
}

/** Regla 4 de §3.5 sobre un `w` ya mezclado: en cada lapso más largo que la vida de la moneda (edad_h × 3600 < s), en
 *  la lista p va en null con «no_existia»; en la ficha, todos esos lapsos llevan el mismo cambio desde que nació
 *  (`nacio`, de desdeQueNacio) con ini, o «no_existia» si no se sabe. La actividad del bloque no cambia (es la de toda
 *  su vida). Sin edad, el `w` queda igual. */
export function aplicarEdad(w, edadH, donde = 'lista', nacio = null) {
  const salida = esDict(w) ? { ...w } : {};
  try {
    if (finito(edadH) === null || edadH < 0) return salida;
    const conValor = donde === 'ficha' && esDict(nacio) && pValido(nacio.p);
    for (const l of LAPSOS) {
      if (!joven(edadH, SEGUNDOS[l])) continue;
      const b = esDict(salida[l]) ? { ...bloqueVacio(), ...salida[l] } : bloqueVacio();
      const aprox = (Array.isArray(b.aprox) ? b.aprox : []).filter((k) => k !== 'p');
      b.motivo = null;
      b.faltan = null;
      if (conValor) {
        b.p = nacio.p;
        b.ini = true;
        b.desde = finito(nacio.desde);
        if (nacio.aprox === true) aprox.unshift('p');
        if (!tieneActividad(b)) {
          b.f = nacio.f ?? null;
          b.a = nacio.a ?? null;
          b.t = finito(nacio.t);
        }
      } else {
        b.p = null;
        b.ini = false;
        b.desde = null;
        b.motivo = 'no_existia';
      }
      b.aprox = aprox;
      salida[l] = b;
    }
  } catch {
    // nada
  }
  return salida;
}
