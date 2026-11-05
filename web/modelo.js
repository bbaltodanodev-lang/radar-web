// Modelo «¿Le meto?» de Radar v2 (§4 de diseno/spec-radar-v2.md).
//
// Traducción fiel de diseno/modelo_ref.py, que es la fuente de verdad: mismos nombres (en camelCase), mismas claves
// de salida (en snake_case, como en el JSON) y las mismas operaciones en el mismo orden. Módulo ES de funciones
// puras: sin DOM, sin red, sin reloj y sin dependencias. Ninguna función exportada lanza excepciones.
//
// Es una estimación, no un consejo: nunca promete subidas. No incluye estafas: se puede perder todo.
//
// Cómo se mantiene igual que Python (lo comprueban pruebas/modelo.test.mjs y pruebas/comparar_modelo_con_python.mjs):
// - sanear(): todo número no finito pasa a null y cada campo de ent se queda solo con su tipo.
// - Donde Python lanza ZeroDivisionError, ValueError u OverflowError, JS daría Infinity o NaN sin avisar. Esas
//   operaciones pasan por divPy, floorPy, sqrtPy, logPy, expPy y cuadradoPy, que fallan igual que Python. Las
//   funciones exportadas atrapan el fallo y devuelven lo más prudente: decidir() da «?» con «sin datos válidos» y
//   todas las cifras en null; siHubieras() deja en null solo la ventana que falla; estabilizar() da «?»; las demás,
//   null (o «—» en los formatos). decidir, si_hubieras y estabilizar de Python atrapan lo mismo en el mismo sitio.
// - profundidad: X es un número finito y positivo, o null (un lado SOL desbordado o redondeado a 0 no se mide).
// - Python pasa los int a float en finito(), como JSON.parse: por encima de 2^53 dan los mismos números y textos.
// - max() y min() de Python con NaN no son Math.max ni Math.min: maxPy y minPy.
// - sum() de Python 3.12+ suma con el método de Neumaier: sumaPy.
// - Formato sin Intl (§4.8). Los enteros de más de 2^53 se escriben con BigInt, como str() de un int de Python.
// - Las funciones auxiliares que reciben ent lo sanean (en Python esperan un ent ya saneado): con un ent saneado
//   dan lo mismo y con uno crudo no fallan. La configuración se mezcla con CONFIG_POR_DEFECTO campo a campo y solo
//   se acepta un valor si tiene el tipo del valor por defecto.

// ------------------------------------------------------------------ configuración (config.json → "decision", §4.3)
function congelar(o) {
  if (typeof o === "object" && o !== null) {
    for (const v of Object.values(o)) congelar(v);
    Object.freeze(o);
  }
  return o;
}

export const CONFIG_POR_DEFECTO = congelar({
  k_curva: 32.19, // SOL virtuales × tokens virtuales / 1e9 en la curva de Pump.fun (30 × 1073 M)
  sol_virtual_inicial: 30.0, // SOL virtuales con los que nace la curva
  tokens_virtuales_iniciales: 1073000000,
  tokens_curva_venta: 793100000, // tokens que vende la curva hasta graduarse (para el % de progreso)
  // PumpSwap, pool canónico: [capitalización mínima en SOL, comisión total por lado en %]. 25 tramos.
  tramos_pumpswap: [[0, 1.25], [420, 1.20], [1470, 1.15], [2460, 1.10], [3440, 1.05], [4420, 1.00],
    [9820, 0.95], [14740, 0.90], [19650, 0.85], [24560, 0.80], [29470, 0.75], [34380, 0.70],
    [39300, 0.65], [44210, 0.60], [49120, 0.55], [54030, 0.525], [58940, 0.50],
    [63860, 0.475], [68770, 0.45], [73680, 0.425], [78590, 0.40], [83500, 0.375],
    [88410, 0.35], [93330, 0.325], [98240, 0.30]],
  // Comisión por lado en % según la fase (§4.2). curva_otra, raydium_cpmm, meteora y otro (o null): 1,00 %.
  comision_pool_pct: { curva: 1.25, curva_otra: 1.00, pumpswap_no_canonico: 0.30, raydium: 0.25,
    raydium_cpmm: 1.00, meteora: 1.00, otro: 1.00 },
  gas_sol: 0.001, // red + prioridad por operación en la app de Pump.fun (FOMO la paga)
  renta_sol: 0.00204, // cuenta del token en la primera compra (Pump.fun)
  renta_recuperable: false, // true si la app devuelve la renta al vender todo (sin comprobar aún)
  impacto_max: 0.03, // pérdida de ida y vuelta tolerada para el «máximo sensato»
  sigma_min: 0.02, sigma_max: 0.60, sigma_defecto: 0.25,
  frescura_s: { precio_si: 30, actividad_si: 60, precio_max: 60, actividad_max: 180, venta_max: 600,
    shield_max: 1800, cotizacion_max: 120 },
  subir_s: 12, // histéresis: tiempo mínimo para subir de veredicto (§4.7)
  presion: { org_min_usd: 1000, org_min_compradores: 5, tot_min_usd: 5000, ops_min: 50 },
  umbrales: {
    desplome_m5: -25.0, desplome_h1: -50.0, // % → NO
    e_no: 0.15, e_si: 0.05, // punto de equilibrio (fracción)
    mmax_min: 10.0, // USD
    edad_min_h: 1.0, // menos de esto: nunca SÍ
    cae_m5: -10.0, frena_m5: -5.0, // %
    presion_min: 0.45, presion_si: 0.55,
    traders_min: 100, netos_min: 0.30,
    p1h_min: 0.35,
    p5_max_1h: 0.30, // el peor caso de 1 h no puede perder más del 30 % del monto
    faltan_datos: 3, // con tantos puntos por datos que faltan → «?»
    tardio_x: 10.0, tardio_presion: 0.60, // subió ×10 o más: hace falta presión real ≥ 60 %
    aviso_subida_x: 5.0, // desde ×5 se lista como riesgo
    venta_trampa: 0.75, // ida y vuelta medida < 75 % de la del modelo → trampa (lo usa el servidor)
    vol_inflado_1: 60.0, vol_inflado_2: 150.0, // volumen 24 h / X (medido: mediana 19 en Pump.fun)
  },
});

const Z5 = 1.6448536269514722; // percentil 95 de la normal (p5 = −Z5, p95 = +Z5)
const RANGO = Object.freeze({ no: 0, "?": 1, espera: 2, si: 3 });
const GRUPO = Object.freeze({ si: 0, espera: 1, "?": 2, no: 3 });
const FASES_MODELO = ["curva", "pumpswap", "raydium", "raydium_cpmm", "meteora"]; // el resto pide cotización

const MENOS = "\u2212"; // signo menos tipográfico
const NBSP = "\u00a0"; // espacio duro: separa miles y el símbolo %
const POR = "\u00d7"; // «×»
const RAYA = "\u2014"; // «—»: lo que dan los formatos cuando no hay un número que escribir

// ------------------------------------------------------------------ operaciones con los fallos de Python
class FalloPy extends Error {} // donde Python lanzaría una excepción

function fallar(motivo) {
  throw new FalloPy(motivo);
}

function divPy(a, b) {
  return b === 0 ? fallar("división por cero") : a / b; // ZeroDivisionError (también con −0 y con NaN / 0)
}

function floorPy(x) {
  return Number.isFinite(x) ? Math.floor(x) : fallar("floor de un número no finito"); // OverflowError, ValueError
}

function sqrtPy(x) {
  return x < 0 ? fallar("raíz de un negativo") : Math.sqrt(x); // ValueError; NaN da NaN
}

function logPy(x) {
  return x <= 0 ? fallar("logaritmo de cero o de un negativo") : Math.log(x); // ValueError; NaN da NaN
}

function expPy(x) {
  const r = Math.exp(x);
  return r === Infinity && x !== Infinity ? fallar("exp desbordada") : r; // OverflowError
}

function cuadradoPy(x) {
  const r = x * x;
  return r === Infinity && Number.isFinite(x) ? fallar("cuadrado desbordado") : r; // x ** 2 → OverflowError
}

const maxPy = (a, b) => (b > a ? b : a); // max(a, b) de Python: con NaN o empate se queda con el primero
const minPy = (a, b) => (b < a ? b : a);

function sumaPy(xs) {
  // sum() de Python 3.12+: empieza en el entero 0 y suma los float con el método de Neumaier.
  if (xs.length === 0) return 0;
  let f = 0 + xs[0];
  let c = 0;
  for (let i = 1; i < xs.length; i++) {
    const x = xs[i];
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x;
    else c += (x - t) + f;
    f = t;
  }
  if (c !== 0 && Number.isFinite(c)) f += c;
  return f;
}

// ------------------------------------------------------------------ tipos y saneo de entradas (§4.4)
const esNumero = (v) => typeof v === "number";
const finito = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const texto = (v) => (typeof v === "string" ? v : null);
const logico = (v) => (typeof v === "boolean" ? v : null);
const esDict = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const dict = (v) => (esDict(v) ? v : {});
const propia = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined); // dict.get de Python
const enRango = (v) => v === "no" || v === "?" || v === "espera" || v === "si";

function sanear(ent) {
  // Copia saneada de ent con todas las claves del contrato (§2.3): lo que falta o no vale queda en null.
  // Números (CAMPOS_NUM de Python): finitos o null. Textos (CAMPOS_TEXTO) y lógicos (CAMPOS_LOGICOS): de su tipo
  // o null. Se escribe como un objeto literal: el doble de rápido que con un bucle y siempre con la misma forma.
  const e = dict(ent);
  const n = (k) => finito(propia(e, k));
  const tx = (k) => texto(propia(e, k));
  const lg = (k) => logico(propia(e, k));
  const contrato = propia(e, "contrato");
  const h = dict(propia(e, "hist"));
  const g = propia(e, "shield_graves");
  const v = dict(propia(e, "venta"));
  const c = propia(e, "cot");
  return {
    contrato: typeof contrato === "string" ? contrato : "",
    precio: n("precio"), t_precio: n("t_precio"), t_act: n("t_act"), mcap: n("mcap"),
    liq_quote_usd: n("liq_quote_usd"), liq_usd: n("liq_usd"), edad_h: n("edad_h"), c_m5: n("c_m5"),
    c_h1: n("c_h1"), c_h6: n("c_h6"), c_h24: n("c_h24"), sigma_h: n("sigma_h"), bv1: n("bv1"), sv1: n("sv1"),
    bo1: n("bo1"), so1: n("so1"), org_compradores1: n("org_compradores1"), ops_c1: n("ops_c1"),
    ops_v1: n("ops_v1"), ops5: n("ops5"), traders1: n("traders1"), netos1: n("netos1"), vol24: n("vol24"),
    organico_score: n("organico_score"), holders: n("holders"), top10: n("top10"), dev_pct: n("dev_pct"),
    dev_mints: n("dev_mints"), dev_migr: n("dev_migr"), t_shield: n("t_shield"),
    fase: tx("fase"), launchpad: tx("launchpad"), organico: tx("organico"), honeypot: tx("honeypot"),
    sigma_fuente: tx("sigma_fuente"),
    canonico: lg("canonico"), mint_libre: lg("mint_libre"), freeze_libre: lg("freeze_libre"),
    sus: propia(e, "sus") === true,
    hist: { m5: finito(propia(h, "m5")), h1: finito(propia(h, "h1")), h6: finito(propia(h, "h6")),
      h24: finito(propia(h, "h24")) },
    shield_graves: Array.isArray(g) ? g.filter((t) => typeof t === "string") : [],
    venta: { ok: logico(propia(v, "ok")), t: finito(propia(v, "t")), r: finito(propia(v, "r")),
      m: finito(propia(v, "m")), app: texto(propia(v, "app")), fallos: finito(propia(v, "fallos")),
      trampa: propia(v, "trampa") === true },
    cot: esDict(c)
      ? { r: finito(propia(c, "r")), m: finito(propia(c, "m")), app: texto(propia(c, "app")), t: finito(propia(c, "t")) }
      : null,
  };
}

function tramosValidos(t) {
  if (!Array.isArray(t) || t.length === 0) return false;
  for (let i = 0; i < t.length; i++) {
    const p = t[i];
    if (!Array.isArray(p) || p.length !== 2 || finito(p[0]) === null || finito(p[1]) === null) return false;
  }
  return true;
}

function mezclarTipado(base, extra) {
  // Como mezclar_config de monitor.py, pero cada valor tiene que ser del tipo del valor por defecto.
  const out = {};
  for (const k of Object.keys(base)) {
    const b = base[k];
    const x = propia(extra, k);
    if (Array.isArray(b)) out[k] = tramosValidos(x) ? x : b;
    else if (esDict(b)) out[k] = esDict(x) ? mezclarTipado(b, x) : b;
    else if (typeof b === "number") out[k] = finito(x) !== null ? x : b;
    else if (typeof b === "boolean") out[k] = typeof x === "boolean" ? x : b;
    else out[k] = b;
  }
  return out;
}

function esquemaDe(base) {
  // [clave, tipo, subesquema] de cada campo de la configuración por defecto (se calcula una vez).
  return Object.keys(base).map((k) => {
    const b = base[k];
    if (Array.isArray(b)) return [k, "tramos", null];
    if (esDict(b)) return [k, "dict", esquemaDe(b)];
    return [k, typeof b, null];
  });
}
const ESQUEMA_CFG = esquemaDe(CONFIG_POR_DEFECTO);

function completa(esquema, x) {
  // ¿Tiene x todas las claves, cada una con su tipo? Sin copiar nada: es la vía rápida.
  for (let i = 0; i < esquema.length; i++) {
    const [k, tipo, sub] = esquema[i];
    const v = propia(x, k);
    if (tipo === "number") {
      if (finito(v) === null) return false;
    } else if (tipo === "dict") {
      if (!esDict(v) || !completa(sub, v)) return false;
    } else if (tipo === "tramos") {
      if (!tramosValidos(v)) return false;
    } else if (tipo === "boolean") {
      if (typeof v !== "boolean") return false;
    }
  }
  return true;
}

function normalizarCfg(cfg) {
  // La de config.json → decision (§2.4) viene completa: se usa tal cual. Una parcial o con tipos equivocados se
  // completa con CONFIG_POR_DEFECTO. No se guarda nada entre llamadas: si quien llama cambia su objeto, se nota.
  if (cfg === CONFIG_POR_DEFECTO || !esDict(cfg)) return CONFIG_POR_DEFECTO;
  try {
    return completa(ESQUEMA_CFG, cfg) ? cfg : mezclarTipado(CONFIG_POR_DEFECTO, cfg);
  } catch {
    return CONFIG_POR_DEFECTO;
  }
}

// ------------------------------------------------------------------ formato (§4.8; idéntico en Python: sin Intl)
function _fmtNum(v, dec, signo) {
  // Coma decimal, miles con espacio duro desde 5 cifras. Redondeo: floor(|v|·10^dec + 0,5).
  if (!esNumero(v)) fallar("no es un número");
  const escala = 10 ** dec;
  const n = floorPy(Math.abs(v) * escala + 0.5);
  let s;
  let frac;
  if (n <= Number.MAX_SAFE_INTEGER) {
    frac = n % escala;
    s = String((n - frac) / escala);
  } else {
    const N = BigInt(n);
    const D = BigInt(escala);
    frac = Number(N % D);
    s = (N / D).toString();
  }
  if (s.length >= 5) {
    const partes = [];
    while (s) {
      partes.unshift(s.slice(-3));
      s = s.slice(0, -3);
    }
    s = partes.join(NBSP);
  }
  if (dec) s += "," + String(frac).padStart(dec, "0");
  if (n === 0) return s;
  if (v < 0) return MENOS + s;
  return signo ? "+" + s : s;
}

function _fmtPct(v) {
  // Porcentaje con signo: «+3,1 %», «−57,8 %», «0,0 %».
  return _fmtNum(v, 1, true) + NBSP + "%";
}

function _fmtUsd(v, signo) {
  // «$460», «$6,40», «+$23», «−$21». Dos decimales por debajo de 10 USD.
  if (!esNumero(v)) fallar("no es un número");
  const dec = Math.abs(v) < 10 ? 2 : 0;
  const s = _fmtNum(v, dec, signo);
  if (s.startsWith("+") || s.startsWith(MENOS)) return s[0] + "$" + s.slice(1);
  return "$" + s;
}

function _fmtX(f) {
  // Factor: «×601», «×5,2».
  if (!esNumero(f)) fallar("no es un número");
  return POR + _fmtNum(f, f >= 10 ? 0 : 1, false);
}

function _fmtEnt(n) {
  return _fmtNum(n, 0, false);
}

function _fmtProb(p) {
  // Probabilidad en «de 100», redondeada hacia abajo: nunca exagera (0,3455 → «34»).
  if (!esNumero(p)) fallar("no es un número");
  return _fmtEnt(floorPy(p * 100 + 1e-9));
}

// ------------------------------------------------------------------ normal estándar (erfc de Numerical Recipes)
function erfc(x) {
  // erfc de Numerical Recipes (error < 1,2e-7). La misma en Python, JS y monitor.py.
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}

function _phi(x) {
  // Función de distribución de la normal estándar, Φ(x).
  return 0.5 * erfc(-x / Math.SQRT2);
}

// ------------------------------------------------------------------ comisiones (§4.2)
function _comisionPool(ent, solUsd, cfg) {
  // Comisión del pool por lado (fracción). La cobra el programa en cadena: se paga igual en Pump.fun y en FOMO.
  const tabla = cfg.comision_pool_pct;
  const fase = ent.fase;
  if (fase === "curva") return tabla.curva / 100;
  if (fase === "pumpswap") {
    if (ent.canonico === false) return tabla.pumpswap_no_canonico / 100;
    const mcap = ent.mcap;
    const mcapSol = mcap !== null && solUsd !== null && solUsd > 0 ? mcap / solUsd : 0;
    let tasa = cfg.tramos_pumpswap[0][1];
    for (const [umbral, t] of cfg.tramos_pumpswap) {
      if (mcapSol >= umbral) tasa = t;
    }
    return tasa / 100;
  }
  if (fase === "curva_otra" || fase === "raydium" || fase === "raydium_cpmm" || fase === "meteora") {
    return tabla[fase] / 100;
  }
  return tabla.otro / 100; // otro, null o cualquier fase desconocida (también CLMM y DLMM)
}

function _comisionApp(v, app) {
  // Comisión de la app sobre el tamaño de la orden (USD). Pump.fun no cobra extra.
  if (app !== "fomo" || v <= 0) return 0.0;
  if (v < 5) return minPy(v, 0.10);
  if (v < 47.5) return 0.02 * v;
  if (v <= 190) return 0.95;
  return 0.005 * v;
}

function _gasUsd(app, lado, solUsd, cfg) {
  // Gas de cada orden en USD. La compra en Pump.fun incluye la renta de la cuenta del token (unos $0,19).
  if (app === "fomo") return 0.0;
  if (lado === "compra") return (cfg.gas_sol + cfg.renta_sol) * solUsd;
  return (cfg.gas_sol - (cfg.renta_recuperable === true ? cfg.renta_sol : 0.0)) * solUsd;
}

// ------------------------------------------------------------------ profundidad (x·y=k)
function _profundidad(ent, solUsd, cfg) {
  // X = USD del lado SOL del pool (lo que mueve el precio), liquidez real y progreso de la curva.
  // X es un número finito y positivo, o null: un lado SOL que se desborda (Infinity) o que se redondea a 0
  // (5e-324 / 2) no es una liquidez medible.
  const precio = ent.precio;
  if (ent.fase === "curva") {
    if (precio === null || precio <= 0 || solUsd === null || solUsd <= 0) {
      return { X: null, fx: null, liq_real: null, prog: null };
    }
    const x = sqrtPy(cfg.k_curva * 1e9 * precio * solUsd);
    const vSol = divPy(x, solUsd);
    if (!(Number.isFinite(x) && vSol > 0)) { // desbordado, o redondeado a 0 (y vTok dividiría por 0)
      return { X: null, fx: null, liq_real: null, prog: null };
    }
    const vTok = divPy(cfg.k_curva * 1e9, vSol);
    const prog = divPy(cfg.tokens_virtuales_iniciales - vTok, cfg.tokens_curva_venta) * 100;
    const liqReal = maxPy(0.0, (vSol - cfg.sol_virtual_inicial) * solUsd);
    return { X: x, fx: "curva", liq_real: liqReal, prog: maxPy(0.0, minPy(100.0, prog)) };
  }
  const q = ent.liq_quote_usd; // lado SOL (o USDC/USDT) del par principal, ya en USD
  const usd = ent.liq_usd;
  if (q !== null && q > 0) return { X: q, fx: "quote", liq_real: usd, prog: null };
  if (usd !== null && usd / 2 > 0) return { X: usd / 2, fx: "usd/2", liq_real: usd, prog: null }; // sin redondear a 0
  return { X: null, fx: null, liq_real: usd, prog: null };
}

function _valorFinal(m, f, x, fee, app, solUsd, cfg) {
  // USD que te quedan si entras con m en un pool con lado SOL x y el precio pasa a f veces el de la entrada.
  const a = maxPy(0.0, m - _comisionApp(m, app) - _gasUsd(app, "compra", solUsd, cfg)) * (1 - fee);
  const v0 = divPy(a * x, x + a); // impacto de compra
  const b = v0 * f;
  const x1 = x * sqrtPy(f); // el lado SOL de x·y=k crece con √f
  const s = divPy(b * x1, x1 + b) * (1 - fee); // impacto y comisión de venta
  return maxPy(0.0, s - _comisionApp(s, app) - _gasUsd(app, "venta", solUsd, cfg));
}

function _equilibrio(m, x, fee, app, solUsd, cfg) {
  // f* con valorFinal = m (bisección en ln f, entre ln 0,5 y ln 1000, 80 pasos). null si ni ×1000 recupera.
  let lo = logPy(0.5);
  let hi = logPy(1000);
  if (_valorFinal(m, expPy(hi), x, fee, app, solUsd, cfg) < m) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (_valorFinal(m, expPy(mid), x, fee, app, solUsd, cfg) >= m) hi = mid;
    else lo = mid;
  }
  return expPy(hi);
}

function _idaVueltaPool(m, x, fee) {
  // Fracción que vuelve al comprar y vender m al instante, solo con comisión del pool e impacto (sin app ni gas).
  // La usa el servidor para marcar trampas en la venta. null si m o x no son positivos.
  if (m === null || m <= 0 || x === null || x <= 0) return null;
  const a = m * (1 - fee);
  const v0 = divPy(a * x, x + a);
  return divPy(divPy(v0 * x, x + v0) * (1 - fee), m);
}

function _maximoSensato(x, fee, cfg) {
  // Monto con el que el impacto de ida y vuelta llega a impacto_max, redondeado hacia abajo a 5, 10 o 50.
  const p = cfg.impacto_max;
  const bruto = divPy(divPy(p * x, 2 * (1 - p)), 1 - fee);
  const paso = bruto < 100 ? 5 : bruto < 1000 ? 10 : 50;
  return floorPy(bruto / paso) * paso;
}

// ------------------------------------------------------------------ volatilidad y probabilidades
function _volatilidad(ent, cfg) {
  // σ por hora (log), acotada entre sigma_min y sigma_max. En el tope la fuente es «tope» (nunca SÍ).
  const lo = cfg.sigma_min;
  const hi = cfg.sigma_max;
  let s = ent.sigma_h;
  if (s !== null) { // medida por el servidor (buffer o velas): se usa con su fuente
    if (s >= hi) return [hi, "tope"];
    return [maxPy(lo, s), ent.sigma_fuente || "medida"];
  }
  const edad = ent.edad_h;
  const partes = [];
  for (const [v, h] of [[ent.c_m5, 1 / 12], [ent.c_h1, 1.0], [ent.c_h6, 6.0], [ent.c_h24, 24.0]]) {
    if (v !== null && v > -100 && (edad === null || edad >= h)) partes.push(cuadradoPy(logPy(1 + v / 100)) / h);
  }
  if (partes.length === 0) return [cfg.sigma_defecto, "defecto"];
  s = sqrtPy(sumaPy(partes) / partes.length);
  if (s >= hi) return [hi, "tope"];
  return [maxPy(lo, s), "aprox"];
}

function _probGanar(fEq, s, horas) {
  // P(precio al cumplirse «horas» > f*). Deriva μ = −σ²/2: el precio esperado es el actual (sin subida inventada).
  return 1 - _phi(divPy(logPy(fEq) + s * s / 2 * horas, s * sqrtPy(horas)));
}

function _factorP5(s, horas) {
  // Factor de precio del peor caso razonable (percentil 5).
  return expPy(-s * s / 2 * horas - Z5 * s * sqrtPy(horas));
}

function _factorP95(s, horas) {
  // Factor de precio del mejor caso razonable (percentil 95).
  return expPy(-s * s / 2 * horas + Z5 * s * sqrtPy(horas));
}

// ------------------------------------------------------------------ presión compradora
function _presion(ent, cfg) {
  // Compras/(compras+ventas) de la última hora: orgánica si hay base, si no total, si no por operaciones.
  const c = cfg.presion;
  const bo = ent.bo1;
  const so = ent.so1;
  const ob = ent.org_compradores1;
  if (bo !== null && so !== null && bo + so >= c.org_min_usd && (ob || 0) >= c.org_min_compradores) {
    return [divPy(bo, bo + so), "org"];
  }
  const bv = ent.bv1;
  const sv = ent.sv1;
  if (bv !== null && sv !== null && bv + sv >= c.tot_min_usd) return [divPy(bv, bv + sv), "tot"];
  const oc = ent.ops_c1;
  const ov = ent.ops_v1;
  if (oc !== null && ov !== null && oc + ov >= c.ops_min) return [divPy(oc, oc + ov), "ops"];
  return [null, null];
}

// ------------------------------------------------------------------ riesgo de estafa (no depende del monto)
function _riesgo(ent, x, cfg) {
  // Bloqueantes y puntos (señales reales y datos que faltan, por separado). Nunca existe el nivel «Bajo».
  const bloqueos = [];
  const items = [];
  let pts = 0;
  let faltan = 0;
  if (ent.freeze_libre === false) bloqueos.push("pueden congelar tu saldo");
  if (ent.mint_libre === false) bloqueos.push("pueden crear más monedas");
  for (const t of ent.shield_graves || []) {
    if (!bloqueos.includes(t)) bloqueos.push(t);
  }
  if (ent.sus === true) bloqueos.push("Jupiter la marca como sospechosa");
  if (ent.honeypot === "yes") bloqueos.push("GeckoTerminal la marca como trampa");
  const venta = ent.venta || {};
  if ((venta.fallos || 0) >= 2) bloqueos.push("no hay ruta para vender");
  else if (venta.trampa === true) bloqueos.push("vender cuesta mucho más de lo normal");
  if (ent.mint_libre === null && ent.freeze_libre === null) {
    faltan += 1;
    items.push("sin dato de permisos");
  }
  const top = ent.top10;
  if (top === null) {
    faltan += 1;
    items.push("sin dato de concentración");
  } else {
    const p = top >= 50 ? 3 : top >= 30 ? 2 : top >= 20 ? 1 : 0;
    pts += p;
    if (p >= 2) items.push(`10 billeteras tienen el ${_fmtEnt(top)}${NBSP}%`);
  }
  const dev = ent.dev_pct;
  const mints = ent.dev_mints;
  const migr = ent.dev_migr;
  if (dev === null && mints === null) {
    faltan += 1;
    items.push("sin datos del creador");
  } else if (dev !== null && dev >= 3) {
    pts += dev >= 10 ? 2 : 1;
    items.push(`el creador tiene el ${_fmtEnt(dev)}${NBSP}%`);
  }
  if ((mints || 0) >= 50 && divPy(migr || 0, mints) < 0.05) {
    pts += 1;
    items.push(`creador en serie: ${_fmtEnt(mints)} monedas, ${_fmtEnt(migr || 0)} graduadas`);
  }
  const edad = ent.edad_h;
  if (edad === null) {
    faltan += 1;
    items.push("sin dato de edad");
  } else if (edad < 6) {
    pts += edad < 1 ? 2 : 1;
    items.push(edad < 1 ? "menos de 1 hora de vida" : "menos de 6 horas de vida");
  }
  const holders = ent.holders;
  if (holders === null) {
    faltan += 1;
    items.push("sin dato de dueños");
  } else if (holders < 100) {
    pts += 1;
    items.push("menos de 100 dueños");
  }
  if (ent.organico === "low" && edad !== null && edad >= 1) {
    pts += 1;
    items.push("actividad poco orgánica (bots)");
  }
  const vol24 = ent.vol24;
  if (x && vol24) {
    const veces = divPy(vol24, x);
    if (veces > cfg.umbrales.vol_inflado_2) {
      pts += 2;
      items.push(`volumen inflado (${_fmtX(veces)} su liquidez)`);
    } else if (veces > cfg.umbrales.vol_inflado_1) {
      pts += 1;
      items.push("volumen inflado para su liquidez");
    }
  }
  // Liquidez que se puede retirar: solo la curva y el PumpSwap canónico (LP quemado) están a salvo.
  const fase = ent.fase;
  const retirable = (fase !== "curva" && fase !== "pumpswap")
    || (fase === "pumpswap" && (ent.canonico === false
      || (ent.canonico === null && ent.launchpad !== "pump.fun")));
  if (retirable && (edad === null || edad < 72)) {
    pts += 1;
    items.push("pool nuevo: su liquidez se puede retirar");
  }
  const total = pts + faltan;
  const nivel = bloqueos.length > 0 || pts >= 6 ? "Muy alto" : total >= 3 ? "Alto" : "Moderado";
  return { nivel, pts: total, pts_faltan: faltan, bloqueo: bloqueos.length > 0 ? bloqueos[0] : null,
    items: bloqueos.concat(items) };
}

function _nacidaEnPump(ent) {
  // La moneda nació en Pump.fun: launchpad «pump.fun», o launchpad null y el contrato termina en «pump».
  const lp = ent.launchpad;
  const c = ent.contrato;
  return lp === "pump.fun" || (lp === null && typeof c === "string" && c.endsWith("pump"));
}

function _esPump(ent) {
  // ¿Se opera en la app de Pump.fun? Solo la curva y el PumpSwap de una moneda nacida en Pump.fun.
  const fase = ent.fase;
  return fase === "curva" || (fase === "pumpswap" && _nacidaEnPump(ent));
}

function _curvaPump(cfg) {
  // Capitalización al graduarse (≈410,9 SOL) y subida de la curva entera (≈×14,7), sin guardarlas en la config.
  const k = cfg.k_curva * 1e18;
  const t0 = cfg.tokens_virtuales_iniciales;
  const grad = divPy(k, cuadradoPy(t0 - cfg.tokens_curva_venta));
  return [grad, divPy(grad, divPy(k, cuadradoPy(t0)))];
}

function _subida(ent, solUsd, cfg) {
  // f_sub y su texto (regla 16 y riesgo «ya subió ×…»).
  // Nacida en Pump.fun y con menos de 24 h: desde la graduación (la curva sola multiplica ×14,7).
  // En otro caso: 1 + c_h24/100 («en 24 h», o «desde que nació» si tiene menos de 24 h).
  const edad = ent.edad_h;
  const c24 = ent.c_h24;
  const f24 = c24 !== null && c24 > -100 ? 1 + c24 / 100 : null;
  if (_nacidaEnPump(ent) && edad !== null && edad < 24) {
    const [grad, curva] = _curvaPump(cfg);
    const mcap = ent.mcap;
    let f;
    if (mcap !== null && mcap > 0) f = divPy(divPy(mcap, solUsd), grad);
    else if (f24 !== null) f = divPy(f24, curva);
    else return [null, ""];
    return [f, `ya subió ${_fmtX(f)} desde que se graduó`];
  }
  if (f24 === null) return [null, ""];
  return [f24, `ya subió ${_fmtX(f24)} ` + (edad !== null && edad < 24 ? "desde que nació" : "en 24 h")];
}

// ------------------------------------------------------------------ veredicto (§4.4)
function _vacio(linea) {
  // Salida de la regla 0: veredicto «?» con todas las cifras en null.
  return { veredicto: "?", linea, regla: 0,
    X: null, fx: null, liq_real: null, prog: null, phi: null,
    E: null, E_fuente: null, Mmax: null, R1: null, costo_usd: null, renta_usd: null,
    p_ganar: { m5: null, h1: null, h24: null }, p5: { h1: null, h24: null },
    p95: { h1: null, h24: null }, sigma: null, sigma_fuente: null,
    presion: null, presion_fuente: null, impulso: false,
    riesgo: { nivel: null, pts: null, pts_faltan: null, bloqueo: null, items: [] },
    faltan: null, motivos: [], riesgos: [] };
}

function _decidir(ent, m, app, solUsd, ahora, cfg) {
  // Veredicto «si» / «espera» / «no» / «?» para entrar con m USD en la app elegida. «regla» es la regla de §4.4
  // que decidió (17 también para la 17b).
  const e = sanear(ent);
  m = finito(m);
  solUsd = finito(solUsd);
  ahora = finito(ahora);
  app = app === "fomo" ? "fomo" : "pumpfun";
  const u = cfg.umbrales;
  const fr = cfg.frescura_s;
  const precio = e.precio;
  const tP = e.t_precio;
  const tA = e.t_act;

  // Regla 0: sin datos válidos (sale en el acto). Sin «ahora» no se puede medir ninguna edad.
  if (solUsd === null || solUsd <= 0 || precio === null || precio <= 0 || m === null || m <= 0 || ahora === null
    || (tP !== null && ahora - tP < -5)) {
    return _vacio("sin datos válidos");
  }

  const prof = _profundidad(e, solUsd, cfg);
  const x = prof.X;
  const fee = _comisionPool(e, solUsd, cfg);
  const [s, sFuente] = _volatilidad(e, cfg);
  const rg = _riesgo(e, x, cfg);
  const [pr, prFuente] = _presion(e, cfg);
  const c5 = e.c_m5;
  const c1 = e.c_h1;
  const edad = e.edad_h;
  const edadPrecio = tP !== null ? maxPy(0.0, ahora - tP) : null; // null = infinita
  const edadAct = tA !== null ? maxPy(0.0, ahora - tA) : null;

  let fEq = null;
  let E = null;
  let mmax = null;
  let r1 = null;
  let pg = { m5: null, h1: null, h24: null };
  let p5 = { h1: null, h24: null };
  let p95 = { h1: null, h24: null };
  let eFuente = "modelo";
  if (x !== null) {
    mmax = _maximoSensato(x, fee, cfg);
    r1 = _valorFinal(m, 1.0, x, fee, app, solUsd, cfg);
    fEq = _equilibrio(m, x, fee, app, solUsd, cfg);
    if (fEq !== null) {
      E = fEq - 1;
      // Cotización real de Jupiter para este mismo monto y app (≤ 120 s): manda la más cara.
      const cot = e.cot;
      if (cot !== null && cot.r !== null && cot.m === m && cot.app === app
        && cot.t !== null && ahora - cot.t <= fr.cotizacion_max) {
        const a = m - _comisionApp(m, app) - _gasUsd(app, "compra", solUsd, cfg);
        const vuelta = cot.r * a;
        const neto = vuelta - _comisionApp(vuelta, app) - _gasUsd(app, "venta", solUsd, cfg);
        const eMed = neto > 0 ? divPy(m, neto) - 1 : null;
        if (eMed === null) {
          fEq = null;
          E = null;
        } else if (eMed > E) {
          E = eMed;
          fEq = 1 + eMed;
          eFuente = "medido";
        }
      }
    }
    if (fEq !== null) {
      pg = { m5: _probGanar(fEq, s, 1 / 12), h1: _probGanar(fEq, s, 1.0), h24: _probGanar(fEq, s, 24.0) };
    }
    p5 = { h1: _valorFinal(m, _factorP5(s, 1.0), x, fee, app, solUsd, cfg) - m,
      h24: _valorFinal(m, _factorP5(s, 24.0), x, fee, app, solUsd, cfg) - m };
    p95 = { h1: _valorFinal(m, _factorP95(s, 1.0), x, fee, app, solUsd, cfg) - m,
      h24: _valorFinal(m, _factorP95(s, 24.0), x, fee, app, solUsd, cfg) - m };
  }
  const [fSub, textoSubida] = _subida(e, solUsd, cfg);
  const textoVentas = pr !== null ? `dominan las ventas (${_fmtEnt(pr * 100)}${NBSP}% compras)` : "";

  // Impulso: la primera condición que falla da el texto.
  const tr = e.traders1;
  const netos = e.netos1;
  let faltaImp;
  if (c1 === null) faltaImp = "sin dato de 1 h";
  else if (c1 <= 0) faltaImp = `sin impulso (${_fmtPct(c1)} en 1 h)`;
  else if (c5 === null) faltaImp = "sin dato de 5 min";
  else if (c5 <= u.frena_m5) faltaImp = `frena: ${_fmtPct(c5)} en 5 min`;
  else if (pr === null) faltaImp = "sin datos de compras";
  else if (pr < u.presion_si) faltaImp = `compras flojas (${_fmtEnt(pr * 100)}${NBSP}%)`;
  else if (tr === null || tr < u.traders_min) faltaImp = `pocas billeteras (${_fmtEnt(tr || 0)} en 1 h)`;
  else if (netos !== null && tr > 0 && divPy(netos, tr) < u.netos_min) {
    faltaImp = `pocos compradores netos (${_fmtEnt(divPy(netos, tr) * 100)}${NBSP}%)`;
  } else faltaImp = null;
  const impulso = faltaImp === null;

  const venta = e.venta;
  const ventaOk = venta.ok === true && venta.t !== null && ahora - venta.t <= fr.venta_max
    && (venta.app === app || venta.app === "pumpfun"); // la ruta de Pump.fun es la más estricta
  const tSh = e.t_shield;
  const shieldOk = tSh !== null && ahora - tSh <= fr.shield_max;
  const sinModelo = !FASES_MODELO.includes(e.fase); // curva_otra, otro o null: sin SÍ sin E medido

  // Las 9 condiciones del SÍ, en orden: la primera que falla es la línea de ESPERA.
  const faltas = [];
  if (rg.nivel !== "Moderado") faltas.push(`riesgo de estafa ${rg.nivel.toLowerCase()}`); // 1
  if (E === null || E > u.e_si) { // 2
    faltas.push(E !== null ? `cuesta ${_fmtPct(E * 100)} recuperar` : "liquidez insuficiente");
  } else if (sinModelo && eFuente !== "medido") {
    faltas.push("falta la cotización real");
  }
  if (!impulso) faltas.push(faltaImp); // 3
  if (prFuente !== "org") faltas.push("sin datos de compras reales"); // 4
  if (pg.h1 === null || pg.h1 < u.p1h_min) { // 5
    const quieta = fEq !== null && fEq > 1 && s < sqrtPy(2 * logPy(fEq));
    faltas.push(quieta ? `se mueve poco (${_fmtProb(pg.h1 || 0)} de 100)`
      : `pocas probabilidades (${_fmtProb(pg.h1 || 0)} de 100)`);
  }
  if (sFuente === "tope" || p5.h1 === null || p5.h1 < -u.p5_max_1h * m) { // 6
    faltas.push(`demasiado volátil: 1 de 20 pierde ${_fmtUsd(-(p5.h1 || 0), false)} en 1 h`);
  }
  if (edad === null) faltas.push("sin dato de edad"); // 7
  if (!shieldOk) faltas.push("revisando avisos de Jupiter"); // 8
  if (!ventaOk) faltas.push("verificando la venta"); // 9

  const resultado = (v, linea, regla) => {
    const posibles = [
      [E !== null && E <= u.e_si, E !== null ? `recuperas con ${_fmtPct(E * 100)}` : ""],
      [pr !== null && pr >= u.presion_si,
        `${_fmtEnt((pr || 0) * 100)}${NBSP}% de compras ${prFuente === "org" ? "reales " : ""}en 1 h`],
      [c1 !== null && c1 > 0 && (tr || 0) >= u.traders_min,
        `${_fmtPct(c1 || 0)} en 1 h con ${_fmtEnt(tr || 0)} billeteras`],
      [rg.nivel === "Moderado", "riesgo de estafa moderado"],
      [e.organico === "high", "actividad real alta"],
      [mmax !== null && m <= mmax, `liquidez para salir hasta ${_fmtUsd(mmax || 0, false)}`],
    ];
    const motivos = [];
    for (const [ok, t] of posibles) {
      if (ok && t !== linea && v !== "no") motivos.push(t);
    }
    const extra = [
      [c5 !== null && c5 <= u.cae_m5, `cae ${_fmtPct(c5 || 0)} en 5 min`],
      [mmax !== null && m > mmax, `con ${_fmtUsd(m, false)} el impacto pasa del 3${NBSP}%`],
      [E !== null && E > u.e_si, `necesita ${_fmtPct((E || 0) * 100)} para recuperar`],
      [pr !== null && pr < u.presion_min, textoVentas],
      [fSub !== null && fSub >= u.aviso_subida_x, textoSubida],
    ];
    const riesgos = [];
    for (const t of rg.items.concat(extra.filter(([ok]) => ok).map(([, t2]) => t2))) {
      if (t !== linea && !riesgos.includes(t)) riesgos.push(t);
    }
    const renta = app === "pumpfun" && cfg.renta_recuperable !== true ? cfg.renta_sol * solUsd : 0.0;
    return {
      veredicto: v, linea, regla,
      X: x, fx: prof.fx, liq_real: prof.liq_real, prog: prof.prog, phi: fee,
      E, E_fuente: E !== null ? eFuente : null, Mmax: mmax,
      R1: r1, costo_usd: r1 !== null ? m - r1 : null, renta_usd: renta,
      p_ganar: pg, p5, p95, sigma: s, sigma_fuente: sFuente,
      presion: pr, presion_fuente: prFuente, impulso,
      riesgo: rg,
      // Una ESPERA por regla (10 a 16) cuenta esa regla como una condición más (§4.7).
      faltan: faltas.length + (v === "espera" && regla >= 10 && regla <= 16 ? 1 : 0),
      motivos: motivos.slice(0, 3), riesgos: riesgos.slice(0, 3),
    };
  };

  // Reglas en orden (§4.4): la primera que se cumple decide.
  if (rg.bloqueo !== null) return resultado("no", rg.bloqueo, 1); // 1
  if (app === "pumpfun" && !_esPump(e)) return resultado("no", "no se opera en Pump.fun", 2); // 2
  if (edadPrecio === null || edadPrecio > fr.precio_max || edadAct === null || edadAct > fr.actividad_max) {
    return resultado("?", "sin datos frescos", 3); // 3
  }
  if (x === null) return resultado("no", "sin liquidez medible", 4); // 4
  if (c5 !== null && c5 <= u.desplome_m5) return resultado("no", `se desploma: ${_fmtPct(c5)} en 5 min`, 5); // 5
  if (c1 !== null && c1 <= u.desplome_h1) return resultado("no", `se desploma: ${_fmtPct(c1)} en 1 h`, 5);
  if (rg.nivel === "Muy alto") return resultado("no", "riesgo de estafa muy alto", 6); // 6
  if (fEq === null || mmax < u.mmax_min) return resultado("no", "liquidez insuficiente", 7); // 7
  if (E > u.e_no) return resultado("no", `necesita ${_fmtPct(E * 100)} para recuperar`, 8); // 8
  if (rg.pts_faltan >= u.faltan_datos) return resultado("?", "faltan datos de seguridad", 9); // 9
  if (m > mmax) return resultado("espera", `con ${_fmtUsd(m, false)} el impacto pasa del 3${NBSP}%`, 10); // 10
  if (edad !== null && edad < u.edad_min_h) return resultado("espera", "menos de 1 hora de vida", 11); // 11
  if (e.organico === "low") return resultado("espera", "actividad poco orgánica (bots)", 12); // 12
  if (c5 !== null && c5 <= u.cae_m5) return resultado("espera", `cae ${_fmtPct(c5)} en 5 min`, 13); // 13
  if (e.ops5 === 0) return resultado("espera", "sin operaciones en 5 min", 14); // 14
  if (pr !== null && pr < u.presion_min) return resultado("espera", textoVentas, 15); // 15
  if (fSub !== null && fSub >= u.tardio_x && !(prFuente === "org" && pr >= u.tardio_presion)) {
    return resultado("espera", textoSubida, 16); // 16
  }
  if (faltas.length === 0) { // 17 y 17b
    if (edadPrecio <= fr.precio_si && edadAct <= fr.actividad_si) {
      return resultado("si", `recuperas con ${_fmtPct(E * 100)}`, 17);
    }
    return resultado("?", "esperando datos frescos", 17);
  }
  return resultado("espera", faltas[0], 18); // 18
}

// ------------------------------------------------------------------ «Si hubieras metido» (§4.6)
function _siHubieras(ent, m, app, solUsd, cfg) {
  // Ganancia o pérdida (USD) si hubieras entrado hace 5 min, 1 h, 6 h y 24 h, con la profundidad de entonces.
  const e = sanear(ent);
  m = finito(m);
  solUsd = finito(solUsd);
  app = app === "fomo" ? "fomo" : "pumpfun";
  const precio = e.precio;
  const out = { m5: null, h1: null, h6: null, h24: null };
  if (solUsd === null || solUsd <= 0 || precio === null || precio <= 0 || m === null || m <= 0) return out;
  const x = _profundidad(e, solUsd, cfg).X;
  const fee = _comisionPool(e, solUsd, cfg);
  const edad = e.edad_h;
  const hist = e.hist;
  for (const [w, horas, c] of [["m5", 1 / 12, e.c_m5], ["h1", 1.0, e.c_h1],
    ["h6", 6.0, e.c_h6], ["h24", 24.0, e.c_h24]]) {
    try {
      if (edad !== null && edad < horas) continue; // «no existía»
      let p0 = hist[w];
      if ((p0 === null || p0 <= 0) && c !== null && c > -100) p0 = divPy(precio, 1 + c / 100);
      if (p0 === null || p0 <= 0 || x === null) continue;
      const f = divPy(precio, p0);
      let x0 = divPy(x, sqrtPy(f));
      if (e.fase === "curva") x0 = maxPy(x0, cfg.sol_virtual_inicial * solUsd);
      const r = _valorFinal(m, f, x0, fee, app, solUsd, cfg) - m;
      out[w] = Number.isFinite(r) ? r : null; // un producto desbordado (+Infinity) tampoco es una cifra
    } catch {
      out[w] = null; // desborde o 0 por subdesbordamiento: solo esta ventana queda en null, las demás siguen
    }
  }
  return out;
}

// ================================================================== API pública (nunca lanza excepciones)
const decValidos = (dec) => (Number.isInteger(dec) && dec >= 0 && dec <= 20 ? dec : null);
const conNull = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};
const conRaya = (fn) => {
  try {
    return fn();
  } catch {
    return RAYA;
  }
};

/** Número con coma decimal y miles con espacio duro (desde 5 cifras). «—» si v no es un número finito. */
export function fmtNum(v, dec, signo = false) {
  return conRaya(() => {
    const d = decValidos(dec);
    return d === null ? RAYA : _fmtNum(v, d, Boolean(signo));
  });
}

/** «+3,1 %», «−57,8 %», «0,0 %». */
export function fmtPct(v) {
  return conRaya(() => _fmtPct(v));
}

/** «$460», «$6,40», «+$23», «−$21». */
export function fmtUsd(v, signo = false) {
  return conRaya(() => _fmtUsd(v, Boolean(signo)));
}

/** «×601», «×5,2». */
export function fmtX(f) {
  return conRaya(() => _fmtX(f));
}

/** Entero con miles: «1160», «12 500». */
export function fmtEnt(n) {
  return conRaya(() => _fmtEnt(n));
}

/** Probabilidad en «de 100», redondeada hacia abajo: 0,3455 → «34». */
export function fmtProb(p) {
  return conRaya(() => _fmtProb(p));
}

/** Φ(x) de la normal estándar con la erfc de Numerical Recipes (error < 4,2e-8). null si x no es un número. */
export function phi(x) {
  return esNumero(x) ? _phi(x) : null;
}

/** Comisión del pool por lado (fracción) según la fase. */
export function comisionPool(ent, solUsd, cfg) {
  return conNull(() => _comisionPool(sanear(ent), finito(solUsd), normalizarCfg(cfg)));
}

/** Comisión de la app sobre una orden de v USD (FOMO; Pump.fun no cobra extra). */
export function comisionApp(v, app) {
  if (app !== "fomo") return 0.0;
  return esNumero(v) ? _comisionApp(v, "fomo") : null;
}

/** Gas de una orden en USD («compra» incluye la renta de la cuenta del token en Pump.fun). */
export function gasUsd(app, lado, solUsd, cfg) {
  if (app === "fomo") return 0.0;
  return esNumero(solUsd) ? conNull(() => _gasUsd(app, lado, solUsd, normalizarCfg(cfg))) : null;
}

/** {X, fx, liq_real, prog}: lado SOL del pool en USD, su fuente, liquidez real y progreso de la curva. */
export function profundidad(ent, solUsd, cfg) {
  try {
    return _profundidad(sanear(ent), finito(solUsd), normalizarCfg(cfg));
  } catch {
    return { X: null, fx: null, liq_real: null, prog: null };
  }
}

const numeros = (...vs) => vs.every(esNumero);

/** USD que te quedan si entras con m y el precio pasa a f veces el de entrada. */
export function valorFinal(m, f, x, fee, app, solUsd, cfg) {
  if (!numeros(m, f, x, fee) || (app !== "fomo" && !esNumero(solUsd))) return null;
  return conNull(() => _valorFinal(m, f, x, fee, app, solUsd, normalizarCfg(cfg)));
}

/** f* con valorFinal(f*) = m; null si ni ×1000 recupera. */
export function equilibrio(m, x, fee, app, solUsd, cfg) {
  if (!numeros(m, x, fee) || (app !== "fomo" && !esNumero(solUsd))) return null;
  return conNull(() => _equilibrio(m, x, fee, app, solUsd, normalizarCfg(cfg)));
}

/** Fracción que vuelve al comprar y vender m al instante (solo pool). null si m o x no son positivos. */
export function idaVueltaPool(m, x, fee) {
  if (m === null || m === undefined || x === null || x === undefined) return null;
  if (!numeros(m, x, fee)) return null;
  return conNull(() => _idaVueltaPool(m, x, fee));
}

/** Monto máximo sensato (impacto de ida y vuelta del 3 %), redondeado hacia abajo a 5, 10 o 50. */
export function maximoSensato(x, fee, cfg) {
  if (!numeros(x, fee)) return null;
  return conNull(() => _maximoSensato(x, fee, normalizarCfg(cfg)));
}

/** [sigma, fuente]: σ por hora y su fuente (buffer, velas, medida, aprox, defecto o tope). */
export function volatilidad(ent, cfg) {
  try {
    return _volatilidad(sanear(ent), normalizarCfg(cfg));
  } catch {
    return [null, null];
  }
}

/** P(ganar) al cumplirse «horas», con deriva neutra. */
export function probGanar(fEq, s, horas) {
  return numeros(fEq, s, horas) ? conNull(() => _probGanar(fEq, s, horas)) : null;
}

/** Factor de precio del peor caso razonable (percentil 5). */
export function factorP5(s, horas) {
  return numeros(s, horas) ? conNull(() => _factorP5(s, horas)) : null;
}

/** Factor de precio del mejor caso razonable (percentil 95). */
export function factorP95(s, horas) {
  return numeros(s, horas) ? conNull(() => _factorP95(s, horas)) : null;
}

/** [p, fuente]: presión compradora de la última hora (org, tot u ops), o [null, null]. */
export function presion(ent, cfg) {
  try {
    return _presion(sanear(ent), normalizarCfg(cfg));
  } catch {
    return [null, null];
  }
}

/** {nivel, pts, pts_faltan, bloqueo, items}: riesgo de estafa (no depende del monto). */
export function riesgo(ent, x, cfg) {
  try {
    return _riesgo(sanear(ent), finito(x), normalizarCfg(cfg));
  } catch {
    return { nivel: null, pts: null, pts_faltan: null, bloqueo: null, items: [] };
  }
}

/** ¿Se opera en la app de Pump.fun? (curva, o PumpSwap de una moneda nacida en Pump.fun). */
export function esPump(ent) {
  try {
    return _esPump(sanear(ent));
  } catch {
    return false;
  }
}

/** Veredicto «si» · «espera» · «no» · «?» para entrar con m USD en la app (§4.4). */
export function decidir(ent, m, app, solUsd, ahora, cfg) {
  try {
    return _decidir(ent, m, app, solUsd, ahora, normalizarCfg(cfg));
  } catch {
    return _vacio("sin datos válidos");
  }
}

/** {m5, h1, h6, h24}: ganancia o pérdida en USD si hubieras entrado entonces (§4.6); null si no se puede saber. */
export function siHubieras(ent, m, app, solUsd, cfg) {
  try {
    return _siHubieras(ent, m, app, solUsd, normalizarCfg(cfg));
  } catch {
    return { m5: null, h1: null, h6: null, h24: null };
  }
}

/**
 * Histéresis (§4.7): {mostrado, pendiente, t_pend}. Bajar es inmediato con cualquier lectura; subir solo con
 * lecturas de datos nuevos (porDatos = true), cuando otra lectura de datos repite el veredicto con
 * t − t_pend ≥ subir_s. El reloj de 1 s (porDatos = false) nunca sube ni confirma. Una lectura igual a lo mostrado
 * borra lo pendiente.
 */
export function estabilizar(prev, nuevo, t, porDatos, cfg) {
  try {
    const c = normalizarCfg(cfg);
    if (!enRango(nuevo)) nuevo = "?";
    t = finito(t);
    const datos = porDatos === true && t !== null; // sin hora no se puede medir la espera: solo baja
    if (!esDict(prev) || !enRango(propia(prev, "mostrado"))) return { mostrado: nuevo, pendiente: null, t_pend: null };
    const actual = propia(prev, "mostrado");
    if (nuevo === actual) return { mostrado: actual, pendiente: null, t_pend: null };
    if (RANGO[nuevo] < RANGO[actual]) return { mostrado: nuevo, pendiente: null, t_pend: null };
    let pend = propia(prev, "pendiente");
    let tPend = finito(propia(prev, "t_pend"));
    if (!enRango(pend) || tPend === null) {
      pend = null;
      tPend = null;
    }
    if (!datos) return { mostrado: actual, pendiente: pend, t_pend: tPend };
    if (pend === nuevo) {
      if (t - tPend >= c.subir_s) return { mostrado: nuevo, pendiente: null, t_pend: null };
      return { mostrado: actual, pendiente: pend, t_pend: tPend };
    }
    return { mostrado: actual, pendiente: nuevo, t_pend: t };
  } catch {
    return { mostrado: "?", pendiente: null, t_pend: null };
  }
}

/**
 * Clave para ordenar la lista (§4.7): SÍ por costo (E) y riesgo; ESPERA por condiciones que faltan y costo;
 * «?» y NO por costo. Nunca por P(ganar). Si falta E vale 99.
 */
export function claveOrden(sal) {
  try {
    if (!esDict(sal)) return [GRUPO["?"], 99.0, 0];
    const v = enRango(propia(sal, "veredicto")) ? propia(sal, "veredicto") : "?";
    const eSal = finito(propia(sal, "E"));
    const e = eSal !== null ? eSal : 99.0;
    if (v === "si") {
      const rg = propia(sal, "riesgo");
      const pts = esDict(rg) ? finito(propia(rg, "pts")) : null;
      return [GRUPO[v], e, pts !== null ? pts : 99];
    }
    if (v === "espera") {
      const faltan = finito(propia(sal, "faltan"));
      return [GRUPO[v], faltan !== null ? faltan : 99, e];
    }
    return [GRUPO[v], e, 0];
  } catch {
    return [GRUPO["?"], 99.0, 0];
  }
}
