// Radar Pro · app.js (diseno/spec-diseno-v3.md §6 y diseno/spec-radar-pro.md §6–§7).
// La interfaz v3 (la v1 de base, con el veredicto, el precio en vivo y la ficha de la v2) con lo de Radar Pro: los
// 10 lapsos, la X de cada moneda, la vista Cripto, ★ en el dispositivo, compartir, Ajustes y la PWA siempre al día.
// Datos: todo pasa por fuente.js (la API de vivo.js de la v2) y por cripto.js (las grandes, de Binance); app.js no
// llama a fetch. Veredicto con modelo.js (copia exacta de la v2), que nunca cambia con el lapso (D4).
// Solo lectura: no compra ni vende. Pump.fun, FOMO y X solo se enlazan; nunca se les pide nada.
// Las listas se pintan una vez y después se parchean por celdas: así el precio destella sin que nada salte de sitio.
// Parámetros: ?demo=1 (demo de fuente.js, con &congelar=N) · ?medir=1 (frescura en el desplegable del pulso).
import * as M from './modelo.js';
import { conectarCripto } from './cripto.js';
import {
  ahoraServidor, buscar as buscarNube, cargarEstado, conectar, configurar, despertar, enlaceSeguidas, estadoTransporte,
  exportarSeguidas, importarSeguidas, leerCodigoSeguidas, leerVersion, medidas, modoDemo, pedirFicha, pedirVelas,
  seguidas as seguidasNube, seguir as seguirNube,
} from './fuente.js';
import {
  AVISO_ACTUALIZADO_MS, Actualizador, BUSCAR_SW_MS, CLAVE_VISITA, avisoInstalar, cuentaVisita, esSafariIos, textoBuscar,
  versionDeMeta,
} from './actualizar.js';

/* ================================================================== constantes */
const NB = ' ';
const MENOS = '−';
const RAYA = '—';
const Q = new URLSearchParams(location.search);
const DEMO = modoDemo();
const MEDIR = Q.get('medir') === '1';
const PLAT = { pumpfun: 'Pump.fun', fomo: 'FOMO' };
// Los 10 lapsos (§6.2). Los cuatro con `campo` son los del modelo (ent y siHubieras); los demás salen de `w`.
const LAPSOS = [
  { id: 'm1', corto: '1 min', chip: '1m', h: 1 / 60 },
  { id: 'm5', corto: '5 min', chip: '5m', h: 1 / 12, campo: 'c_m5', cand: 'cambio_m5' },
  { id: 'm15', corto: '15 min', chip: '15m', h: 0.25 },
  { id: 'm30', corto: '30 min', chip: '30m', h: 0.5 },
  { id: 'h1', corto: '1 h', chip: '1h', h: 1, campo: 'c_h1', cand: 'cambio_h1' },
  { id: 'h4', corto: '4 h', chip: '4h', h: 4 },
  { id: 'h6', corto: '6 h', chip: '6h', h: 6, campo: 'c_h6', cand: 'cambio_h6' },
  { id: 'h12', corto: '12 h', chip: '12h', h: 12 },
  { id: 'h24', corto: '24 h', chip: '24h', h: 24, campo: 'c_h24', cand: 'cambio_24h' },
  { id: 'd7', corto: '7 d', chip: '7d', h: 168 },
].map((l) => ({ ...l, corto: l.corto.replace(' ', NB) }));
const LAPSO = Object.fromEntries(LAPSOS.map((l) => [l.id, l]));
const BASE4 = LAPSOS.filter((l) => l.campo);
const LARGOS = new Set(['h4', 'h6', 'h12', 'h24', 'd7']);
// El veredicto en palabras (§4.7): chip pequeño y forma grande.
const VER = { si: ['si', 'Sí', 'Sí, para entrar'], espera: ['espera', 'Espera', 'Espera'], no: ['no', 'No', 'No'], '?': ['nd', 'Sin datos', 'Sin datos'] };
const VER_FRASE = {
  si: 'Con tu monto y tu app, los datos de ahora cumplen todo lo que pide el modelo para entrar.',
  espera: 'Tiene cosas a favor, pero todavía le falta algo para entrar con tu monto.',
  no: 'Con tu monto y tu app no conviene entrar ahora.',
  '?': 'Faltan datos recientes para decidir; el veredicto vuelve solo en cuanto llegan.',
};
const AVISO_LEGAL = 'Análisis automático, no es asesoría financiera';
const FASE = {
  curva: 'Curva de Pump.fun', curva_otra: 'Curva de otra plataforma', pumpswap: 'PumpSwap', raydium: 'Raydium',
  raydium_cpmm: 'Raydium CPMM', meteora: 'Meteora', otro: 'Otro mercado',
};
const FUENTE_W = { buf: 'Radar', jup: 'Jupiter', jsum: 'Jupiter (suma)', dex: 'DexScreener', gt: 'GeckoTerminal (pool)', gtt: 'GeckoTerminal (operaciones)', velas: 'velas', pc: 'PC', bin: 'Binance' };
const FUENTE_RED = { dex: 'DexScreener', jup: 'Jupiter', gt: 'GeckoTerminal' };
const TIPO_X = { perfil: 'Perfil', tuit: 'Tuit', comunidad: 'Comunidad' };
const AVISO_RED = {
  tuit: 'El enlace es un tuit, no un perfil',
  generica: 'Una fuente da la cuenta de la plataforma, no la del proyecto',
  distintas: 'Las fuentes no coinciden: revisa cuál es la buena',
  repetido: 'Esta cuenta aparece en otra moneda',
  sin_x: 'Sin cuenta de X declarada',
};
const LIMITE = { alertas: 6 };
const FILAS_PC = 20;
const FILAS_MOVIL = 15;
const MOVERS = 12;
const MAX_SEGUIDAS = 30;
const MONTOS_HOJA = [10, 25, 50, 100, 250, 500, 1000];
const MONTOS_FICHA = [10, 50, 100, 500, 1000];
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const VISTAS = ['monedas', 'pump', 'cripto', 'mercado', 'alertas'];
const ORDEN_MS = 30000;
const TOQUE_MS = 2000;
const DESTELLO_MS = 2000;
const ESPERA_FICHA_MS = 1500;
const CADA_FICHA_MS = 30000;
const REINTENTO_FICHA_MS = 2000;
const VELAS15_MS = 300000;
const ACTIVIDAD_MS = 5 * 60000;
const AVISO_MS = 6000;
const AVISO_MONEDA_S = 30 * 60;
// Las grandes que se ven aunque /api/grandes no haya respondido todavía (con el mercado de /api/estado y sol_usd).
const GRANDES_BASE = [['BTC', 'Bitcoin'], ['ETH', 'Ethereum'], ['SOL', 'Solana']];
const RE_EMOJI = new RegExp('^[\\p{Extended_Pictographic}\\s' + String.fromCharCode(0xFE0F, 0x200D, 0x20E3) + ']+', 'u');
// Enlaces que llegan de la nube: solo se aceptan con la forma canónica de redes.js (§4.3).
const RE_X = /^https:\/\/x\.com\/(?:[A-Za-z0-9_]{1,15}(?:\/status\/\d{1,25})?|i\/(?:status|communities)\/\d{1,25})$/;
const RE_X_BUSCA = /^https:\/\/x\.com\/search\?q=[A-Za-z0-9%._~-]{1,120}&f=live$/;
const RE_TG = /^https:\/\/t\.me\/(?:\+|joinchat\/)?[A-Za-z0-9_-]{1,64}$/;
// Los cortes van en em (767 px = 47,9375 em con la letra normal): con el texto al 200 %, la página se reordena como
// si la pantalla midiera la mitad, igual que con el zoom, y nada se corta ni se solapa (§7.4). Los de estilos.css, igual.
const MQ_MOVIL = matchMedia('(max-width: 47.9375em)');
const MQ_QUIETO = matchMedia('(prefers-reduced-motion: reduce)');
const EXT = '<svg class="ext" aria-hidden="true" focusable="false"><use href="#i-ext"/></svg><span class="sr"> (se abre en otra pestaña)</span>';
const AFUERA = 'target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"';

/* ================================================================== utilidades */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const lista = (v) => (Array.isArray(v) ? v.filter(esObj) : []);
const https = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const sinTilde = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().trim();
const normTicker = (s) => sinTilde(s).replace(/^\$/, '');
const esMovil = () => MQ_MOVIL.matches;
const sinRed = (c = S.conexion) => c === 'copia' || c === 'sin_conexion';
function leerLocal(k, porDefecto = null) {
  try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? porDefecto; } catch { return porDefecto; }
}
function escribirLocal(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento: la página funciona igual */ }
}
const sesion = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* nada */ } },
  del: (k) => { try { sessionStorage.removeItem(k); } catch { /* nada */ } },
};

/* ---------- Formato (§2.6): coma decimal, «−», espacio duro, nunca subíndices ---------- */
function pct(v) {
  if (!num(v)) return RAYA;
  return M.fmtNum(v, Math.abs(v) >= 100 ? 0 : 1, true) + NB + '%';
}
function dinero(v, signo = false) {
  if (!num(v)) return RAYA;
  const a = Math.abs(v);
  const s = M.fmtNum(a, a >= 1000 ? 0 : 2, false);
  const cero = Math.round(a * 100) === 0;
  return (v < 0 && !cero ? MENOS : signo && !cero ? '+' : '') + '$' + s;
}
const montoTxt = (m = prefs.monto) => (Number.isInteger(m) ? '$' + M.fmtNum(m, 0) : dinero(m));
// Un precio que pide más de 10 decimales no es fiable (llega roto de la fuente): se escribe «—», nunca una fila de ceros.
const decimalesPrecio = (p) => Math.max(4, -Math.floor(Math.log10(p)) + 3);
const precioFiable = (p) => !num(p) || p >= 1 || p <= 0 || decimalesPrecio(p) <= 10;
function precio(p) {
  if (!num(p)) return RAYA;
  if (p >= 1000) return M.fmtNum(p, 0);
  if (p >= 1) return M.fmtNum(p, 2);
  if (p <= 0) return '0';
  return precioFiable(p) ? M.fmtNum(p, decimalesPrecio(p)) : RAYA;
}
// «+12 485 %» no cabe en una celda de la tabla: desde +1000 % va como multiplicador («×126»), con el % en el title.
const pctCelda = (v) => (num(v) && v >= 1000 ? M.fmtX(1 + v / 100) : pct(v));
// Cifras compactas (cap., liquidez, volumen): «$600 K», «$3,85 M», «$1,25 B» (§2.6). También es el fmtUsdCorto de Pro.
function compacto(x) {
  if (!num(x)) return RAYA;
  const a = Math.abs(x);
  const s = x < 0 ? MENOS : '';
  if (a >= 1e9) return `${s}$${M.fmtNum(a / 1e9, 2)}${NB}B`;
  if (a >= 1e6) return `${s}$${M.fmtNum(a / 1e6, a >= 1e8 ? 0 : 2)}${NB}M`;
  if (a >= 1e3) return `${s}$${M.fmtNum(a / 1e3, 0)}${NB}K`;
  return `${s}$${M.fmtNum(a, 0)}`;
}
const cls = (x) => (!num(x) || Math.round(x * 100) === 0 ? '' : x > 0 ? 'up' : 'dn');
function edad(h) {
  if (!num(h)) return '';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + NB + 'min';
  return h < 48 ? Math.round(h) + NB + 'h' : Math.round(h / 24) + NB + 'd';
}
function segundos(s) {
  if (!num(s)) return RAYA;
  s = Math.max(0, s);
  if (s < 60) return Math.max(1, Math.round(s)) + NB + 's';
  if (s < 3600) return Math.floor(s / 60) + NB + 'min';
  return s < 172800 ? Math.floor(s / 3600) + NB + 'h' : Math.floor(s / 86400) + NB + 'd';
}
// «3 h 40 min» (para «≈ desde hace 3 h 40 min»).
function duracion(s) {
  if (!num(s) || s < 0) return '';
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + NB + 'min';
  const h = Math.floor(s / 3600);
  const mi = Math.round((s - h * 3600) / 60);
  return h < 48 ? `${h}${NB}h${mi ? ` ${mi}${NB}min` : ''}` : `${Math.round(h / 24)}${NB}d`;
}
const hace = (t) => (num(t) ? 'hace ' + segundos(ahoraServidor() - t) : '');
// Horas de Costa Rica (UTC−6, sin horario de verano).
function partesCR(t) {
  const z = new Date((t - 21600) * 1000);
  return { a: z.getUTCFullYear(), me: z.getUTCMonth() + 1, d: z.getUTCDate(), h: z.getUTCHours(), mi: z.getUTCMinutes() };
}
const dos = (n) => String(n).padStart(2, '0');
const horaCR = (t) => { const p = partesCR(t); return `${dos(p.h)}:${dos(p.mi)}`; };
const fechaCR = (t) => { const p = partesCR(t); return `${dos(p.d)}-${dos(p.me)} ${dos(p.h)}:${dos(p.mi)}`; };
function diasHasta(fecha) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(fecha || ''));
  if (!m) return null;
  const objetivo = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
  return Math.max(0, Math.round(objetivo - Math.floor((ahoraServidor() - 21600) / 86400)));
}
function fechaCorta(iso) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(iso || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return `${dias[d.getUTCDay()]} ${d.getUTCDate()} ${meses[d.getUTCMonth()]}`;
}
// Los textos de los avisos traen a veces «+765.9%»: se pasan al formato del resto de la web («+765,9 %»).
const numerosEs = (s) => String(s ?? '').replace(/(^|[\s(])([+-]?)(\d+)(?:\.(\d+))?%/g, (_, pre, sg, a, b) => `${pre}${sg === '-' ? MENOS : sg}${a}${b ? ',' + b : ''}${NB}%`);
// Los veredictos nunca van en mayúsculas completas (F3): «SÍ: GATO» → «Sí: GATO».
const sinMayusculas = (s) => String(s ?? '').replace(/^SÍ(?=[:\s])/u, 'Sí').replace(/^ESPERA(?=[:\s])/u, 'Espera');
const sinEmoji = (s) => String(s ?? '').replace(RE_EMOJI, '').trim();
const tiempo = (t) => (num(t) ? `<time class="num" datetime="${new Date(t * 1000).toISOString()}" data-hace="${t}" title="${esc(fechaCR(t))}">${hace(t)}</time>` : '');
const vacio = (titulo, texto = '', extra = '') => `<div class="vacio">${titulo ? `<b>${esc(titulo)}</b>` : ''}${esc(texto)}${extra}</div>`;

/* ================================================================== preferencias (localStorage['radar2']) */
const prefs = leerPrefs();
function leerPrefs() {
  const p = { monto: 100, app: 'pumpfun', lapso: 'h1', lapsoAbrir: '', filtro: 'todas', orden: 'veredicto', dir: 1, ordenM: 'veredicto', pausaLarga: false, visitas: 0, instalarVisto: false };
  let o = leerLocal('radar2');
  if (!esObj(o)) {
    // La primera vez se migran el monto, la plataforma y el filtro de la web pública anterior (localStorage['radar']).
    const v1 = leerLocal('radar');
    if (esObj(v1)) o = { monto: v1.monto, app: v1.plataforma, filtro: { favor: 'todas' }[v1.filtro] || v1.filtro };
  }
  if (esObj(o)) {
    if (num(Number(o.monto)) && Number(o.monto) >= 1 && Number(o.monto) <= 100000) p.monto = Number(o.monto);
    if (PLAT[o.app]) p.app = o.app;
    if (LAPSO[o.lapso]) p.lapso = o.lapso;
    if (LAPSO[o.lapsoAbrir]) p.lapsoAbrir = o.lapsoAbrir;
    if (typeof o.filtro === 'string') p.filtro = o.filtro;
    if (typeof o.orden === 'string') p.orden = o.orden;
    if (o.dir === 1 || o.dir === -1) p.dir = o.dir;
    if (['veredicto', 'mov', 'nuevas'].includes(o.ordenM)) p.ordenM = o.ordenM;
    p.pausaLarga = o.pausaLarga === true;
    if (Number.isInteger(o.visitas) && o.visitas >= 0) p.visitas = o.visitas;
    p.instalarVisto = o.instalarVisto === true;
  }
  if (p.lapsoAbrir) p.lapso = p.lapsoAbrir;   // «Lapso al abrir» (Ajustes) manda sobre el último elegido
  // Una visita por sesión: las recargas (la de una actualización, la del interruptor o a mano) no cuentan otra vez.
  p.visitas = cuentaVisita({ visitas: p.visitas, marca: sesion.get(CLAVE_VISITA) });
  sesion.set(CLAVE_VISITA, '1');
  return p;
}
function guardar() { escribirLocal('radar2', prefs); }
guardar();

/* ================================================================== estado */
const S = {
  hay: false, cargando: false, rondaPend: false, error: false, tError: null,
  cfg: null, sol: null, solC24: null, publicado: null,
  monedas: [], meta: [], porClave: new Map(), extra: new Map(),
  seguidas: new Set(), mercado: [], fechas: {}, alertas: [], radarGta: [], cg: [], fuentesV1: [], fuentes: {},
  conexion: 'conectando', tUltPrecio: null, primerOrden: false,
  ordenMovers: null, ordenTabla: null, tOrden: 0, tToque: -1e9,
  abiertas: new Set(), tablaCompleta: false,
  ficha: null, tInteraccion: Date.now(), tocada: false, vivo: null,
  logosOk: new Set(), logosMal: new Set(), avisosMem: {}, porPopstate: false,
  // Las grandes (vista Cripto): metadatos de /api/grandes, precios y lapsos de Binance (cripto.js).
  cr: { meta: [], precios: new Map(), w: new Map(), con: null, visible: false, ordenH: '' },
  visiblesEnv: '', avisosVersion: '',
};
const todas = () => [...S.monedas, ...S.meta, ...S.extra.values()];

/* ================================================================== monedas y ent */
const clave = (c) => c.contrato;
const edadH = (c) => (num(c._ent?.edad_h) ? c._ent.edad_h : num(c.edad_horas) ? c.edad_horas : null);
const wDe = (c, l) => (esObj(c.w) && esObj(c.w[l]) ? c.w[l] : null);
// Cambio de un lapso. Los cuatro del modelo salen del ent (así cuadran con el dinero de siHubieras); los demás, de `w`.
function cambio(c, l) {
  const L = LAPSO[l];
  if (L && L.campo) {
    const v = c._ent ? c._ent[L.campo] : null;
    if (num(v)) return v;
    if (num(c[L.cand])) return c[L.cand];
  }
  const b = wDe(c, l);
  return b && num(b.p) ? b.p : null;
}
// ¿El cambio que se ve es aproximado («≈»)? Solo cuando sale de `w` (un solo pool, o la suma de fotos de Jupiter).
function aprox(c, l) {
  const L = LAPSO[l];
  if (L && L.campo && c._ent && num(c._ent[L.campo])) return '';
  const b = wDe(c, l);
  if (!b || !num(b.p)) return '';
  const enP = Array.isArray(b.aprox) && b.aprox.includes('p');
  if (enP && num(b.desde)) return `≈ desde hace ${duracion(ahoraServidor() - b.desde)}`;
  if (b.f === 'jsum' || enP) return 'aproximado: suma de ventanas de Jupiter';
  if (b.a === 'pool') return 'aproximado: un solo pool';
  return '';
}
function prepararEnt(c, ent) {
  const e = esObj(ent) ? structuredClone(ent) : {};
  e.contrato = c.contrato;
  if (!esObj(e.hist)) e.hist = { m5: null, h1: null, h6: null, h24: null };
  if (!num(e.precio) && num(c.precio)) e.precio = c.precio;
  c._ent = e;
  sanearPrecio(c);
}
// Precio desviado: si el de la fuente en vivo se aparta más de 100× del de la lista (DexScreener), llega roto
// (p. ej. 2,1e-15 frente a 7,5e-6). Se descarta: queda el de la lista sin hora, la moneda pasa a «Sin datos» por la
// edad, y los cambios y la historia calculados con el precio roto se cambian por los de la lista.
const DESVIO_MAX = 100;
const fiableVs = (p, ref) => !num(ref) || ref <= 0 || !num(p) || p <= 0 || (p / ref <= DESVIO_MAX && ref / p <= DESVIO_MAX);
function sanearPrecio(c) {
  const e = c._ent;
  const ref = c.precio;
  if (!e || !num(ref) || ref <= 0) return;
  if (num(e.precio) && !fiableVs(e.precio, ref)) {
    e.precio = ref;
    e.t_precio = null;
    e._nofiable = true;
  }
  if (!e._nofiable) return;
  for (const k of ['m5', 'h1', 'h6', 'h24']) if (num(e.hist[k]) && !fiableVs(e.hist[k], ref)) e.hist[k] = null;
  for (const l of BASE4) e[l.campo] = num(c[l.cand]) ? c[l.cand] : null;
}
// Mezcla un ent nuevo en el que ya hay: en cada grupo de campos gana la hora más nueva (igual que la v2).
const FUERA_ACT = new Set(['contrato', 'precio', 't_precio', 'cot', 'venta', 't_shield', 'shield_graves']);
function mezclarEnt(d, s, ref = null) {
  if (!esObj(s)) return false;
  let cambio_ = false;
  if (num(s.t_precio) && (!num(d.t_precio) || s.t_precio > d.t_precio) && num(s.precio)) {
    if (fiableVs(s.precio, ref)) {
      d.precio = s.precio;
      d.t_precio = s.t_precio;
      d._nofiable = false;
    } else d._nofiable = true;
    cambio_ = true;
  }
  if (Object.prototype.hasOwnProperty.call(s, 't_act') && (!num(d.t_act) || (num(s.t_act) && s.t_act >= d.t_act))) {
    for (const k of Object.keys(s)) {
      if (FUERA_ACT.has(k)) continue;
      const v = s[k];
      d[k] = esObj(v) ? { ...v } : Array.isArray(v) ? [...v] : v;
    }
    if (!esObj(d.hist)) d.hist = { m5: null, h1: null, h6: null, h24: null };
    cambio_ = true;
  }
  if (esObj(s.venta) && (!esObj(d.venta) || !num(d.venta.t) || (num(s.venta.t) && s.venta.t >= d.venta.t))) {
    d.venta = { ...s.venta };
    cambio_ = true;
  }
  if (Object.prototype.hasOwnProperty.call(s, 't_shield') && (!num(d.t_shield) || (num(s.t_shield) && s.t_shield >= d.t_shield))) {
    d.t_shield = s.t_shield;
    d.shield_graves = Array.isArray(s.shield_graves) ? s.shield_graves.filter((x) => typeof x === 'string') : [];
    cambio_ = true;
  }
  return cambio_;
}
// Lectura del modelo: decidir → estabilizar (histéresis de la v2) → siHubieras. Devuelve lo que se mostraba antes.
function calcular(c, t, porDatos) {
  const sol = S.sol ? S.sol[0] : null;
  let s = M.decidir(c._ent, prefs.monto, prefs.app, sol, t, S.cfg);
  // Sin fase todavía (moneda recién llegada), modelo.js la da por «no se opera en Pump.fun» (regla 2). No es que no
  // se opere: aún no se sabe dónde. Se enseña «Sin datos · Aún sin datos del mercado» y, cuando llega la fase, el
  // veredicto se lee de cero (no es ruido de datos que haya que confirmar). Como en la v3 del PC.
  const sinFase = c._ent.fase == null;
  if (s.regla === 2 && sinFase) s = { ...s, veredicto: '?', linea: 'sin datos del mercado' };
  if (c._sinFase === true && !sinFase && s.veredicto !== 'si') c._est = null;   // un Sí se sigue confirmando
  c._sinFase = sinFase;
  const antes = c._est ? c._est.mostrado : null;
  c._est = M.estabilizar(c._est, s.veredicto, t, porDatos, S.cfg);
  c._sal = s;
  if (c._est.mostrado === s.veredicto || !c._salVista) c._salVista = s;
  c._ver = c._est.mostrado;
  // Moneda que no se opera en Pump.fun (con Pump.fun elegida): sus cifras de dinero no pueden ser «en Pump.fun», sea
  // cual sea la regla que la para (la 2, o antes un bloqueo). Se calculan con FOMO, que es donde sí se opera, y la
  // tarjeta y la ficha lo dicen («$100 en FOMO hace 1 h»). Sin fase aún no se sabe: se queda con Pump.fun.
  const otra = prefs.app === 'pumpfun' && !sinFase && !M.esPump(c._ent) ? 'fomo' : null;
  c._salOtra = otra ? M.decidir(c._ent, prefs.monto, otra, sol, t, S.cfg) : null;
  const app = otra || prefs.app;
  if (porDatos || !c._si || c._appCifras !== app) {
    c._appCifras = app;
    c._si = M.siHubieras(c._ent, prefs.monto, app, sol, S.cfg);
    c._pump = M.esPump(c._ent);
  }
  return antes;
}
// ¿Las cifras de esta moneda van con otra app que la elegida? (FOMO en lugar de Pump.fun, si ahí no se opera)
const enFomo = (c) => !!c._salOtra && c._appCifras === 'fomo' && prefs.app !== 'fomo';
const appCifras = (c) => (enFomo(c) ? 'fomo' : prefs.app);
// Las cifras (E, Mmax, costes, probabilidades): las de FOMO en la regla 2; si no, las del veredicto que se ve.
const cifras = (c) => (enFomo(c) ? c._salOtra : salMostrada(c));
function leer(c, t, porDatos) {
  const antes = calcular(c, t, porDatos);
  if (porDatos && antes !== null && antes !== 'si' && c._ver === 'si' && !c._fuera && !c._extra) nuevoSi(c);
}
const salMostrada = (c) => (c._sal && c._ver === c._sal.veredicto ? c._sal : c._salVista || c._sal || {});
function configDe(d) {
  if (!esObj(d)) return null;
  try {
    const canon = (o) => (Array.isArray(o) ? o.map(canon) : esObj(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, canon(o[k])])) : o);
    const sin = { ...d };
    delete sin.monto_aviso;
    delete sin.app_aviso;
    if (JSON.stringify(canon(sin)) === JSON.stringify(canon(M.CONFIG_POR_DEFECTO))) return M.CONFIG_POR_DEFECTO;
  } catch { /* se usa tal cual */ }
  return d;
}
// La config tal como la ve el modelo, para enseñar sus cifras (umbrales y frescura). /api/estado manda el bloque
// `decision` de config.json, que puede venir incompleto (hoy solo trae monto_aviso y app_aviso): modelo.js lo completa
// por dentro con CONFIG_POR_DEFECTO, y aquí se hace lo mismo, campo a campo y con el mismo tipo.
function mezclaVista(def, o) {
  if (!esObj(o)) return def;
  const out = {};
  for (const [k, v] of Object.entries(def)) {
    const x = o[k];
    if (Array.isArray(v)) out[k] = Array.isArray(x) ? x : v;
    else if (esObj(v)) out[k] = mezclaVista(v, x);
    else if (typeof v === 'number') out[k] = num(x) ? x : v;
    else out[k] = typeof x === typeof v ? x : v;
  }
  return out;
}
const cfgVista = () => S.cfgVista || M.CONFIG_POR_DEFECTO;
const finContrato = (c) => `…${c.endsWith('pump') && c.length > 8 ? c.slice(-8, -4) : c.slice(-4)}`;
// Una moneda sin símbolo (la nube manda «?» o nada) se llama por su contrato corto, «AbCd…pump»: nunca un «?» suelto.
// El nombre que falta se deja vacío, y el subtítulo dice solo la edad («23 d», nunca «· 23 d»).
const sinTexto = (s) => typeof s !== 'string' || !s.trim() || /^[\s?¿…]+$/.test(s);
const contratoCorto = (k) => (typeof k === 'string' && k.length > 9 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '');
const nombreDe = (simbolo, contrato) => (sinTexto(simbolo) ? contratoCorto(contrato) || 'Sin nombre' : simbolo);
function nombrar(c) {
  c._sinSimbolo = sinTexto(c.simbolo);
  if (c._sinSimbolo) c.simbolo = nombreDe(c.simbolo, c.contrato);
  if (sinTexto(c.nombre)) c.nombre = '';
  return c;
}
// «Leeroy Jenkins · 8 h» (tarjeta, tabla y buscador): las partes que falten no dejan un «·» de sobra.
const juntar = (...partes) => partes.filter(Boolean).join(' · ');
const subtitulo = (c) => juntar(c.nombre, edadH(c) != null ? edad(edadH(c)) : '');
function marcarRepetidos() {
  const n = new Map();
  const xs = todas();
  for (const c of xs) { const k = normTicker(c.simbolo); if (k) n.set(k, (n.get(k) || 0) + 1); }
  for (const c of xs) c._dup = (n.get(normTicker(c.simbolo)) || 0) > 1 && c.contrato ? finContrato(c.contrato) : '';
}
// ¿La moneda es más joven que el lapso? Entonces no hay «hace {lapso}»: se dice «no existía hace 4 h». `ini` de `w`
// (el cambio cuenta desde que nació) se trata igual en la lista; la ficha lo enseña como «desde que nació».
const masJoven = (c, l) => (edadH(c) != null && edadH(c) < LAPSO[l].h) || wDe(c, l)?.ini === true;
const cambioL = (c, l) => (masJoven(c, l) ? null : cambio(c, l));
// Por qué no hay cifra (§6.8): «calentando: faltan 9 min», «abre la ficha», «no existía hace 4 h», «sin datos» o
// «límite de GeckoTerminal · 40 s». Lo que falta va en horas y minutos («faltan 5 h 58 min»); si es un día o más
// (7 d sin velas), no se promete esperar con la app abierta: «sin datos de hace 7 d».
const CALENTANDO_MAX_MIN = 24 * 60;
function motivo(c, l) {
  if (masJoven(c, l)) return `no existía hace ${LAPSO[l].corto}`;
  const b = wDe(c, l);
  switch (b && !num(b.p) ? b.motivo : null) {
    case 'calentando': {
      if (!num(b.faltan) || b.faltan <= 0) return 'calentando';
      const min = Math.ceil(b.faltan);
      return min >= CALENTANDO_MAX_MIN ? `sin datos de hace ${LAPSO[l].corto}` : `calentando: faltan ${duracion(min * 60)}`;
    }
    case 'ficha': return 'abre la ficha';
    case 'no_existia': return `no existía hace ${LAPSO[l].corto}`;
    case 'limite': {
      const F = esObj(S.fuentes) ? S.fuentes : {};
      const corre = num(F.ahora) ? Math.max(0, ahoraServidor() - F.ahora) : 0;
      const pausa = esObj(F.gt) && num(F.gt.pausa_s) ? Math.ceil(F.gt.pausa_s - corre) : 0;
      return pausa > 0 ? `límite de GeckoTerminal · ${segundos(pausa)}` : 'límite de GeckoTerminal';
    }
    default: return 'sin datos';
  }
}
// Dinero de «$100 hace {lapso}». Los cuatro del modelo, de siHubieras; los demás, con siHubieras sobre una copia del
// ent con hist.h1 = precio / (1 + p/100), c_h1 = p y edad_h ≥ 1, leyendo la clave h1 (§6.4 de Pro). modelo.js no cambia.
// Si siHubieras no da cifra en uno de los cuatro porque al ent le falta el cambio (Jupiter no manda el de 5 min cuando
// vale 0, por ejemplo) pero el que se enseña sí se sabe (el de la lista), se calcula igual que los demás.
function dineroLapso(c, l) {
  if (LAPSO[l].campo) {
    const v = c._si ? c._si[l] ?? null : null;
    if (num(v) || !c._ent || num(c._ent[LAPSO[l].campo])) return v;
  }
  if (masJoven(c, l)) return null;
  const p = cambio(c, l);
  const e = c._ent;
  if (!num(p) || p <= -100 || !e || !num(e.precio) || e.precio <= 0) return null;
  const app = c._appCifras || prefs.app;
  const sol = S.sol ? S.sol[0] : null;
  const k = `${p}|${e.precio}|${prefs.monto}|${app}|${sol}|${e.t_act}`;
  c._siL = c._siL || {};
  if (c._siL[l] && c._siL[l].k === k) return c._siL[l].v;
  const copia = { ...e, hist: { ...(esObj(e.hist) ? e.hist : {}), h1: e.precio / (1 + p / 100) }, c_h1: p, edad_h: Math.max(num(e.edad_h) ? e.edad_h : 1, 1) };
  const r = M.siHubieras(copia, prefs.monto, app, sol, S.cfg);
  const v = r && num(r.h1) ? r.h1 : null;
  c._siL[l] = { k, v };
  return v;
}

/* ================================================================== veredicto en palabras (§4.7) */
const FALTAS = [
  [/^riesgo de estafa (.+)$/, (m) => ['menos riesgo de estafa', `hoy ${m[1]}`]],
  [/^cuesta (.+) recuperar$/, (m) => ['que cueste menos recuperar', m[1]]],
  [/^liquidez insuficiente$/, () => ['más liquidez']],
  [/^falta la cotización real$/, () => ['una cotización real']],
  [/^sin impulso \((.+)\)$/, (m) => ['que vuelva a subir', m[1]]],
  [/^frena: (.+)$/, (m) => ['que deje de frenar', m[1]]],
  [/^compras flojas \((.+)\)$/, (m) => ['más compras', `hoy ${m[1]}`]],
  [/^pocas billeteras \((.+)\)$/, (m) => ['más gente comprando', m[1]]],
  [/^pocos compradores netos \((.+)\)$/, (m) => ['más compradores que vendedores', m[1]]],
  [/^sin datos de compras/, () => ['datos de compras reales']],
  [/^sin dato de /, () => ['más datos']],
  [/^se mueve poco/, () => ['más movimiento para recuperar']],
  [/^pocas probabilidades \((.+)\)$/, (m) => ['más probabilidad de ganar', m[1]]],
  [/^demasiado volátil: 1 de 20 pierde (.+) en 1 h$/, (m) => ['que se calme', `el peor caso pierde ${m[1]} en 1${NB}h`]],
  [/^revisando avisos de Jupiter$/, () => ['revisar los avisos de seguridad']],
  [/^verificando la venta$/, () => ['comprobar que se puede vender']],
  [/^menos de 1 hora de vida$/, () => ['cumplir 1 hora de vida']],
  [/^actividad poco orgánica/, () => ['menos bots']],
  [/^cae (.+) en 5 min$/, (m) => ['que deje de caer', `${m[1]} en 5${NB}min`]],
  [/^sin operaciones en 5 min$/, () => ['que alguien opere', `0 en 5${NB}min`]],
  [/^dominan las ventas \((.+)\)$/, (m) => ['más compras que ventas', m[1]]],
  [/^ya subió (\S+)/, (m) => ['compras reales fuertes', `ya subió ${m[1]}`]],
];
// [qué le falta, detalle]; «qué le falta» sin cifras sirve para agrupar en «Lo que más las frena hoy».
function falta(s) {
  const l = String(s.linea || '');
  if (s.regla === 10) return ['un monto menor', num(s.Mmax) ? `máx. sensato ${M.fmtUsd(s.Mmax)}` : ''];
  for (const [re, f] of FALTAS) { const m = re.exec(l); if (m) return f(m); }
  return [l, ''];
}
const textoFalta = (s, sinCifra = false) => { const [a, b] = falta(s); return `Le falta: ${a}${b && !(sinCifra && cifraRepetida(s)) ? ` (${b})` : ''}`; };
// ¿La cifra de «Le falta» es la misma que «Para no perder» o «Máx. sensato»? (cuesta recuperar o un monto menor)
const cifraRepetida = (s) => s.regla === 10 || /^cuesta .+ recuperar$/.test(String(s.linea || ''));
// Las cosas que le faltan para el sí, en palabras, en el orden de las 9 condiciones del modelo (§4.7). modelo.js solo
// devuelve la primera (linea) y cuántas son (faltan); la ficha las nombra todas. Si la cuenta no coincide con la del
// modelo, la ficha no enumera (nunca una lista distinta de la del veredicto).
const FASES_MODELO = ['curva', 'pumpswap', 'raydium', 'raydium_cpmm', 'meteora'];
function faltasDe(c) {
  const s = salMostrada(c);
  const e = c._ent || {};
  const cfg = cfgVista();
  const u = cfg.umbrales;
  const fr = cfg.frescura_s;
  const t = ahoraServidor();
  const l = [];
  if (s.veredicto === 'espera' && s.regla >= 10 && s.regla <= 16) l.push(falta(s)[0]);
  if (!s.riesgo || s.riesgo.nivel !== 'Moderado') l.push('menos riesgo de estafa');
  if (!num(s.E) || s.E > u.e_si) l.push(num(s.E) ? 'que cueste menos recuperar' : 'más liquidez');
  else if (!FASES_MODELO.includes(e.fase) && s.E_fuente !== 'medido') l.push('una cotización real');
  if (!s.impulso) l.push(faltaImpulso(c, s, u));
  if (s.presion_fuente !== 'org') l.push('datos de compras reales');
  if (!num(s.p_ganar?.h1) || s.p_ganar.h1 < u.p1h_min) l.push('más probabilidad de ganar');
  if (s.sigma_fuente === 'tope' || !num(s.p5?.h1) || s.p5.h1 < -u.p5_max_1h * prefs.monto) l.push('que se calme');
  if (!num(e.edad_h)) l.push('saber su edad');
  if (!(num(e.t_shield) && t - e.t_shield <= fr.shield_max)) l.push('revisar los avisos de seguridad');
  const v = esObj(e.venta) ? e.venta : {};
  if (!(v.ok === true && num(v.t) && t - v.t <= fr.venta_max && (v.app === prefs.app || v.app === 'pumpfun'))) l.push(v.ok === true ? 'volver a comprobar la venta' : 'comprobar que se puede vender');
  return l;
}
// Qué falla del impulso, en el mismo orden que el modelo (subida en 1 h, freno en 5 min, compras, billeteras, netos).
function faltaImpulso(c, s, u) {
  const e = c._ent || {};
  const c1 = num(e.c_h1) ? e.c_h1 : null;
  const c5 = num(e.c_m5) ? e.c_m5 : null;
  if (c1 === null) return 'saber cuánto sube en 1 h';
  if (c1 <= 0) return 'que vuelva a subir';
  if (c5 === null) return 'saber cuánto sube en 5 min';
  if (c5 <= u.frena_m5) return 'que deje de frenar';
  if (!num(s.presion)) return 'datos de compras';
  if (s.presion < u.presion_si) return 'más compras';
  if (!num(e.traders1) || e.traders1 < u.traders_min) return 'más gente comprando';
  return 'más compradores que vendedores';
}
const enumerar = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`);
// ¿Llegaron datos frescos y el veredicto nuevo se está confirmando (histéresis)? Entonces no es «Sin datos»: el chip
// dice «Comprobando» (en gris, con el punto hueco), como en la v3 del PC. No cuenta como Sí ni dispara avisos.
const comprobando = (c) => !c._fuera && c._ver === '?' && !!c._sal && c._sal.veredicto !== '?' && !!c._est && !!c._est.pendiente;
// [clase, chip, grande] del veredicto que se ve (§4.7), con «Comprobando» mientras se confirma.
const verDe = (c) => (comprobando(c) ? ['nd', 'Comprobando', 'Comprobando'] : VER[c._ver] || VER['?']);
// Línea del veredicto en palabras del dueño. ctx: 'tarjeta' (en Sí, el primer motivo) o 'ficha'.
// sinCifra: la cifra del «Le falta» ya se ve al lado («Para no perder: sube +5,4 %»), así que no se repite.
function lineaVer(c, ctx = '', sinCifra = false) {
  if (c._fuera) return 'Ya no está en la lista';
  const v = c._ver;
  if (comprobando(c)) return 'Datos nuevos: el veredicto vuelve enseguida';
  const s = salMostrada(c);
  const l = String(s.linea || '');
  const r = s.regla;
  if (v === 'si') return ctx === 'tarjeta' && s.motivos && s.motivos[0] ? cap(s.motivos[0]) : cap(l);
  if (v === 'no') {
    if (r === 2) return 'No se opera en Pump.fun; en FOMO sí';
    if (r === 4) return 'Sin liquidez que medir';
    if (r === 6) return 'Riesgo de estafa muy alto';
    if (r === 7) return 'Poca liquidez para entrar y salir';
    const m = /^necesita (.+) para recuperar$/.exec(l);
    if (r === 8 && m) return `Recuperar cuesta ${m[1]}`;
    return cap(l);
  }
  if (v === '?') {
    if (r === 0) return 'Sin precio todavía';
    if (r === 2) return 'Aún sin datos del mercado';
    if (r === 9) return 'Faltan datos de seguridad';
    return 'Esperando un precio reciente';
  }
  return textoFalta(s, sinCifra);
}
function chip(c) {
  if (c._fuera) return '<span class="ver fuera">ya no está en la lista</span>';
  const [k, t] = verDe(c);
  const l = lineaVer(c, 'ficha');
  return `<span class="ver ${k}"><span class="sr">¿Le meto? </span>${t}<span class="sr">${l ? ': ' + esc(l.charAt(0).toLowerCase() + l.slice(1)) : ''}</span></span>`;
}
// Línea 2 de la tarjeta: cuánto tiene que subir para no perder (ámbar si pasa del 5 % o si el monto pasa del máximo).
function paraNoPerder(c) {
  const s = cifras(c);
  if (c._fuera || !num(s.E)) return ['', ''];
  const e = pct(s.E * 100);
  const donde = enFomo(c) ? ' en FOMO' : '';
  const pasa = num(s.Mmax) && prefs.monto > s.Mmax;
  if (pasa && c._ver !== 'no') return [`Máx. sensato ${M.fmtUsd(s.Mmax)} · para no perder: sube ${e}`, 'warn'];
  return [`Para no perder${donde}: sube ${e}`, s.E > 0.05 || (pasa && donde) ? 'warn' : ''];
}
// Rótulo del dinero: «$100 hace 1 h», o «$100 en FOMO hace 1 h» si las cifras van con FOMO (regla 2).
const rotuloDinero = (c, w) => `${montoTxt()}${enFomo(c) ? ' en FOMO' : ''} hace ${LAPSO[w].corto}`;

/* ================================================================== piezas pequeñas */
const tonoDe = (s) => { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return h % 360; };
const iniciales = (s) => (String(s || '?').replace(/^\$/, '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || '?');
// Logo (§2.7 y D17): solo se acepta el icono firmado por la nube (/api/logo?…); si no, el monograma con las iniciales.
// El monograma va siempre debajo y la imagen encima, solo si carga: así nunca queda un cuadro vacío.
function ponerLogo(c) {
  const u = typeof c.icono === 'string' && c.icono.startsWith('/api/logo?') ? c.icono : null;
  const usar = u && !S.logosMal.has(u);
  const ok = usar && S.logosOk.has(u);
  return `<span class="logo${usar ? ' con-img' : ''}${ok ? ' cargado' : ''}" data-h="${tonoDe(c.contrato || c.simbolo)}" aria-hidden="true">${esc(iniciales(c.simbolo))}${usar ? `<img src="${esc(u)}" alt=""${ok ? ' class="ok"' : ''} loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}</span>`;
}
const logo = (c) => ponerLogo(c);
// Grandes: siempre el monograma («BT», «ET», «SO»…), sin colores de marca (§1.5: el color siempre significa algo).
// El logo de /api/grandes no se usa: los de BTC, ETH, BNB… son el color de su marca.
const logoCripto = (g) => ponerLogo({ simbolo: g.id, contrato: g.id });
function precioVivo(c, prefijo = '', cel = 'p', extra = '') {
  const ent = c._ent || {};
  const ed = num(ent.t_precio) ? ahoraServidor() - ent.t_precio : null;
  let punto = '';
  let viejo = '';
  if (ed === null || ed > 60) { punto = '<i class="edad-p gris" aria-hidden="true"></i>'; viejo = ' viejo-p'; }
  else if (ed > 30) punto = '<i class="edad-p" aria-hidden="true"></i>';
  const roto = num(ent.precio) && !precioFiable(ent.precio);
  return `<span class="vivo num${viejo}${extra}" data-c="${cel}" data-fl data-v="${num(ent.precio) ? ent.precio : ''}" data-t="${num(ent.t_precio) ? ent.t_precio : ''}"${roto ? ' title="Precio no fiable"' : ''}>${punto}${roto ? '' : prefijo}${precio(ent.precio)}</span>`;
}
/* ---------- X de cada moneda (§4.6 de Pro y §6.3 de la v3) ---------- */
const redesDe = (c) => (esObj(c.redes) ? c.redes : null);
function xDe(c) {
  const x = redesDe(c)?.x;
  return esObj(x) && typeof x.url === 'string' && RE_X.test(x.url) ? x : null;
}
function buscarXDe(c) {
  const b = redesDe(c)?.buscar_x;
  if (typeof b === 'string' && RE_X_BUSCA.test(b)) return b;
  return `https://x.com/search?q=${encodeURIComponent(c.contrato || '$' + (c.simbolo || ''))}&f=live`;
}
const enlaceX = (c) => xDe(c)?.url || buscarXDe(c);
// Con cuenta declarada abre la cuenta; sin cuenta, la búsqueda por contrato, con el borde discontinuo (§6.3).
function botonX(c, tk = c.simbolo) {
  const x = xDe(c);
  const t = x ? `X de ${tk} (declarado, sin verificar)` : `Buscar ${tk} en X por contrato`;
  return `<a class="ico-x x${x ? '' : ' sin-cuenta'}" href="${esc(enlaceX(c))}" ${AFUERA} title="${esc(t)}" aria-label="${esc(t)} (se abre en otra pestaña)"><svg aria-hidden="true"><use href="#i-x"/></svg></a>`;
}
// X de una grande (§4.7 de Pro): la revisada («Cuenta revisada»), la que lista CoinGecko («según CoinGecko · sin
// verificar») o, sin cuenta (BTC), la búsqueda $ID.
function xGrande(g) {
  const x = esObj(g.x) && typeof g.x.url === 'string' && RE_X.test(g.x.url) ? g.x : null;
  const busca = typeof g.buscar_x === 'string' && RE_X_BUSCA.test(g.buscar_x) ? g.buscar_x : `https://x.com/search?q=${encodeURIComponent('$' + g.id)}&f=live`;
  return { x, busca, url: x ? x.url : busca, rotulo: x ? (x.verificada === true ? 'Cuenta revisada' : 'según CoinGecko · sin verificar') : '' };
}
function botonXGrande(g) {
  const { x, url, rotulo } = xGrande(g);
  const t = x ? `X de ${g.nombre || g.id} (${rotulo})` : `Buscar $${g.id} en X`;
  return `<a class="ico-x x${x ? '' : ' sin-cuenta'}" href="${esc(url)}" ${AFUERA} title="${esc(t)}" aria-label="${esc(t)} (se abre en otra pestaña)"><svg aria-hidden="true"><use href="#i-x"/></svg></a>`;
}
function botonEstrella(c) {
  if (!c.contrato) return '';
  const on = S.seguidas.has(c.contrato);
  return `<button type="button" class="estrella" data-seguir="${esc(c.contrato)}" aria-pressed="${on}" aria-label="${on ? 'Dejar de seguir' : 'Seguir'} ${esc(c.simbolo)}" title="${on ? 'Siguiendo' : 'Seguir'}"><svg aria-hidden="true"><use href="#i-estrella"/></svg></button>`;
}
const dupTxt = (c) => (c._dup ? `<span class="dup">${esc(c._dup)}</span>` : '');
const segundoLapso = () => (prefs.lapso === 'h24' ? 'h1' : 'h24');
const SIN_COT = 'Sin liquidez medible: no se sabe cuánto ganabas en dólares';
// Sin la liquidez del pool del modelo, la de la lista (de todos los pools o de las reservas): «Datos» la enseña como
// «Liquidez (total)».
const liqFuera = (c) => num(c.liquidez) && c.liquidez > 0;
const APROX = '<span class="aprox" role="img" aria-label="aproximado">≈</span>';
// El hueco del dinero cuando no hay cifra en dólares: {h: lo grande, e: lo pequeño (HTML), t: title, k: clase}.
// En el hueco grande nunca va un porcentaje: ahí solo caben dólares (o «—»).
// - En una moneda «Sin datos»: «—» y «sin dato» (no se sabe con qué precio se calcularía).
// - Sin liquidez medible: «—» y, en pequeño, «sin liquidez medible · +80,4 % en 1 h» (el cambio no se pierde).
// - Si no, «—» y su motivo (§6.8 de Pro): «no existía hace 4 h», «calentando: faltan 9 min», «abre la ficha»…
function sinDinero(c, l) {
  const v = cambioL(c, l);
  const mo = motivo(c, l);
  if (c._ver === '?' && !comprobando(c) && !masJoven(c, l)) return { h: RAYA, e: 'sin dato', t: 'Sin dato: falta un precio reciente', k: 't3' };
  if (num(v)) {
    const ap = aprox(c, l);
    const cam = `${pct(v)} en ${LAPSO[l].corto}`;
    // «Sin liquidez medible» solo si el modelo no tiene la liquidez (X); si la tiene, no hay cifra por otra razón. Sin
    // la del pool pero con la de la lista (la que sale en «Datos»), se dice qué falta: nunca dos cosas que se contradigan.
    const [e, t] = num(cifras(c).X) ? ['sin cifra en $', 'No se pudo calcular en dólares']
      : liqFuera(c) ? ['falta la liquidez del pool', 'Falta la liquidez del pool: no se sabe cuánto ganabas en dólares'] : ['sin liquidez medible', SIN_COT];
    return { h: RAYA, e: `${e} · <span class="par">${ap ? APROX + NB : ''}${cam}</span>`, t: `${t} (${ap ? '≈ ' : ''}${cam})`, k: 't3' };
  }
  return { h: RAYA, e: esc(mo), t: cap(mo), k: 't3' };
}
// Una cifra de dinero de la tarjeta: «+$19,87» y «ganabas · +24,1 %», o el hueco sin dinero de arriba.
// El dinero no destella (solo el precio, §2.8): así hay menos movimiento a la vez.
function celdaDinero(c, l, n) {
  const g = dineroLapso(c, l);
  const ap = aprox(c, l);
  if (!num(g)) {
    const sd = sinDinero(c, l);
    return `<strong class="${sd.k}" data-c="g${n}" data-v="" title="${esc(sd.t)}">${sd.h}</strong><em data-c="e${n}">${sd.e}</em>`;
  }
  return `<strong class="${cls(g)}" data-c="g${n}" data-v="${g}"${ap ? ` title="${esc(cap(ap))}"` : ''}>${dinero(g, true)}</strong><em data-c="e${n}">${g >= 0 ? 'ganabas' : 'perdías'} · ${ap ? APROX + NB : ''}${pct(cambio(c, l))}</em>`;
}
// Celda de cambio de la tabla y de la fila del teléfono: «+2,4 %», «≈ +2,4 %» o «—» con el motivo en el title.
function textoCambio(c, l) {
  const v = cambio(c, l);
  if (masJoven(c, l)) return { h: RAYA, k: 't3', t: cap(motivo(c, l)) + (num(v) && wDe(c, l)?.ini ? ` · desde que nació ${pct(v)}` : '') };
  if (!num(v)) return { h: RAYA, k: 't3', t: cap(motivo(c, l)) };
  const ap = aprox(c, l);
  const t = [ap ? cap(ap) : '', v >= 1000 ? pct(v) : ''].filter(Boolean).join(' · ');
  return { h: (ap ? APROX + NB : '') + pctCelda(v), k: cls(v), t };
}

/* ================================================================== listas que se parchean por celdas */
// Cada elemento lleva data-item y data-k; las partes que cambian llevan data-c (sin anidarse). Si cambia algo fuera
// de las celdas, el elemento se sustituye entero; si solo cambian celdas, se cambian ellas y las cifras destellan.
const ULTIMO = new WeakMap();
function aplicarEstilos(raiz) {
  for (const el of raiz.querySelectorAll('[data-h]')) el.style.setProperty('--h', el.dataset.h);
  for (const el of raiz.querySelectorAll('[data-w]')) el.style.width = el.dataset.w + '%';
}
function plantilla(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
function esqueleto(el) {
  const c = el.cloneNode(true);
  for (const x of c.querySelectorAll('[data-c]')) { x.textContent = ''; for (const a of ['class', 'data-v', 'data-t', 'title', 'aria-label', 'data-fl']) x.removeAttribute(a); }
  for (const a of ['class', 'aria-label', 'title']) c.removeAttribute(a);
  return c.outerHTML;
}
function pintarLista(cont, items, extra = '', forzar = false) {
  const hijos = [...cont.children].filter((el) => el.hasAttribute('data-item'));
  const mismas = !forzar && hijos.length === items.length && hijos.every((el, i) => el.dataset.k === items[i][0]);
  if (!mismas) {
    const foco = recordarFoco();
    cont.innerHTML = items.map((x) => x[1]).join('') + extra;
    const nuevos = [...cont.children].filter((el) => el.hasAttribute('data-item'));
    nuevos.forEach((el, i) => ULTIMO.set(el, { html: items[i][1], esq: null }));
    aplicarEstilos(cont);
    devolverFoco(foco);
    return;
  }
  items.forEach((x, i) => parchear(hijos[i], x[1]));
}
function pintarItems(cont, items, extra = '') {
  let forzar = false;
  if (ULTIMO.has(cont)) { ULTIMO.delete(cont); forzar = true; }
  pintarLista(cont, items, extra, forzar);
}
function parchear(viejo, html) {
  const u = ULTIMO.get(viejo);
  if (u && u.html === html) return;
  const nuevo = plantilla(html);
  const esqNuevo = esqueleto(nuevo);
  const esqViejo = u && u.esq ? u.esq : esqueleto(plantilla(u ? u.html : viejo.outerHTML));
  if (esqNuevo !== esqViejo) {
    aplicarEstilos(nuevo);
    const conFoco = viejo.contains(document.activeElement);
    const foco = conFoco ? recordarFoco() : null;
    viejo.replaceWith(nuevo);
    ULTIMO.set(nuevo, { html, esq: esqNuevo });
    if (foco) devolverFoco(foco);
    return;
  }
  for (const a of ['class', 'aria-label', 'title']) {
    const v = nuevo.getAttribute(a);
    if (v === null) viejo.removeAttribute(a); else if (viejo.getAttribute(a) !== v) viejo.setAttribute(a, v);
  }
  for (const cn of nuevo.querySelectorAll('[data-c]')) {
    const cv = viejo.querySelector(`[data-c="${cn.dataset.c}"]`);
    if (!cv) continue;
    const claseV = cv.className.replace(/\s*\bfl-(up|dn)\b/g, '');
    // El title y el aria-label también cuentan: un «—» que sigue siendo «—» cambia de porqué al cambiar de lapso.
    const igual = (a) => cv.getAttribute(a) === cn.getAttribute(a);
    if (cv.innerHTML === cn.innerHTML && claseV === cn.className && (cv.dataset.v || '') === (cn.dataset.v || '') && igual('title') && igual('aria-label')) continue;
    const vOld = Number(cv.dataset.v);
    const vNew = Number(cn.dataset.v);
    const textoCambia = cv.textContent !== cn.textContent;
    if (cv.innerHTML !== cn.innerHTML) cv.innerHTML = cn.innerHTML;
    cv.className = cn.className;
    for (const a of ['data-v', 'data-t', 'title', 'aria-label']) { const v = cn.getAttribute(a); if (v === null) cv.removeAttribute(a); else cv.setAttribute(a, v); }
    aplicarEstilos(cv);
    // Solo destella el precio (data-fl), y solo si la cifra que se ve cambia al menos un 0,5 %: «vivo sin ruido».
    if (textoCambia && cn.hasAttribute('data-fl') && cv.dataset.v !== '' && Number.isFinite(vOld) && Number.isFinite(vNew) && vOld > 0 && Math.abs(vNew / vOld - 1) >= 0.005) destellar(cv, vNew > vOld);
  }
  ULTIMO.set(viejo, { html, esq: esqNuevo });
}
// Destello (§4.8): solo cuando cambia la cifra que se ve, y como mucho una vez cada 2 s por celda.
function destellar(el, sube) {
  if (MQ_QUIETO.matches) return;
  const t = performance.now();
  if (el._tfl && t - el._tfl < DESTELLO_MS) return;
  el._tfl = t;
  el.classList.remove('fl-up', 'fl-dn');
  void el.offsetWidth;
  el.classList.add(sube ? 'fl-up' : 'fl-dn');
}
document.addEventListener('animationend', (ev) => {
  const el = ev.target;
  if (el.classList && (ev.animationName === 'fl-up' || ev.animationName === 'fl-dn')) el.classList.remove('fl-up', 'fl-dn');
});
function pintarHtml(el, html) {
  if (ULTIMO.get(el)?.html === html) return;
  const foco = el.contains(document.activeElement) ? recordarFoco() : null;
  el.innerHTML = html;
  ULTIMO.set(el, { html });
  aplicarEstilos(el);
  if (foco) devolverFoco(foco);
}
function recordarFoco() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  if (el.id) return { sel: '#' + CSS.escape(el.id) };
  const cont = el.parentElement && el.parentElement.closest('[id]');
  for (const a of ['data-filtro', 'data-lapso', 'data-tema', 'data-monto', 'data-orden', 'data-seguir', 'data-om', 'data-mas', 'data-porque', 'data-copiar', 'data-k']) {
    if (el.hasAttribute(a)) return { cont: cont && cont.id, sel: `${el.tagName.toLowerCase()}[${a}="${CSS.escape(el.getAttribute(a))}"]` };
  }
  return null;
}
function devolverFoco(f) {
  if (!f || (document.activeElement && document.activeElement !== document.body)) return;
  const raiz = f.cont ? document.getElementById(f.cont) : document;
  const el = raiz && raiz.querySelector(f.sel);
  if (el) el.focus({ preventScroll: true });
}

/* ================================================================== filtros (§4.10 y §6.3 de Pro) */
const FILTROS = [
  ['todas', 'Todas', () => true, true, 1],
  ['entra', 'Para entrar', (c) => c._ver === 'si', true, 1],
  ['casi', 'Casi listas', (c) => c._ver === 'espera' && num(c._sal?.faltan) && c._sal.faltan <= 2, false, 1],
  ['siguiendo', 'Siguiendo', (c) => S.seguidas.has(c.contrato), true, 1],
  ['conx', 'Con X', (c) => !!xDe(c), false, 2],
  ['explota', 'Explotando', (c) => !!c.explota, false, 2],
  ['explotaron', 'Ya explotaron hoy', (c) => edadH(c) != null && edadH(c) >= 24 && (cambio(c, 'h24') || 0) >= 200, false, 2],
  ['rebotan', 'Vuelven a subir', (c) => (cambio(c, 'h24') || 0) >= 50 && (cambio(c, 'h6') ?? 0) <= 0 && (cambio(c, 'h1') || 0) >= 5, false, 2],
  ['nuevas', 'Recién nacidas', (c) => edadH(c) != null && edadH(c) < 24, false, 2],
  ['ia', 'IA', (c) => c.tema === 'IA', false, 2],
  ['gta', 'GTA', (c) => c.tema === 'GTA', false, 2],
  ['pump', 'Top Pump.fun', (c) => !!c.top_pump, false, 2],
];
if (!FILTROS.some((f) => f[0] === prefs.filtro)) prefs.filtro = 'todas';
const filtroActual = () => FILTROS.find((f) => f[0] === prefs.filtro) || FILTROS[0];
function vista() {
  const f = filtroActual();
  const base = prefs.filtro === 'siguiendo' ? [...S.monedas, ...S.meta] : S.monedas;
  return base.filter(f[2]);
}
function pintarTabs() {
  let h = '';
  let grupo = 1;
  for (const [id, nombre, fn, siempre, g] of FILTROS) {
    const n = (id === 'siguiendo' ? [...S.monedas, ...S.meta] : S.monedas).filter(fn).length;
    if (!n && !siempre && prefs.filtro !== id) continue;
    if (g !== grupo) { h += '<span class="raya" aria-hidden="true"></span>'; grupo = g; }
    const si = id === 'entra' && n > 0;
    h += `<button type="button" class="${si ? 't-si' : ''}" aria-pressed="${prefs.filtro === id}" data-filtro="${id}">${si ? '<i class="punto" aria-hidden="true"></i>' : ''}${esc(nombre)}<b>${n}</b></button>`;
  }
  pintarHtml($('#tabs'), h);
  // «Compartir mi lista ★» también en el filtro Siguiendo (§6.9 de Pro).
  const acc = $('#seg-acc');
  const n = S.seguidas.size;
  acc.hidden = prefs.filtro !== 'siguiendo' || !n;
  if (!acc.hidden) pintarHtml(acc, `<span class="t3 num">${n} de ${MAX_SEGUIDAS} en este dispositivo</span><button type="button" class="btn-p" data-compartir-lista><svg aria-hidden="true"><use href="#i-compartir"/></svg>Compartir mi lista ★</button>`);
}
// Selector de 10 lapsos (§6.2): radiogroup con tabindex móvil.
function pintarLapsos() {
  pintarHtml($('#lapsos'), LAPSOS.map((l) => `<button type="button" role="radio" aria-checked="${prefs.lapso === l.id}" tabindex="${prefs.lapso === l.id ? 0 : -1}" data-lapso="${l.id}" aria-label="${l.corto.replace(NB, ' ')}">${l.chip}</button>`).join(''));
}
// En el teléfono, el lapso elegido queda a la vista dentro de la fila que se desliza.
function lapsoALaVista() {
  const b = $(`#lapsos button[data-lapso="${prefs.lapso}"]`);
  const caja = $('#lapsos');
  if (!b || caja.scrollWidth <= caja.clientWidth) return;
  const x = b.offsetLeft - (caja.clientWidth - b.offsetWidth) / 2;
  caja.scrollLeft = Math.max(0, x);
}

/* ================================================================== Lo que más se mueve (§4.9) */
function tarjeta(c) {
  const k = esc(clave(c));
  const w = prefs.lapso;
  const w2 = segundoLapso();
  const [l2, l2c] = paraNoPerder(c);
  const l1 = lineaVer(c, 'tarjeta', !!l2);   // la cifra que ya dice «Para no perder» no se repite en «Le falta»
  const sub = esc(subtitulo(c));
  const [, vt] = verDe(c);
  return `<div class="mv${c._ver === 'si' ? ' es-si' : ''}" data-item data-k="${k}" tabindex="0" role="button" aria-label="Ficha de ${esc(c.simbolo)}: ${esc(vt)}">
    <div class="mv-cab">${logo(c)}<div class="mv-id"><div class="mv-tk"><b>${esc(c.simbolo)}</b>${dupTxt(c)}${botonX(c)}</div><div class="sub" data-c="sub">${sub}</div></div>
      <div class="mv-ver"><span data-c="v">${chip(c)}</span>${precioVivo(c)}</div></div>
    <div class="mv-pl">
      <div><span data-c="t1" title="${esc(rotuloDinero(c, w))}">${rotuloDinero(c, w)}</span>${celdaDinero(c, w, 1)}</div>
      <div><span data-c="t2" title="${esc(rotuloDinero(c, w2))}">${rotuloDinero(c, w2)}</span>${celdaDinero(c, w2, 2)}</div>
    </div>
    <div class="mv-pie"><span class="l1" data-c="f1" title="${esc(l1)}">${esc(l1)}</span><span class="l2 ${l2c}" data-c="f2" title="${esc(l2)}">${esc(l2) || NB}</span>${botonEstrella(c)}</div>
  </div>`;
}
// Primero las que dicen Sí; después, de mayor a menor movimiento en el lapso (|w[l].p|); al final, las más jóvenes
// que el lapso.
function ordenarMovers(l) {
  const w = prefs.lapso;
  const mov = (c) => Math.abs(cambioL(c, w) ?? cambio(c, 'h24') ?? 0);
  const joven = (c) => (masJoven(c, w) ? 1 : 0);
  return l.sort((a, b) => (b._ver === 'si') - (a._ver === 'si') || joven(a) - joven(b) || mov(b) - mov(a));
}
function candidatasMovers() {
  const w = prefs.lapso;
  return vista().filter((c) => {
    if (c._fuera) return prefs.filtro === 'siguiendo';
    if (c._ver === 'no' && salMostrada(c).regla !== 2) return false;   // las «No» de verdad serían trampas
    return cambio(c, w) != null || cambio(c, 'h24') != null;
  });
}
function mantenerFicha(nuevo, viejo) {
  // La moneda con la ficha abierta no cambia de sitio al reordenar.
  const k = S.ficha && !S.ficha.cripto ? S.ficha.k : null;
  if (!k || !viejo) return nuevo;
  const i = viejo.indexOf(k);
  const j = nuevo.indexOf(k);
  if (i < 0 || j < 0 || i === j) return nuevo;
  nuevo.splice(j, 1);
  nuevo.splice(Math.min(i, nuevo.length), 0, k);
  return nuevo;
}
function pintarMovers(reordenar) {
  const caja = $('#movers');
  if (!S.hay) return;
  // Una moneda del orden congelado que ya no pasa el filtro (p. ej. pasó a «No» sin liquidez) no se queda como
  // tarjeta vacía: se reordena, o, si estás encima de la lista, solo se quita.
  if (!reordenar && S.ordenMovers) {
    const ok = new Set(candidatasMovers().map(clave));
    if (S.ficha && !S.ficha.cripto) ok.add(S.ficha.k);
    const quedan = S.ordenMovers.filter((k) => ok.has(k));
    if (quedan.length !== S.ordenMovers.length) {
      if (listaTocada()) S.ordenMovers = quedan; else reordenar = true;
    }
  }
  if (reordenar || !S.ordenMovers) {
    const l = ordenarMovers(candidatasMovers()).slice(0, MOVERS).map(clave);
    S.ordenMovers = mantenerFicha(l, S.ordenMovers);
  }
  const dest = S.ordenMovers.map((k) => S.porClave.get(k)).filter(Boolean);
  if (!dest.length) {
    pintarHtml(caja, prefs.filtro === 'entra' ? vacioEntra() : prefs.filtro === 'siguiendo'
      ? vacio('Todavía no sigues ninguna', 'Toca ☆ en una moneda para tenerla siempre a mano.')
      : !S.monedas.length ? vacio('Sin monedas en este momento', 'Radar busca cada 30 s.')
        : vacio('Ninguna moneda en este filtro ahora mismo'));
    return;
  }
  const mas = dest.length > 6 && !caja.classList.contains('abierta') ? `<button type="button" class="mas-lista" data-mas="movers">Ver las ${dest.length}</button>` : '';
  pintarItems(caja, dest.map((c) => [clave(c), tarjeta(c)]), mas);
}
// Estado vacío de «Para entrar» (§4.10): las 9 condiciones con las cifras de decision.umbrales y lo que más las frena.
function vacioEntra() {
  const u = cfgVista().umbrales;
  const entero = (v) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : M.fmtNum(r, 1); };
  const operables = prefs.app === 'pumpfun' ? S.monedas.filter((c) => c._pump) : S.monedas;
  const donde = prefs.app === 'pumpfun' ? ` de las ${operables.length} monedas que se operan ahí` : ` de las ${operables.length} monedas`;
  const cond = [
    'Riesgo de estafa moderado',
    `Recuperar con menos de +${entero(u.e_si * 100)}${NB}%`,
    `Sube en 1${NB}h, no frena en 5${NB}min (cae menos del ${entero(-u.frena_m5)}${NB}%), ${entero(u.presion_si * 100)}${NB}% de compras o más, al menos ${u.traders_min} billeteras en 1${NB}h y ${entero(u.netos_min * 100)}${NB}% de compradores netos`,
    'Compras reales medidas',
    `${entero(u.p1h_min * 100)} de 100 o más de estar arriba en 1${NB}h`,
    `Peor caso en 1${NB}h: perder menos del ${entero(u.p5_max_1h * 100)}${NB}%`,
    'Edad conocida',
    'Avisos de seguridad revisados',
    'Venta comprobada',
  ];
  // «Más compras» (compras flojas) y «más compras que ventas» (dominan las ventas) son lo mismo para el dueño: se
  // cuentan juntas, para que la lista no repita casi la misma frase (como en la v3 del PC).
  const GRUPO_FRENO = { 'más compras': 'más compras que ventas' };
  const cuenta = new Map();
  for (const c of S.monedas) {
    if (c._ver !== 'espera') continue;
    let [k] = falta(salMostrada(c));
    k = GRUPO_FRENO[k] || k;
    if (k) cuenta.set(k, (cuenta.get(k) || 0) + 1);
  }
  const top = [...cuenta].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const max = top.length ? top[0][1] : 1;
  const casi = S.monedas.filter(FILTROS.find((f) => f[0] === 'casi')[2]).length;
  return `<div class="vacio-si"><h3>Ahora mismo ninguna está para entrar</h3>
    <p>Con ${montoTxt()} en ${PLAT[prefs.app]}, ninguna${donde} cumple las 9 condiciones del sí. Te aviso aquí en cuanto una las cumpla.</p>
    <div class="vs-grid"><div><h4>Las 9 condiciones</h4><ol class="condiciones">${cond.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div>
    ${top.length ? `<div><h4>Lo que más las frena hoy</h4><ul class="frenos">${top.map(([k, n]) => `<li><span title="${esc('Le falta: ' + k)}">${esc(cap(k))}</span><span class="b" aria-hidden="true"><i data-w="${(n / max * 100).toFixed(0)}"></i></span><span class="num">${n}</span></li>`).join('')}</ul></div>` : ''}</div>
    ${casi ? `<button type="button" class="btn" data-filtro="casi">Ver las casi listas (${casi})</button>` : ''}</div>`;
}

/* ================================================================== Todas las monedas (§4.12 y §6.2 de la v3) */
// ¿La mitad de las filas tiene dato en este lapso? Si no, el título dice «4 h · abre la ficha» y el volumen se ordena
// por el de 1 h, «Vol. (1 h)» (§6.3 de Pro).
const mitadCon = (f) => { const l = S.monedas; return l.length > 0 && l.filter(f).length * 2 >= l.length; };
const lapsoVol = () => (mitadCon((c) => num(wDe(c, prefs.lapso)?.vol)) ? prefs.lapso : 'h1');
const ORDENES = {
  veredicto: { nombre: 'veredicto', dir: 1, f: (c) => (c._fuera ? [9, 99, 0] : M.claveOrden({ ...salMostrada(c), veredicto: c._ver })) },
  moneda: { nombre: 'nombre', dir: 1, f: (c) => sinTilde(c.simbolo) },
  precio: { nombre: 'precio', dir: -1, f: (c) => c._ent.precio ?? -Infinity },
  lap: { nombre: 'cambio del lapso', dir: -1, f: (c) => cambioL(c, prefs.lapso) ?? -Infinity },
  g: { nombre: 'ganancia', dir: -1, f: (c) => dineroLapso(c, prefs.lapso) ?? -Infinity },
  vol: { nombre: 'volumen', dir: -1, f: (c) => wDe(c, lapsoVol())?.vol ?? -Infinity },
  pc: { nombre: 'compras', dir: -1, f: (c) => wDe(c, prefs.lapso)?.pc ?? -Infinity },
  g2: { nombre: 'ganancia', dir: -1, f: (c) => dineroLapso(c, segundoLapso()) ?? -Infinity },
  mov: { nombre: 'movimiento', dir: -1, f: (c) => Math.abs(cambioL(c, prefs.lapso) ?? 0) },
  nuevas: { nombre: 'las más nuevas', dir: 1, f: (c) => edadH(c) ?? Infinity },
};
if (!ORDENES[prefs.orden] || ['mov', 'nuevas'].includes(prefs.orden)) { prefs.orden = 'veredicto'; prefs.dir = 1; }
function comparar(a, b) {
  if (Array.isArray(a)) {
    for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
function ordenTablaActual() {
  if (esMovil()) return { o: ORDENES[prefs.ordenM], dir: ORDENES[prefs.ordenM].dir };
  return { o: ORDENES[prefs.orden], dir: prefs.dir };
}
function pintarCabTabla() {
  const w = prefs.lapso;
  const w2 = segundoLapso();
  const th = (id, texto, clase) => {
    const activo = prefs.orden === id;
    const flecha = activo ? (prefs.dir === ORDENES[id].dir ? '↓' : '↑') : '';
    const sentido = activo ? ((ORDENES[id].dir === 1) === (prefs.dir === 1) ? 'ascending' : 'descending') : '';
    return `<th scope="col" class="${clase}"${sentido ? ` aria-sort="${sentido}"` : ''}><button type="button" class="orden" data-orden="${id}"><span>${texto}</span>${flecha ? `<i aria-hidden="true">${flecha}</i>` : ''}</button></th>`;
  };
  const conP = mitadCon((c) => num(cambio(c, w)) || masJoven(c, w));
  const lv = lapsoVol();
  const titLap = conP ? LAPSO[w].corto : `${LAPSO[w].corto}<small> · abre la ficha</small>`;
  pintarHtml($('#tabla-cab'), `<tr>${th('moneda', 'Moneda', 'th-mon')}${th('veredicto', '¿Le meto?', 'th-ver')}${th('precio', 'Precio', 'th-pre r')}${th('lap', titLap, 'th-cam r c-lapso')}${th('g', `${esc(montoTxt())} hace ${LAPSO[w].corto}`, 'th-g r')}${th('vol', lv === w ? `Vol. ${LAPSO[w].corto}` : `Vol. (1${NB}h)`, 'th-vol r c-vol')}${th('pc', 'Compras', 'th-pc r c-pc')}<th scope="col" class="th-spark r c-spark">Última hora</th>${th('g2', `${esc(montoTxt())} hace ${LAPSO[w2].corto}`, 'th-g r c-g2')}<th scope="col" class="th-enl c-enl">Abrir en</th></tr>`);
}
const SIN_SPARK = `<span class="t3" title="Sin historial de la última hora">${RAYA}</span>`;
function spark(c) {
  const sp = c.spark;
  if (!esObj(sp) || !Array.isArray(sp.p) || c._ent._nofiable) return SIN_SPARK;
  const vals = sp.p.filter(num);
  if (vals.length < 3) return SIN_SPARK;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const r = max - min || 1;
  const n = vals.length;
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${(i / (n - 1) * 64).toFixed(1)} ${(18 - (v - min) / r * 16).toFixed(1)}`).join('');
  // El color nunca contradice la columna de 1 h de la misma fila: el minigráfico puede cubrir menos de una hora (el
  // buffer se llena con la app abierta), así que manda el cambio de 1 h; sin él, los extremos del trazo.
  const c1 = cambio(c, 'h1');
  const k = num(c1) ? cls(c1) : vals[n - 1] > vals[0] ? 'up' : vals[n - 1] < vals[0] ? 'dn' : '';
  return `<svg class="spark ${k}" viewBox="0 0 64 20" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
}
function celdaCompras(c, l) {
  const b = wDe(c, l);
  if (!b || !num(b.pc)) return `<td class="r num c-pc t3" data-c="pc" title="Sin datos de compras en ${esc(LAPSO[l].corto)}">${RAYA}</td>`;
  const base = b.pc_base === 'ops' ? 'por número de operaciones' : 'por volumen';
  const v = Math.max(0, Math.min(100, b.pc));
  return `<td class="r num c-pc" data-c="pc" title="${esc(`${M.fmtNum(v, 0)} % de compras en ${LAPSO[l].corto.replace(NB, ' ')}, ${base}`)}"><span class="pc">${M.fmtNum(v, 0)}${NB}%<span class="pc-b" aria-hidden="true"><i data-w="${v.toFixed(0)}"></i></span></span></td>`;
}
function filaTabla(c) {
  const k = esc(clave(c));
  const w = prefs.lapso;
  const w2 = segundoLapso();
  const l = lineaVer(c, 'ficha');
  const ca = c.contrato ? encodeURIComponent(c.contrato) : null;
  const fomo = enFomo(c) ? ' title="Con FOMO: en Pump.fun no se opera"' : '';
  const tc = textoCambio(c, w);
  const celdaG = (wx, n, extra = '') => {
    const g = dineroLapso(c, wx);
    if (num(g)) return `<td class="r num ${extra} ${cls(g)}" data-c="g${n}" data-v="${g}"${fomo}>${dinero(g, true)}</td>`;
    // La columna {lapso} ya dice el %: aquí, «—» con el porqué en el title.
    return `<td class="r num ${extra} t3" data-c="g${n}" data-v="" title="${esc(sinDinero(c, wx).t)}">${RAYA}</td>`;
  };
  const lv = lapsoVol();
  const vol = wDe(c, lv)?.vol;
  return `<tr data-item data-k="${k}">
    <td class="c-mon"><div class="moneda">${botonEstrella(c)}${logo(c)}<div><div class="m-tk"><button type="button" class="link-ficha" data-k="${k}">${esc(c.simbolo)}</button>${dupTxt(c)}${botonX(c)}</div><small data-c="sub">${esc(subtitulo(c))}</small></div></div></td>
    <td class="c-ver"><span data-c="v">${chip(c)}</span><small data-c="lin" title="${esc(l)}">${esc(l)}</small></td>
    <td class="r c-pre">${precioVivo(c)}</td>
    <td class="r num c-lapso ${tc.k}" data-c="cl"${tc.t ? ` title="${esc(tc.t)}"` : ''}>${tc.h}</td>
    ${celdaG(w, 1)}
    <td class="r num c-vol${num(vol) ? '' : ' t3'}" data-c="vol"${num(vol) ? '' : ` title="${esc(cap(motivo(c, lv)))}"`}>${compacto(vol)}</td>
    ${celdaCompras(c, w)}
    <td class="r c-spark" data-c="sp">${spark(c)}</td>
    ${celdaG(w2, 2, 'c-g2')}
    <td class="c-enl">${ca && c.red !== 'otra' ? `${c._pump ? `<a class="lnk" ${AFUERA} href="https://pump.fun/coin/${ca}" aria-label="Abrir ${esc(c.simbolo)} en Pump.fun (se abre en otra pestaña)">Pump.fun</a>` : ''}<a class="lnk" ${AFUERA} href="https://fomo.family/tokens/solana/${ca}" aria-label="Abrir ${esc(c.simbolo)} en FOMO (se abre en otra pestaña)">FOMO</a>` : `<span class="t3" title="No se opera en Pump.fun ni en FOMO">${RAYA}</span>`}</td>
  </tr>`;
}
function filaMovil(c) {
  const k = esc(clave(c));
  const w = prefs.lapso;
  const l = lineaVer(c, 'tarjeta');
  const [, vt] = verDe(c);
  const tc = textoCambio(c, w);
  return `<div class="fm${c._ver === 'si' ? ' es-si' : ''}" data-item data-k="${k}" tabindex="0" role="button" aria-label="Ficha de ${esc(c.simbolo)}: ${esc(vt)}">
    ${logo(c)}<div class="fm-a"><div class="fm-1"><b>${esc(c.simbolo)}</b>${dupTxt(c)}${botonX(c)}<span data-c="v">${chip(c)}</span></div><div class="fm-2" data-c="lin">${esc(l)}</div></div>
    <div class="fm-b">${precioVivo(c)}<span class="fm-c num" data-c="c">${LAPSO[w].corto} <span class="${tc.k}"${tc.t ? ` title="${esc(tc.t)}"` : ''}>${tc.h}</span></span></div>
  </div>`;
}
function pintarTabla(reordenar) {
  if (!S.hay) return;
  const movil = esMovil();
  const { o, dir } = ordenTablaActual();
  const v = vista();
  if (reordenar || !S.ordenTabla) {
    const val = new Map(v.map((c) => [c, o.f(c)]));
    const l = [...v].sort((a, b) => comparar(val.get(a), val.get(b)) * dir || (a.contrato < b.contrato ? -1 : 1)).map(clave);
    S.ordenTabla = mantenerFicha(l, S.ordenTabla);
  }
  const filas = S.ordenTabla.map((k) => S.porClave.get(k)).filter(Boolean);
  const tope = S.tablaCompleta ? filas.length : movil ? FILAS_MOVIL : FILAS_PC;
  const vis = filas.slice(0, tope);
  const boton = $('#ver-todas');
  boton.hidden = vis.length >= filas.length;
  boton.textContent = `Ver las ${filas.length}`;
  if (movil) {
    pintarHtml($('#tabla-filas'), '');
    const lm = $('#lista-movil');
    if (!vis.length) { pintarHtml(lm, vacio('', 'No hay monedas en este filtro ahora mismo.')); return; }
    pintarItems(lm, vis.map((c) => [clave(c), filaMovil(c)]));
  } else {
    pintarHtml($('#lista-movil'), '');
    pintarCabTabla();
    const tb = $('#tabla-filas');
    if (!vis.length) { pintarHtml(tb, '<tr><td class="vacio" colspan="10">No hay monedas en este filtro ahora mismo.</td></tr>'); return; }
    pintarItems(tb, vis.map((c) => [clave(c), filaTabla(c)]));
  }
}
function pintarCuantas() {
  const v = vista();
  const n = { si: 0, espera: 0, no: 0, '?': 0 };
  for (const c of v) if (!c._fuera) n[c._ver] = (n[c._ver] || 0) + 1;
  const { o } = ordenTablaActual();
  const f = filtroActual();
  const h = `${v.length} de ${S.monedas.length}${prefs.filtro !== 'todas' ? ` · ${esc(f[1])}` : ''} · por ${esc(o.nombre)} · <span class="${n.si ? 'up' : ''}">${n.si} sí</span> · ${n.espera} espera · ${n.no} no${n['?'] ? ` · ${n['?']} sin datos` : ''} · <span class="legal">${AVISO_LEGAL}</span>`;
  pintarHtml($('#cuantas'), h);
  for (const b of $$('#orden-movil button')) b.setAttribute('aria-pressed', String(b.dataset.om === prefs.ordenM));
}

/* ================================================================== grandes (vista Cripto, §6.4 de la v3 y §6.5 de Pro) */
function mercadoPor(id) { return lista(S.mercado).find((a) => a.id === id) || null; }
// Las 14 de /api/grandes (por cripto.js) con su último precio. Mientras no llegan, BTC y ETH del mercado de
// /api/estado y SOL de sol_usd (el mismo precio que usa el modelo).
function grandes() {
  const meta = S.cr.meta.length ? S.cr.meta : GRANDES_BASE.map(([id, nombre]) => ({ id, nombre }));
  return meta.map((g) => {
    const p = S.cr.precios.get(g.id);
    let pr = p ? p[0] : null;
    let t = p ? p[1] : null;
    let fuente = p ? p[2] : null;
    const m = mercadoPor(g.id);
    if (!num(pr)) {
      if (g.id === 'SOL' && S.sol) { pr = S.sol[0]; t = S.sol[1]; fuente = 'jup'; }
      else if (m && num(m.precio)) { pr = m.precio; t = null; fuente = 'radar'; }
      else if (num(g.precio)) { pr = g.precio; t = null; fuente = 'radar'; }
    }
    const c24 = num(g.c24) ? g.c24 : g.id === 'SOL' && num(S.solC24) ? S.solC24 : m && num(m.cambio_24h) ? m.cambio_24h : null;
    return { ...g, nombre: g.nombre || g.id, precio: pr, t, fuente, c24, w: S.cr.w.get(g.id) || {} };
  });
}
const grande = (id) => grandes().find((g) => g.id === id) || null;
const cambioG = (g, l) => (num(g.w[l]?.p) ? g.w[l].p : l === 'h24' ? g.c24 : null);
function precioGrande(g, extra = '', prefijo = '') {
  const ed = num(g.t) ? ahoraServidor() - g.t : null;
  const viejo = ed !== null && ed > 60;
  return `<span class="vivo num${viejo ? ' viejo-p' : ''}${extra}" data-c="p" data-fl data-v="${num(g.precio) ? g.precio : ''}" data-t="${num(g.t) ? g.t : ''}">${viejo ? '<i class="edad-p gris" aria-hidden="true"></i>' : ''}${num(g.precio) ? prefijo : ''}${precio(g.precio)}</span>`;
}
function pintarCripto() {
  const l = prefs.lapso;
  const gs = grandes();
  const titulo = (txt, clase, t = '') => `<th scope="col" class="${clase}"${t ? ` title="${esc(t)}"` : ''}>${txt}</th>`;
  pintarHtml($('#cripto-cab'), `<tr>${titulo('Moneda', 'th-mon')}${titulo('Precio', 'th-pre r')}${titulo(LAPSO[l].corto, 'th-cam r c-lapso')}${titulo(`Vol. ${LAPSO[l].corto}`, 'th-vol r c-vol', 'Volumen en USDT, de Binance')}${titulo(`Operaciones ${LAPSO[l].corto}`, 'th-ops r c-ops')}</tr>`);
  if (!gs.length) { pintarHtml($('#cripto-filas'), `<tr><td class="vacio" colspan="5">Sin datos de mercado</td></tr>`); return; }
  const filas = gs.map((g) => {
    const b = g.w[l];
    const v = cambioG(g, l);
    const sinV = num(v) ? '' : ` title="${esc(num(g.c24) ? 'Llega en unos segundos' : 'Sin datos')}"`;
    return [g.id, `<tr data-item data-k="cr:${esc(g.id)}" data-cripto="${esc(g.id)}">
      <td class="c-mon"><div class="moneda">${logoCripto(g)}<div><div class="m-tk"><button type="button" class="link-ficha" data-cripto="${esc(g.id)}">${esc(g.nombre)}</button>${botonXGrande(g)}</div><small>${esc(g.id)}</small></div></div></td>
      <td class="r c-pre">${precioGrande(g)}</td>
      <td class="r num c-lapso ${num(v) ? cls(v) : 't3'}" data-c="cl"${sinV}>${pct(v)}</td>
      <td class="r num c-vol${num(b?.vol) ? '' : ' t3'}" data-c="vol">${compacto(b?.vol)}</td>
      <td class="r num c-ops${num(b?.ops) ? '' : ' t3'}" data-c="ops">${num(b?.ops) ? M.fmtEnt(b.ops) : RAYA}</td></tr>`];
  });
  pintarItems($('#cripto-filas'), filas);
  // Teléfono: filas de 2 líneas (62 px): «(BT) Bitcoin [X] · 80 637» / «BTC · 5m +0,4 %».
  pintarItems($('#cripto-movil'), gs.map((g) => {
    const v = cambioG(g, l);
    const et = num(g.w[l]?.p) || l !== 'h24' ? LAPSO[l].chip : '24h';
    return [g.id, `<div class="fm" data-item data-k="cr:${esc(g.id)}" data-cripto="${esc(g.id)}" tabindex="0" role="button" aria-label="Ficha de ${esc(g.nombre)}">
      ${logoCripto(g)}<div class="fm-a"><div class="fm-1"><b>${esc(g.nombre)}</b>${botonXGrande(g)}</div><div class="fm-2 num" data-c="c">${esc(g.id)} · ${et} <span class="${num(v) ? cls(v) : 't3'}">${pct(v)}</span></div></div>
      <div class="fm-b">${precioGrande(g)}</div></div>`];
  }));
}

/* ================================================================== cinta, Pump.fun, Mercado, GTA (§4.6, §4.16–4.18) */
// BTC, ETH y SOL enseñan el cambio del lapso con su rótulo («Bitcoin 80 637 +0,4 % 5m»); sin él, el de 24 h.
function pintarCinta() {
  const f = S.fechas || {};
  const items = [];
  const l = prefs.lapso;
  for (const g of grandes().filter((x) => ['BTC', 'ETH', 'SOL'].includes(x.id))) {
    if (!num(g.precio)) continue;
    const [v, et] = num(g.w[l]?.p) ? [g.w[l].p, LAPSO[l].chip] : [g.c24, '24h'];
    items.push([g.id, `<button type="button" class="tk" data-item data-k="${g.id}" data-cripto="${g.id}" aria-label="Ficha de ${esc(g.nombre)}"><span class="tk-n">${esc(g.nombre)}</span><span class="vivo" data-c="p" data-fl data-v="${g.precio}">${precio(g.precio)}</span><span class="${cls(v)}" data-c="c">${pct(v)}</span><span class="tk-n" data-c="l">${et}</span></button>`]);
  }
  for (const id of ['TTWO', 'TTWOUSDT']) {
    const a = mercadoPor(id);
    if (!a) continue;
    const cerrada = a.extra && a.extra.mercado_abierto === false;
    const nombre = id === 'TTWOUSDT' ? 'TTWO futuro' : id === 'TTWO' ? 'Take-Two' : a.nombre;
    items.push([id, `<a class="tk" href="#mercado" data-item data-k="${id}" data-ir="mercado"><span class="tk-n">${esc(nombre)}</span><span data-c="p">${precio(a.precio)}</span><span class="${cls(a.cambio_24h)}" data-c="c">${pct(a.cambio_24h)}</span><span class="tk-n" data-c="x">${cerrada ? 'cerrada' : ''}</span></a>`]);
  }
  const dGta = diasHasta(f.lanzamiento_gta6);
  const dRes = diasHasta(f.resultados_ttwo);
  if (dGta != null) items.push(['gta', `<a class="tk" href="#mercado" data-item data-k="gta" data-ir="mercado"><span class="tk-n">GTA VI en</span><span data-c="d">${dGta}${NB}d</span></a>`]);
  if (dRes != null) items.push(['res', `<a class="tk" href="#mercado" data-item data-k="res" data-ir="mercado"><span class="tk-n">Resultados TTWO en</span><span data-c="d">${dRes}${NB}d</span></a>`]);
  const caja = $('#cinta');
  if (!items.length) { pintarHtml(caja, '<span class="t3">Sin datos de mercado</span>'); return; }
  pintarItems(caja, items);
}
// Fila de la v1 (unos 63 px): ticker y veredicto; debajo, solo el volumen; a la derecha, el dinero del lapso.
function filaPump(c) {
  const w = prefs.lapso;
  const g = dineroLapso(c, w);
  const k = esc(clave(c));
  let der;
  if (num(g)) der = `<strong class="${cls(g)}" data-c="g" data-v="${g}">${dinero(g, true)}</strong>`;
  else {
    const sd = sinDinero(c, w);
    der = `<strong class="${sd.k}" data-c="g" data-v="" title="${esc(sd.t)}" aria-label="${esc(sd.t)}">${sd.h}</strong>`;
  }
  // El nombre, al principio de la segunda línea (como en la v3 y en «Monedas de GTA»): así «BTC» de Pump.fun no parece
  // Bitcoin y todas las filas miden lo mismo. Si no cabe, el «…» cae en el nombre, nunca en la cifra del volumen.
  const nom = c.nombre && normTicker(c.nombre) !== normTicker(c.simbolo) ? `<span class="pf-nom">${esc(c.nombre)}</span>` : '';
  return `<div class="fila clic" data-item data-k="${k}" tabindex="0" role="button" aria-label="Ficha de ${esc(c.simbolo)}${c.nombre ? ` (${esc(c.nombre)})` : ''}">${logo(c)}<div class="crece"><div class="t-fila"><b>${esc(c.simbolo)}</b>${dupTxt(c)}${botonX(c)}<span data-c="v">${chip(c)}</span></div>
    <div class="meta pf-meta"${nom ? ` title="${esc(c.nombre)}"` : ''}>${nom}<span class="pf-vol">${nom ? `${NB}·${NB}` : ''}vol. 24${NB}h <span class="num" data-c="vol">${compacto(c._ent.vol24 ?? c.volumen_24h)}</span></span></div></div>
    <div class="der-num num">${der}<div class="meta" data-c="gl">${rotuloDinero(c, w)}</div></div></div>`;
}
function pintarPump(reordenar = true) {
  if (!S.hay) return;
  const porVol = (a, b) => (b._ent.vol24 ?? b.volumen_24h ?? 0) - (a._ent.vol24 ?? a.volumen_24h ?? 0);
  const n = S.nPump || 8;
  if (reordenar || !S.ordenPump || S.ordenPump.length !== n) {
    let tops = S.monedas.filter((c) => c.top_pump).sort(porVol);
    const respaldo = tops.length < n;
    if (respaldo) tops = tops.concat(S.monedas.filter((c) => !c.top_pump && c._pump).sort(porVol));
    S.ordenPump = tops.slice(0, n).map(clave);
    $('#pump-sub').textContent = respaldo ? 'Top de Pump.fun y las que se operan ahí, por volumen de 24 h' : 'Lo más operado por volumen de 24 h';
  }
  const l = S.ordenPump.map((k) => S.porClave.get(k)).filter(Boolean);
  const caja = $('#pump-lista');
  if (!l.length) { pintarHtml(caja, vacio('', 'Sin datos de Pump.fun en este momento.')); return; }
  pintarItems(caja, l.map((c) => [clave(c), filaPump(c)]));
}
// TTWO: la fórmula de la v1. 1x: acción o token en la app, con su comisión; 2x y 3x: futuro con 0,04 % por lado.
function comisionV1(v) {
  if (prefs.app === 'fomo') return v < 47.5 ? v * 0.02 : v <= 190 ? 0.95 : v * 0.005;
  return v * 0.017;
}
function ganaTTWO(ap, c) {
  const m = prefs.monto;
  if (ap > 1 && c * 100 <= -(100 / ap - 0.5)) return -m;
  const v = ap > 1 ? m + m * ap * c - 2 * 0.0004 * m * ap : m + m * c - comisionV1(m) - comisionV1(m * (1 + c));
  return Math.max(0, v) - m;
}
function pintarTTWO() {
  const a = mercadoPor('TTWO');
  const perp = mercadoPor('TTWOUSDT');
  const f = S.fechas || {};
  const fin = perp && perp.extra && num(perp.extra.financiacion_pct) ? ` · financiación ${M.fmtNum(perp.extra.financiacion_pct, 3)}${NB}%` : '';
  const dRes = diasHasta(f.resultados_ttwo);
  const dGta = diasHasta(f.lanzamiento_gta6);
  const kv = [
    ['Acción (Nasdaq)', a ? precio(a.precio) : RAYA, a ? `<span class="${cls(a.cambio_24h)}">${pct(a.cambio_24h)}</span>${a.extra && a.extra.mercado_abierto === false ? ' · cerrada' : ''}` : 'sin datos ahora mismo'],
    ['Futuro Binance', perp ? precio(perp.precio) : RAYA, perp ? `<span class="${cls(perp.cambio_24h)}">${pct(perp.cambio_24h)}</span>${fin}` : 'sin datos ahora mismo'],
    ['Resultados', dRes != null ? `${dRes} ${dRes === 1 ? 'día' : 'días'}` : RAYA, esc(fechaCorta(f.resultados_ttwo))],
    ['GTA VI', dGta != null ? `${dGta} ${dGta === 1 ? 'día' : 'días'}` : RAYA, esc(fechaCorta(f.lanzamiento_gta6))],
  ].map(([k, v, s]) => `<div><span>${k}</span><strong>${v}</strong><small>${s || NB}</small></div>`).join('');
  const filas = [['Sube 20 %', 0.2], ['Sube 10 %', 0.1], ['Cae 10 %', -0.1], ['Cae 20 %', -0.2]].map(([t, c]) => `<tr><td>${t.replace(' ', NB).replace(' %', NB + '%')}</td>${[1, 2, 3].map((ap) => { const g = ganaTTWO(ap, c); return `<td class="r ${cls(g)}">${dinero(g, true)}</td>`; }).join('')}</tr>`).join('');
  const liq = (ap) => M.fmtNum(100 / ap - 0.5, 1) + NB + '%';
  // Por qué 1x gana menos que la mitad de 2x con la misma subida: comisiones distintas (se ve también en el teléfono).
  const com1 = prefs.app === 'pumpfun' ? `1,7${NB}% al comprar y al vender` : 'la comisión de FOMO al comprar y al vender';
  pintarHtml($('#ttwo'), `<div class="kv">${kv}</div><div class="ttwo-cuerpo">
    <table class="t-ttwo"><thead><tr><th scope="col">Con ${esc(montoTxt())}, si TTWO…</th><th scope="col" class="r" title="Token TTWO en ${PLAT[prefs.app]}, con su comisión">1x</th><th scope="col" class="r" title="Futuro de Binance, con 0,04 % por lado">2x</th><th scope="col" class="r" title="Futuro de Binance, con 0,04 % por lado">3x</th></tr></thead><tbody>${filas}</tbody></table>
    <p class="nota">1x: token TTWO en ${PLAT[prefs.app]} (${com1}). 2x y 3x: futuro de Binance (0,04${NB}%).</p>
    <p class="nota warn">2x te liquida si cae un ${liq(2)}; 3x, si cae un ${liq(3)}. En los dos casos pierdes los ${esc(montoTxt())}.</p></div>`);
}
function pintarGTA() {
  const l = lista(S.radarGta).slice(0, S.nGta || 5);
  const caja = $('#gta-lista');
  if (!l.length) { pintarHtml(caja, vacio('', 'Sin monedas de GTA ahora mismo.')); return; }
  // Varias se llaman igual («GTA», «Dacity»/«DACITY»): se distinguen por el final del contrato, como en el resto.
  const n = new Map();
  for (const g of l) { const t = normTicker(g.simbolo); n.set(t, (n.get(t) || 0) + 1); }
  pintarItems(caja, l.map((g) => {
    const c = g.contrato ? S.porClave.get(g.contrato) : null;
    const en = c && !c._fuera;
    const k = esc(g.contrato || g.simbolo);
    const tk = c ? c.simbolo : nombreDe(g.simbolo, g.contrato);
    const dup = n.get(normTicker(g.simbolo)) > 1 && g.contrato && !sinTexto(g.simbolo) ? `<span class="dup">${esc(finContrato(g.contrato))}</span>` : '';
    const cam = num(g.cambio_24h) ? `<span class="${cls(g.cambio_24h)}" data-c="c">${pct(g.cambio_24h)}</span>` : `<span class="t3" data-c="c" title="Sin datos de precio">${RAYA}</span>`;
    const meta = juntar(sinTexto(g.nombre) ? '' : esc(g.nombre), `<span class="par">liq. <span class="num">${compacto(g.liquidez)}</span></span>`, `<span class="par">vol. 24${NB}h <span class="num">${compacto(g.volumen_24h)}</span></span>`);
    return [g.contrato || g.simbolo, `<div class="fila${en ? ' clic' : ''}" data-item data-k="${k}"${en ? ` tabindex="0" role="button" aria-label="Ficha de ${esc(tk)}"` : ''}>${logo(c || { ...g, simbolo: tk })}<div class="crece"><div class="t-fila"><b>${esc(tk)}</b>${dup}<span data-c="v">${en ? chip(c) : ''}</span></div>
      <div class="meta">${meta}</div></div>
      <div class="der-num num">${cam}<div class="meta">24${NB}h</div></div></div>`];
  }));
}
// Bloques de dos columnas en el PC (§8.2, P7): en lugar de estirar filas, se ponen las que quepan (de unos 63 px)
// para que las dos columnas acaben a la par. Pump.fun ahora: de 8 a 10 filas junto a Mercado. Monedas de GTA: de 5
// a 8 junto a Alertas (solo si hay avisos locales). La otra columna no depende de esta, así que no hay bucle al medir.
const MQ_DOS = matchMedia('(min-width: 62.5625em)');   // 1001 px
function ajustarAltos() {
  if (!S.hay) return;
  const media = (fs) => fs.reduce((a, f) => a + f.offsetHeight, 0) / fs.length;
  let nP = 8;
  let nG = 5;
  if (MQ_DOS.matches) {
    const fp = $$('#pump-lista > .fila');
    if (fp.length) {
      const resto = $('#pump').offsetHeight - fp.length * media(fp);
      nP = Math.max(8, Math.min(10, Math.round(($('#mercado').offsetHeight - resto) / media(fp))));
    }
    const fg = $$('#gta-lista > .fila');
    const al = $('#alertas');
    if (S.alertas.length && fg.length && al.offsetHeight) {
      const resto = $('#dos-bajo .col-der').offsetHeight - fg.length * media(fg);
      nG = Math.max(5, Math.min(8, lista(S.radarGta).length, Math.round((al.offsetHeight - resto) / media(fg))));
    }
  }
  if (nP !== (S.nPump || 8)) { S.nPump = nP; pintarPump(true); }
  if (nG !== (S.nGta || 5)) { S.nGta = nG; pintarGTA(); }
}
// Se mide otra vez si cambia cualquiera de las dos columnas (también cuando cargan las fuentes); el cálculo da siempre
// el mismo número para las mismas alturas, así que medir de más no hace nada.
{
  const ro = new ResizeObserver(() => requestAnimationFrame(ajustarAltos));
  for (const id of ['#mercado', '#alertas', '#pump-lista', '#gta-lista']) ro.observe($(id));
  MQ_DOS.addEventListener('change', () => requestAnimationFrame(ajustarAltos));
  document.fonts.ready.then(() => requestAnimationFrame(ajustarAltos));
}
// Una etiqueta abre la ficha solo si es la misma moneda (mismo ticker y mismo nombre); las grandes abren su ficha de
// cripto. Así «BTC» de CoinGecko no lleva a una memecoin que se llame igual.
function pintarCG() {
  const gs = grandes();
  const h = lista(S.cg).map((g) => {
    const t = normTicker(g.simbolo);
    const n = sinTilde(g.nombre);
    const c = S.monedas.find((x) => normTicker(x.simbolo) === t && n && (sinTilde(x.nombre) === n || sinTilde(x.nombre).includes(n) || n.includes(sinTilde(x.nombre))));
    const dentro = `${esc(g.simbolo)} <span class="num ${cls(g.cambio_24h)}">${pct(g.cambio_24h)}</span>`;
    const gr = gs.find((x) => x.id === String(g.simbolo || '').toUpperCase() && sinTilde(x.nombre) === n);
    if (gr) return `<button type="button" class="etq" data-cripto="${esc(gr.id)}" aria-label="Ficha de ${esc(gr.nombre)}">${dentro}</button>`;
    if (c) return `<button type="button" class="etq" data-k="${esc(clave(c))}" aria-label="Ficha de ${esc(g.simbolo)}">${dentro}</button>`;
    const u = https(g.url);
    return u ? `<a class="etq" ${AFUERA} href="${esc(u)}">${dentro}${EXT}</a>` : `<span class="etq">${dentro}</span>`;
  }).join('');
  pintarHtml($('#cg'), h || '<span class="t3">Sin datos de CoinGecko ahora mismo.</span>');
}

/* ================================================================== alertas del dispositivo (§4.19 y §6.9 de Pro) */
// En Pro no hay alertas del servidor: solo los avisos de las ★ calculados aquí («Sí: X» y «X se desploma»), que
// fuente.js guarda (las 50 últimas). La sección, su ancla y su pestaña solo existen si hay alguno. Cualquier otra
// alerta que llegue en el estado (la grabación de la v2 de ?demo=1 trae las del servidor del PC) no se enseña (§6.5).
const ALERTAS_LOCALES = new Set(['seguida', 'riesgo']);
function mezclarAlertas(l) {
  const ids = new Set(S.alertas.map((a) => a.id));
  let nueva = false;
  for (const a of lista(l)) {
    if (!ALERTAS_LOCALES.has(a.tipo)) continue;
    const id = a.id ?? a.t;
    if (ids.has(id)) continue;
    ids.add(id);
    S.alertas.push({ ...a, id });
    nueva = true;
  }
  if (nueva) {
    S.alertas.sort((a, b) => (num(b.t) ? b.t : 0) - (num(a.t) ? a.t : 0));
    if (S.alertas.length > 50) S.alertas.length = 50;
  }
  return nueva;
}
// Un texto con enlaces sueltos («pump.fun/coin/…», «x.com/search?q=…») pasa a botones, nunca una URL cruda.
function botonesAlerta(texto) {
  const partes = String(texto ?? '').split(/\s+·\s+|\s{2,}/);
  const botones = [];
  const resto = [];
  for (const p of partes) {
    const m = /^(?:https?:\/\/)?((?:www\.)?(pump\.fun|x\.com|fomo\.family)\/\S+)$/i.exec(p.trim());
    if (!m) { if (p.trim()) resto.push(p.trim()); continue; }
    const dom = m[2].toLowerCase();
    const ruta = m[1].replace(/^www\./i, '').slice(dom.length);
    const nombre = dom === 'pump.fun' ? 'Pump.fun' : dom === 'x.com' ? (/^\/search/i.test(ruta) ? 'Buscar en X' : 'Ver en X') : 'FOMO';
    const base = dom === 'pump.fun' ? 'https://pump.fun' : dom === 'x.com' ? 'https://x.com' : 'https://fomo.family';
    botones.push(`<a class="btn-p" href="${esc(base + ruta)}" ${AFUERA}>${nombre}<svg aria-hidden="true"><use href="#i-ext"/></svg><span class="sr"> (se abre en otra pestaña)</span></a>`);
  }
  return { texto: numerosEs(resto.join(' · ')), botones: botones.join('') };
}
function filaAlerta(a) {
  const c = typeof a.activo === 'string' ? S.porClave.get(a.activo) : null;
  const en = c && !c._fuera;
  const { texto, botones } = botonesAlerta(a.texto);
  const nv = ['riesgo', 'aviso', 'info'].includes(a.nivel) ? a.nivel : 'info';
  return [String(a.id), `<div class="al" data-item data-k="${esc(String(a.id))}"><div class="al-cab"><i class="punto nv-${nv}" aria-hidden="true"></i><b class="al-tit">${esc(numerosEs(sinMayusculas(sinEmoji(a.titulo))))}</b><span class="al-hora">${tiempo(a.t)}</span></div>
    ${texto ? `<p class="al-txt" title="${esc(texto)}">${esc(texto)}</p>` : ''}
    <div class="al-pie">${botones ? `<div class="al-enl">${botones}</div>` : ''}${en ? `<div class="al-acc"><span data-c="v">${chip(c)}</span><span class="t3 par">ahora ${precioVivo(c)}</span><button type="button" class="lnk-btn" data-k="${esc(clave(c))}">Ver ficha →</button></div>` : a.activo ? '<div class="al-acc t3">ya no está en la lista</div>' : ''}</div></div>`];
}
const recientes = () => S.alertas.filter((a) => num(a.t) && ahoraServidor() - a.t <= 7200).length;
const verMas = (id, total, limite, que) => (total > limite && !S.abiertas.has(id) ? `<button type="button" class="mas-lista" data-mas="${id}">Ver las ${total} ${que}</button>` : '');
const recorte = (id, l, limite) => (S.abiertas.has(id) ? l : l.slice(0, limite));
function pintarAlertas() {
  const l = S.alertas;
  const hay = l.length > 0;
  document.documentElement.classList.toggle('sin-alertas', !hay);
  if (!hay && document.body.dataset.vista === 'alertas') ponerVista('monedas');
  const n2 = recientes();
  $('#alertas-sub').textContent = hay ? `Las ${l.length} últimas de este dispositivo · ${n2} en las últimas 2${NB}h` : '';
  $('#barra-alertas').textContent = n2 ? String(Math.min(99, n2)) : '';
  if (!hay) return;
  pintarItems($('#alertas-lista'), recorte('alertas', l, LIMITE.alertas).map(filaAlerta), verMas('alertas', l.length, LIMITE.alertas, 'alertas'));
}

/* ================================================================== pulso, fuentes y pie (§4.2, §4.21 y §6.8 de Pro) */
const modoJup = () => (esObj(S.fuentes?.jup) && typeof S.fuentes.jup.modo === 'string' ? S.fuentes.jup.modo : null);
// Por qué los precios van «vía Radar»: Jupiter no responde desde esta red (DNS, bloqueador, red de empresa) o la red
// ya gastó su cupo. Mientras fuente.js no diga cuál (jup.motivo: 'red' o 'cupo'), el texto vale para los dos.
const RESPALDO = {
  red: ['Jupiter no responde desde tu red', 'Este dispositivo no llega a Jupiter (la red o un bloqueador lo impiden)'],
  cupo: ['tu red ya usa el cupo', 'Tu red ya gasta el cupo de Jupiter (por ejemplo, otro Radar en la misma wifi)'],
  ambos: ['Jupiter no responde desde tu red o ya usa su cupo', 'Este dispositivo no recibe precios de Jupiter (sin conexión con Jupiter o cupo agotado en tu red)'],
};
const motivoRespaldo = () => { const m = S.fuentes?.jup?.motivo; return m === 'red' || m === 'cupo' ? m : 'ambos'; };
function pintarPulso() {
  const est = $('#estado');
  const t = ahoraServidor();
  const ed = num(S.tUltPrecio) ? Math.max(0, t - S.tUltPrecio) : null;
  // Tres textos: largo, corto y mínimo. En el teléfono se queda el más largo que quepa entero (nunca «Reconect…»).
  const tres = (l, c, m) => `<span class="v-l">${l}</span><span class="v-c">${c}</span><span class="v-m">${m}</span>`;
  const seg = ed !== null ? `<span class="num">${segundos(ed)}</span>` : '';
  let f = 'gris';
  let h = tres('Conectando…', 'Conectando', '');
  let sinRedC = false;
  switch (S.conexion) {
    case 'vivo': {
      const via = modoJup() === 'respaldo' ? ' · vía Radar' : '';
      if (ed === null) { f = 'gris'; h = tres('Esperando precios', 'Esperando', ''); } else { f = ed <= 30 ? 'vivo' : ed <= 60 ? 'ambar' : 'rojo'; h = tres(`precio hace ${seg}${via}`, `hace ${seg}`, seg); }
      break;
    }
    case 'reconectando': f = 'ambar'; h = tres('Reconectando…', 'Reconectando', seg); break;
    case 'pausa': f = 'gris'; h = tres('En pausa · toca para seguir en vivo', 'En pausa', 'Pausa'); break;
    case 'sin_conexion': f = 'rojo'; h = tres('Sin conexión', 'Sin red', 'Sin red'); sinRedC = true; break;
    case 'copia': {
      f = 'rojo';
      sinRedC = true;
      const hc = num(S.publicado) ? `<span class="num">${horaCR(S.publicado)}</span>` : '';
      h = hc ? tres(`Sin conexión · copia de las ${hc}`, `Copia ${hc}`, hc) : tres('Sin conexión', 'Sin red', 'Sin red');
      break;
    }
    case 'demo': f = ed === null ? 'gris' : ed <= 30 ? 'vivo' : ed <= 60 ? 'ambar' : 'rojo'; h = ed !== null ? tres(`demo · precio hace ${seg}`, `demo · ${seg}`, seg) : tres('demo', 'demo', ''); break;
    default: break;
  }
  if (est.dataset.f !== f) est.dataset.f = f;
  est.classList.toggle('sin-red', sinRedC);
  const hc = $('#hace');
  if (hc.innerHTML !== h) {
    hc.innerHTML = h;
    const l = hc.querySelector('.v-l');
    est.title = `${l ? l.textContent : ''} · toca para ver las fuentes`;
  }
  ajustarPulso();
}
// El texto más largo que quepa sin cortarse (en el teléfono el sitio entre el logo y la lupa es poco).
function ajustarPulso() {
  const hc = $('#hace');
  for (const n of ['l', 'c', 'm']) {
    if (hc.dataset.n !== n) hc.dataset.n = n;
    if (hc.scrollWidth <= hc.clientWidth) break;
  }
}
new ResizeObserver(() => ajustarPulso()).observe($('#cabecera'));
function latido() {
  const est = $('#estado');
  est.classList.remove('latido');
  void est.offsetWidth;
  est.classList.add('latido');
}
// Desplegable del pulso (§6.8 de Pro): nunca un error técnico; un fallo es el punto rojo y «sin datos hace 3 min».
function pintarPop() {
  const F = S.fuentes || {};
  const corre = num(F.ahora) ? Math.max(0, ahoraServidor() - F.ahora) : 0;
  const edadDe = (o) => (esObj(o) && num(o.edad_s) ? o.edad_s + corre : null);
  const fila = (clase, nombre, detalle, derecha) => `<div class="pop-f ${clase}"><i class="punto" aria-hidden="true"></i><span class="pop-n">${esc(nombre)}${detalle ? `<small>${esc(detalle)}</small>` : ''}</span><span class="pop-e num">${esc(derecha)}</span></div>`;
  const pausa = (o) => (esObj(o) && num(o.pausa_s) ? Math.max(0, o.pausa_s - corre) : 0);
  const estado = (o, maxBien) => {
    const e = edadDe(o);
    if (!esObj(o)) return ['gris', 'sin datos'];
    if (pausa(o) > 0) return ['ambar', 'en pausa'];
    if ((num(o.fallos) && o.fallos > 0 && (e === null || e > maxBien)) || e === null) return ['rojo', e === null ? 'sin datos' : `sin datos ${hace(ahoraServidor() - e)}`];
    return [e > maxBien ? 'ambar' : '', hace(ahoraServidor() - e)];
  };
  const out = [];
  const j = esObj(F.jup) ? F.jup : {};
  let cj = '';
  let tj = 'sin datos';
  if (num(S.tUltPrecio)) {
    const e = ahoraServidor() - S.tUltPrecio;
    cj = e <= 30 ? '' : e <= 60 ? 'ambar' : 'rojo';
    tj = e <= 60 ? hace(S.tUltPrecio) : `sin datos ${hace(S.tUltPrecio)}`;
  } else cj = 'gris';
  if (S.conexion === 'pausa') out.push(fila('gris', 'En pausa', 'toca cualquier sitio para seguir en vivo', ''));
  const modo = modoJup();
  if (modo === 'respaldo') {
    const vuelve = num(j.vuelve_s) && j.vuelve_s > 0 ? ` · vuelve a probar en ${segundos(j.vuelve_s)}` : '';
    out.push(fila(cj || 'ambar', 'Jupiter vía Radar', `${RESPALDO[motivoRespaldo()][0]}${vuelve}`, tj));
  } else if (modo === 'sonda') {
    out.push(fila(cj, 'Jupiter', 'probando si vuelve el precio directo', tj));
  } else if (DEMO) {
    out.push(fila(cj, 'Precios · demo', '', tj));
  } else {
    const det = [num(j.cada_s) ? `cada ${M.fmtNum(j.cada_s, 0)} s` : '', num(j.restantes) ? `cupo ${j.restantes}/5` : ''].filter(Boolean).join(' · ');
    out.push(fila(cj, 'Jupiter directo', det, tj));
  }
  const nube = edadDe(F.nube);
  out.push(fila(nube === null ? 'gris' : nube > 120 ? 'ambar' : '', 'Radar (nube)', 'lista, actividad y seguridad', nube === null ? 'sin datos' : hace(ahoraServidor() - nube)));
  const [cd, td] = estado(F.dex, 120);
  out.push(fila(cd, 'DexScreener', 'actividad de las monedas', td));
  const pg = pausa(F.gt);
  if (pg > 0) out.push(fila('ambar', `GeckoTerminal en pausa · ${segundos(pg)}`, 'listas y velas de la ficha', ''));
  else { const [cg, tg] = estado(F.gt, 600); out.push(fila(cg, 'GeckoTerminal', 'listas y velas de la ficha', tg)); }
  const b = esObj(F.bin) ? F.bin : null;
  if (b && num(b.pausa_s) && b.pausa_s > 0) out.push(fila('ambar', `Binance en pausa · ${segundos(b.pausa_s)}`, 'las grandes salen de Radar', ''));
  else if (b && b.activa && num(b.edad_s)) out.push(fila(b.edad_s > 30 ? 'ambar' : '', 'Binance', 'precios de las grandes', hace(ahoraServidor() - b.edad_s)));
  else out.push(fila('gris', 'Binance', 'solo con Cripto a la vista', ''));
  if (MEDIR) {
    let md = null;
    try { md = medidas(); } catch { md = null; }
    if (esObj(md)) {
      const linea = (k) => { const v = md[k]; return esObj(v) && num(v.p50) ? `${k} p50 ${M.fmtNum(v.p50, 1)} s · p90 ${num(v.p90) ? M.fmtNum(v.p90, 1) : RAYA} s` : `${k} sin muestras`; };
      out.push(`<div class="pop-medir num">${['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'].map((k) => `<span>${esc(linea(k))}</span>`).join('')}</div>`);
    }
  }
  pintarHtml($('#pop-fuentes'), out.join(''));
}
// Pro no tiene la revisión de X del PC (§6.5 de la v3): «X (revisión de Claude)» no sale aunque llegue (la demo la trae).
function pintarPie() {
  const t = ahoraServidor();
  const filas = lista(S.fuentesV1).filter((f) => typeof f.nombre === 'string' && !/^X /.test(f.nombre)).map((f) => {
    const ed = num(f.ultimo) ? t - f.ultimo : null;
    let clase = 'ok';
    let titulo = num(ed) ? `actualizada ${hace(f.ultimo)}` : 'sin datos';
    if (String(f.estado || '').startsWith('fallando') || (f.estado && f.estado !== 'ok')) { clase = 'mal'; titulo = num(ed) ? `sin datos ${hace(f.ultimo)}` : 'sin datos'; }
    else if (num(ed) && ed > 600) { clase = 'tarde'; titulo = `actualizada ${hace(f.ultimo)}`; }
    const peso = clase === 'mal' ? 0 : clase === 'tarde' ? 1 : 2;
    return [peso, `<span class="${clase}" title="${esc(titulo)}">${esc(f.nombre)}</span>`];
  });
  filas.sort((a, b) => a[0] - b[0]);
  pintarHtml($('#fuentes'), filas.map((x) => x[1]).join(''));
}

/* ================================================================== pintado general */
function marcarControles() {
  for (const b of $$('#plataforma button, #aj-app button')) b.setAttribute('aria-pressed', String(b.dataset.app === prefs.app));
  const ae = document.activeElement;
  if (ae !== $('#monto')) $('#monto').value = prefs.monto;
  if (ae !== $('#aj-monto')) $('#aj-monto').value = MONTOS_HOJA.includes(prefs.monto) ? '' : prefs.monto;
  $('#ajustes-monto').textContent = montoTxt();
  $('#ajustes-app').textContent = PLAT[prefs.app];
  $('#abrir-ajustes').setAttribute('aria-label', `Ajustes: ${montoTxt()} en ${PLAT[prefs.app]}`);
  pintarHtml($('#aj-montos'), MONTOS_HOJA.map((v) => `<button type="button" data-monto="${v}" aria-pressed="${v === prefs.monto}">$${v}</button>`).join(''));
  $('#sub').textContent = `Con ${montoTxt()} en ${PLAT[prefs.app]}, ya con comisiones`;
}
function pintarTodo(reordenar = true) {
  if (!S.hay) return;
  pintarLapsos();
  pintarTabs();
  pintarMovers(reordenar);
  pintarTabla(reordenar);
  pintarCuantas();
  if (reordenar) S.tOrden = performance.now();
  pintarCinta();
  pintarPump(reordenar);
  pintarCripto();
  pintarTTWO();
  pintarGTA();
  pintarCG();
  pintarAlertas();
  pintarPie();
  marcarControles();
  pintarPulso();
  if (S.ficha) parcharFicha();
  pintarResultados(false);
  informarVisibles();
}
function listaTocada() {
  if (performance.now() - S.tToque < TOQUE_MS) return true;
  for (const sel of ['#movers', '#tabla-filas', '#lista-movil', '#pump-lista']) {
    const el = $(sel);
    if (el.matches(':hover') || el.contains(document.activeElement)) return true;
  }
  return false;
}
// Con cada dato nuevo y con el reloj: solo se parchean las celdas vivas. El orden se rehace como mucho cada 30 s,
// salvo la primera vez que llegan datos en vivo, que se ordena en el acto (si no, durante 30 s se verían monedas en el
// orden de la carga, con veredictos que ya cambiaron).
function pintarVivo(primera = false) {
  if (!S.hay) return;
  const reordenar = primera || (performance.now() - S.tOrden >= ORDEN_MS && !listaTocada());
  pintarTabs();
  pintarMovers(reordenar);
  pintarTabla(reordenar);
  pintarCuantas();
  if (reordenar) S.tOrden = performance.now();
  pintarCinta();
  pintarPump(reordenar);
  pintarCripto();
  pintarGTA();
  pintarAlertas();
  if (S.ficha) parcharFicha();
  pintarResultados(false);
}
function primerOrden() {
  if (S.primerOrden || !S.hay) return false;
  S.primerOrden = true;
  return true;
}
function pintarSinDatos() {
  if (S.hay) return;
  const pasados = S.tError && Date.now() - S.tError > 20000;
  if (pasados) pintarHtml($('#movers'), vacio('No llegan datos de Radar', 'Se reintenta solo.', '<br><button type="button" class="btn" data-reintentar>Reintentar</button>'));
}
// Las monedas a la vista (de arriba abajo) y el resto del filtro, para el orden de los precios directos (§5.2).
function informarVisibles() {
  if (!S.vivo || !S.hay) return;
  const alto = innerHeight;
  const vis = [];
  for (const el of $$('#movers [data-item][data-k], #tabla-filas [data-item][data-k], #lista-movil [data-item][data-k], #pump-lista [data-item][data-k]')) {
    const k = el.dataset.k;
    if (!BASE58.test(k) || vis.includes(k)) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom > 0 && r.top < alto && r.height > 0) vis.push(k);
  }
  const resto = (S.ordenTabla || []).filter((k) => !vis.includes(k));
  const firma = vis.join(',') + '|' + resto.length;
  if (firma === S.visiblesEnv) return;
  S.visiblesEnv = firma;
  try { S.vivo.visibles(vis, resto); } catch { /* fuente.js sin esa parte: no pasa nada */ }
}

/* ================================================================== datos: /api/estado y los eventos de fuente.js (§4.0) */
async function alRonda() {
  if (S.cargando) { S.rondaPend = true; return; }
  S.cargando = true;
  try {
    procesar(await cargarEstado());
  } finally {
    S.cargando = false;
    if (S.rondaPend) { S.rondaPend = false; alRonda(); }
  }
}
function procesar(r) {
  const tipo = r && r.tipo;
  if ((tipo === 'nuevo' || tipo === 'copia') && esObj(r.estado) && Array.isArray(r.estado.candidatos)) {
    aplicarEstado(r.estado);
    S.error = false;
    S.tError = null;
    return;
  }
  if (tipo === 'igual') return;
  S.error = true;
  if (!S.tError) S.tError = Date.now();
  if (!S.hay) pintarSinDatos();   // fuente.js reintenta solo y avisa con «ronda» cuando llega
}
function aplicarEstado(e) {
  const inicial = !S.hay;
  const t = ahoraServidor();
  S.cfg = configDe(e.decision);
  S.cfgVista = S.cfg === M.CONFIG_POR_DEFECTO ? M.CONFIG_POR_DEFECTO : mezclaVista(M.CONFIG_POR_DEFECTO, S.cfg);
  S.publicado = num(e.publicado) ? e.publicado : num(e.generado) ? e.generado : S.publicado;
  const so = e.sol_usd;
  let solCambia = false;
  if (esObj(so) && num(so.p) && so.p > 0) {
    const ts = num(so.t) ? so.t : null;
    if (!S.sol || (ts !== null && (!num(S.sol[1]) || ts > S.sol[1]))) { solCambia = !S.sol || S.sol[0] !== so.p; S.sol = [so.p, ts]; }
    if (num(so.c24)) S.solC24 = so.c24;
  }
  S.mercado = lista(e.mercado);
  S.fechas = esObj(e.fechas) ? e.fechas : {};
  S.radarGta = lista(e.radar_gta);
  S.cg = lista(e.coingecko);
  S.fuentesV1 = lista(e.fuentes);
  if (esObj(e.fuentes_vivo) && !esObj(S.fuentes.nube)) S.fuentes = e.fuentes_vivo;
  S.seguidas = new Set((Array.isArray(e.seguidas) ? e.seguidas : []).filter((s) => typeof s === 'string'));
  pintarAjustesSeguidas();
  mezclarAlertas(e.alertas);

  // Concilia las monedas: en cada campo gana la hora más nueva (las de la ficha y la búsqueda se quedan).
  const cambiadas = new Set();
  const conciliar = (src, fuera) => {
    const out = [];
    const vistos = new Set();
    for (const n of lista(src)) {
      if (typeof n.contrato !== 'string' || vistos.has(n.contrato) || (fuera && S._enLista && S._enLista.has(n.contrato))) continue;
      vistos.add(n.contrato);
      let c = S.porClave.get(n.contrato);
      if (c) {
        for (const k of Object.keys(c)) if (!k.startsWith('_') && !(k in n)) delete c[k];
        for (const [k, v] of Object.entries(n)) if (k !== 'ent') c[k] = v;
        if (mezclarEnt(c._ent, n.ent, c.precio)) cambiadas.add(c);
        sanearPrecio(c);
      } else {
        c = n;
        prepararEnt(c, n.ent);
        cambiadas.add(c);
      }
      nombrar(c);
      c._fuera = fuera;
      c._extra = false;
      c._siL = null;
      // El minigráfico va en % sobre el precio del servidor; con un precio roto no vale.
      c._sparkP = c._ent._nofiable ? null : num(n.ent?.precio) ? n.ent.precio : num(n.precio) ? n.precio : null;
      S.extra.delete(c.contrato);
      out.push(c);
    }
    return out;
  };
  S._enLista = null;
  S.monedas = conciliar(e.candidatos, false);
  S._enLista = new Set(S.monedas.map(clave));
  S.meta = conciliar(e.seguidas_meta, true);
  S.porClave = new Map();
  for (const c of todas()) S.porClave.set(c.contrato, c);
  // La moneda con la ficha abierta sigue disponible aunque salga de la lista.
  if (S.ficha && !S.ficha.cripto && !S.porClave.has(S.ficha.k)) {
    const c = S.ficha.c;
    c._extra = true;
    S.extra.set(c.contrato, c);
    S.porClave.set(c.contrato, c);
  }
  marcarRepetidos();
  for (const c of todas()) leer(c, t, solCambia || cambiadas.has(c));
  if (!num(S.tUltPrecio)) {
    const ts = S.monedas.map((c) => c._ent.t_precio).filter(num);
    if (ts.length) S.tUltPrecio = Math.max(...ts);
  }
  S.hay = true;
  if (inicial) {
    ULTIMO.delete($('#movers'));
    pintarTodo(true);
    trasCargar();
  } else {
    pintarTodo(primerOrden());
  }
  requestAnimationFrame(ajustarAltos);
}
// Los lapsos cortos van a la edad del precio (§3.8): `precios` trae cada 5 s el cambio de 1, 5, 15 y 30 min y de 1 h
// sacado del buffer, que es la primera fuente de esos lapsos (mezclar de ventanas.js). Se ponen en `w` en el acto, sin
// esperar a `ventanas` (cada 60 s): así la cifra de la lista va con el precio que se ve al lado, y la cabecera de la
// ficha y su tabla «Lapsos» dicen lo mismo. Una moneda más joven que el lapso no cambia (regla 4 de §3.5).
function lapsosDelBuffer(c, cambios, t) {
  let w = null;
  for (const [l, x] of Object.entries(cambios)) {
    if (!num(x) || x <= -100 || masJoven(c, l)) continue;
    const b = wDe(c, l);
    if (b && b.p === x && !b.motivo) continue;
    w = w || { ...(esObj(c.w) ? c.w : {}) };
    w[l] = { ...(b || { f: 'buf', a: 'token', t: num(t) ? t : null, aprox: [] }), p: x, ini: false, motivo: null, faltan: null };
  }
  if (w) { c.w = w; c._siL = null; }
}
function alPrecios(d) {
  if (!esObj(d)) return;
  let maxT = null;
  for (const v of Object.values(esObj(d.m) ? d.m : {})) if (Array.isArray(v) && num(v[1])) maxT = maxT === null ? v[1] : Math.max(maxT, v[1]);
  if (maxT !== null) S.tUltPrecio = maxT;
  latido();
  pintarPulso();
  if (!S.hay) return;
  const t = ahoraServidor();
  const sucias = new Set();
  if (Array.isArray(d.sol) && num(d.sol[0]) && d.sol[0] > 0) {
    if (!S.sol || d.sol[0] !== S.sol[0]) for (const c of todas()) sucias.add(c);
    S.sol = [d.sol[0], num(d.sol[1]) ? d.sol[1] : null];
  }
  for (const [k, v] of Object.entries(esObj(d.m) ? d.m : {})) {
    const c = S.porClave.get(k);
    if (!c || !Array.isArray(v)) continue;
    const [p, tp, , c5, c1, cm1, cm15, cm30] = v;
    if (!num(p) || p <= 0 || !num(tp) || (num(c._ent.t_precio) && tp <= c._ent.t_precio)) continue;
    const e = c._ent;
    if (!fiableVs(p, c.precio)) {
      if (!e._nofiable) { e._nofiable = true; sanearPrecio(c); sucias.add(c); }
      continue;
    }
    e._nofiable = false;
    e.precio = p;
    e.t_precio = tp;
    if (num(c5)) { e.c_m5 = c5; if (c5 > -100) e.hist.m5 = p / (1 + c5 / 100); }
    if (num(c1)) { e.c_h1 = c1; if (c1 > -100) e.hist.h1 = p / (1 + c1 / 100); }
    lapsosDelBuffer(c, { m1: cm1, m5: c5, m15: cm15, m30: cm30, h1: c1 }, tp);
    sucias.add(c);
  }
  for (const c of sucias) leer(c, t, true);
  pintarVivo(sucias.size > 0 && primerOrden());
}
function alActividad(d) {
  if (!esObj(d) || !S.hay) return;
  const t = ahoraServidor();
  let alguna = false;
  for (const [k, ent] of Object.entries(esObj(d.m) ? d.m : {})) {
    const c = S.porClave.get(k);
    if (!c || !esObj(ent)) continue;
    if (mezclarEnt(c._ent, ent, c.precio)) { sanearPrecio(c); leer(c, t, true); alguna = true; }
  }
  if (alguna) pintarVivo();
}
// `ventanas`: el `w` de cada moneda, ya mezclado por fuente.js (lista, buffer, pool, velas…).
function alVentanas(d) {
  if (!esObj(d) || !esObj(d.m) || !S.hay) return;
  let alguna = false;
  for (const [k, w] of Object.entries(d.m)) {
    const c = S.porClave.get(k);
    if (!c || !esObj(w)) continue;
    c.w = w;
    c._siL = null;
    alguna = true;
  }
  if (alguna) pintarVivo();
}
function alAlerta(a) {
  if (!esObj(a) || !mezclarAlertas([a])) return;
  pintarAlertas();
  const c = typeof a.activo === 'string' ? S.porClave.get(a.activo) : null;
  if (a.nivel === 'riesgo') avisarAlerta(a, c);   // fuente.js ya deja como mucho uno por moneda cada 30 min
  else if (a.tipo === 'seguida' && c && c._ver === 'si' && c._sal && c._sal.veredicto === 'si') {
    if (puedeAvisar(c.contrato)) avisarSi(c);   // solo si el veredicto de esta página también es Sí
  }
}
function alFuentes(d) {
  if (!esObj(d)) return;
  S.fuentes = d;
  if (!$('#pop-fuentes').hidden) pintarPop();
  pintarAjustesDatos();
}
function alConexion(c) {
  const antes = S.conexion;
  S.conexion = c;
  pintarPulso();
  const anuncio = $('#anuncio-conexion');
  if (antes === 'vivo' && c !== 'vivo') anuncio.textContent = sinRed(c) ? 'Sin conexión' : c === 'pausa' ? 'En pausa: toca para seguir en vivo' : 'Reconectando';
  else if (antes !== 'vivo' && c === 'vivo' && antes !== 'conectando') anuncio.textContent = 'Conectado de nuevo';
  if (!sinRed(c) && c !== 'pausa' && S.ficha && S.ficha.parada) { S.ficha.parada = false; programarPedido(0); }
}
/* ---------- grandes (cripto.js) ---------- */
function alMetaCripto(monedas) {
  if (!Array.isArray(monedas)) return;
  S.cr.meta = monedas.filter((g) => esObj(g) && typeof g.id === 'string' && /^[A-Z0-9]{2,10}$/.test(g.id));
  pintarCripto();
  pintarCinta();
  if (S.ficha && S.ficha.cripto) parcharFicha();
}
function alPreciosCripto(d) {
  if (!esObj(d) || !esObj(d.m)) return;
  for (const [id, v] of Object.entries(d.m)) {
    if (!Array.isArray(v) || !num(v[0]) || v[0] <= 0) continue;
    const ya = S.cr.precios.get(id);
    if (!ya || !num(ya[1]) || !num(v[1]) || v[1] >= ya[1]) S.cr.precios.set(id, v);
  }
  pintarCripto();
  pintarCinta();
  if (S.ficha && S.ficha.cripto) parcharFicha();
}
function alVentanasCripto(d) {
  if (!esObj(d) || !esObj(d.m)) return;
  for (const [id, w] of Object.entries(d.m)) {
    if (!esObj(w)) continue;
    S.cr.w.set(id, { ...(S.cr.w.get(id) || {}), ...w });
  }
  pintarCripto();
  pintarCinta();
  if (S.ficha && S.ficha.cripto) parcharFicha();
}
// Binance solo se pide con la vista Cripto a la vista (o la ficha de una grande abierta), nunca en la demo.
function verCripto() {
  const on = esMovil() ? document.body.dataset.vista === 'cripto' : S.cr.visible;
  if (S.cr.con) S.cr.con.visible(on && !document.hidden);
}

/* ================================================================== ficha (§4.23 y §6.4 de Pro) */
const dlg = $('#ficha');
function abrirFicha(k, { origen = null } = {}) {
  const c = S.porClave.get(k);
  if (!c) { if (BASE58.test(k)) abrirContrato(k, origen); return; }
  const misma = S.ficha && !S.ficha.cripto && S.ficha.k === k;
  if (!misma) {
    cerrarPedido();
    S.ficha = { k, c, mov: 50, porque: false, datos: null, tRec: 0, pedido: null, timer: 0, reintentos: 0, parada: false, origen: origen || document.activeElement, empujado: S.ficha ? S.ficha.empujado : false, velas1: null, velas15: null, tVelas1: 0, tVelas15: 0, mas: false, tabla: false, trades: false };
  }
  pintarFicha(true);
  mostrarDialogo('#ficha=' + encodeURIComponent(k));
  avisarFoco();
  programarPedido(ESPERA_FICHA_MS);
}
function abrirCripto(id, origen = null) {
  if (!grande(id)) return;
  cerrarPedido();
  S.ficha = { k: 'cripto:' + id, cripto: id, origen: origen || document.activeElement, empujado: S.ficha ? S.ficha.empujado : false, velas: null, tVelas: 0, resVelas: '', timer: 0 };
  if (S.cr.con) S.cr.con.ficha(id);
  pintarFicha(true);
  mostrarDialogo('#cripto=' + id);
  if (S.vivo) S.vivo.foco(null);
  pedirVelasCripto(true);
}
function mostrarDialogo(hash) {
  if (!dlg.open) {
    try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); }
    if (hayAvisos()) capaAvisos(true);   // los avisos que ya se ven pasan dentro de la ficha (si no, no se pueden tocar)
    dlg.scrollTop = 0;
    const x = dlg.querySelector('.cerrar');
    if (x) x.focus({ preventScroll: true });
  }
  if (location.hash !== hash) {
    if (esMovil() && !S.ficha.empujado) { history.pushState({ ficha: 1 }, '', hash); S.ficha.empujado = true; }
    else history.replaceState(history.state, '', hash);
  }
}
function cerrarPedido() {
  const f = S.ficha;
  if (!f) return;
  clearTimeout(f.timer);
  if (f.pedido) f.pedido.abort();
}
// fuente.js sabe qué moneda tiene la ficha, si la tabla de lapsos se ve y si se pidieron las operaciones de 1 min.
function avisarFoco() {
  const f = S.ficha;
  if (!S.vivo) return;
  if (!f || f.cripto) { S.vivo.foco(null); return; }
  S.vivo.foco(f.k, { tabla: f.tabla, trades: f.trades, velas15: LARGOS.has(prefs.lapso) });
}
dlg.addEventListener('close', () => {
  const f = S.ficha;
  cerrarPedido();
  S.ficha = null;
  if (S.vivo) S.vivo.foco(null);
  if (S.cr.con) S.cr.con.ficha(null);
  if (f && f.c && f.c._extra) { S.extra.delete(f.c.contrato); S.porClave.delete(f.c.contrato); }
  if (/^#(ficha|cripto)=/.test(location.hash)) {
    if (f && f.empujado && !S.porPopstate) history.back();
    else history.replaceState(null, '', location.pathname + location.search + (esMovil() ? '#' + document.body.dataset.vista : ''));
  }
  const o = f && f.origen;
  if (o && o.isConnected && typeof o.focus === 'function') o.focus({ preventScroll: true });
});
// Navegadores sin closedby: tocar fuera también cierra.
if (!('closedBy' in HTMLDialogElement.prototype)) {
  for (const d of [dlg, $('#ajustes')]) {
    const fuera = (e) => { const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
    let pulso = false;
    // Un toque en un aviso (que va dentro del diálogo mientras está abierto) no cierra el diálogo.
    d.addEventListener('pointerdown', (e) => { pulso = fuera(e) && !(e.target instanceof Element && e.target.closest('#avisos')); });
    d.addEventListener('pointerup', (e) => { if (pulso && fuera(e)) d.close(); });
  }
}
// La tabla de lapsos pide a fuente.js las velas de 15 min solo mientras se ve (§5.2).
const ioLapsos = new IntersectionObserver((entradas) => {
  const f = S.ficha;
  if (!f || f.cripto) return;
  const ve = entradas.some((e) => e.isIntersecting);
  if (ve !== f.tabla) { f.tabla = ve; avisarFoco(); }
}, { root: dlg });
function pintarFicha(nueva = false) {
  const f = S.ficha;
  if (!f) return;
  if (nueva) {
    for (const id of ['#f-cuerpo', '#f-acc', '#f-cab']) { $(id).innerHTML = ''; ULTIMO.delete($(id)); }
    dlg.classList.toggle('f-cripto', !!f.cripto);
    ioLapsos.disconnect();
  }
  if (f.cripto) { pintarFichaCripto(f); return; }
  const c = f.c;
  const cab = cabFicha(c);
  const cont = $('#f-cab');
  if (cont.firstElementChild && cont.firstElementChild.dataset.k === f.k) parchear(cont.firstElementChild, cab);
  else { cont.innerHTML = cab; aplicarEstilos(cont); ULTIMO.set(cont.firstElementChild, { html: cab, esq: null }); }
  const bloques = [
    ['ver', bloqueVeredicto(c)],
    ['si', ''],
    ['lap', bloqueLapsos(c)],
    ['graf', bloqueGrafico(c)],
    ['act', bloqueActividad(c)],
    ['seg', bloqueSeguridad(c)],
    ['red', bloqueRedes(c)],
    ['dat', bloqueDatos(c)],
  ];
  const cuerpo = $('#f-cuerpo');
  if (cuerpo.children.length !== bloques.length || nueva) {
    cuerpo.innerHTML = bloques.map(([b]) => `<section class="f-sec" data-b="${b}"></section>`).join('');
    ioLapsos.observe(cuerpo.querySelector('[data-b="lap"]'));
  }
  for (const [b, h] of bloques) {
    const el = cuerpo.querySelector(`[data-b="${b}"]`);
    if (b === 'si') { pintarBloqueSi(el, c); continue; }
    pintarHtml(el, h);
  }
  pintarHtml($('#f-acc'), barraFicha(c));
}
const parcharFicha = () => pintarFicha(false);
// Cabecera de dos filas: el lapso elegido y 5 min (o 1 h si el lapso es 5 min), con el precio en vivo.
function cabFicha(c) {
  const k = esc(clave(c));
  const fase = FASE[c._ent.fase];
  const sub = [c.nombre && c.nombre !== c.simbolo ? c.nombre : '', edadH(c) != null ? edad(edadH(c)) + ' de vida' : '', fase || ''].filter(Boolean).join(' · ');
  const e = c._ent;
  const otro = prefs.lapso === 'm5' ? 'h1' : 'm5';
  const trozo = (l) => { const tc = textoCambio(c, l); return `<span class="${tc.k}"${tc.t ? ` title="${esc(tc.t)}"` : ''}>${tc.h}</span> en ${LAPSO[l].corto}`; };
  return `<div class="f-cab-in" data-item data-k="${k}">
    <div class="f-f1">${logo(c)}<div class="f-nom"><div class="f-tk"><h3 id="f-titulo">${esc(c.simbolo)}</h3>${dupTxt(c)}${botonX(c)}${botonEstrella(c)}</div><div class="f-sub" data-c="sub" title="${esc(sub)}">${esc(sub)}</div></div>
      <button class="cerrar" type="button" data-cerrar aria-label="Cerrar ficha"><svg aria-hidden="true" focusable="false"><use href="#i-cerrar"/></svg></button></div>
    <div class="f-f2">${precioVivo(c, '$', 'p', ' f-p')}<span class="f-cam num" data-c="cam">${trozo(prefs.lapso)} · ${trozo(otro)}</span><span class="f-hace" data-c="hace">${num(e.t_precio) ? 'precio ' + hace(e.t_precio) : 'sin precio reciente'}${modoJup() === 'respaldo' ? ' · vía Radar' : ''}</span></div>
  </div>`;
}
function bloqueVeredicto(c) {
  const s = salMostrada(c);
  const v = c._ver;
  const m = prefs.monto;
  const [k, , grande_] = verDe(c);
  // La cifra de «Le falta» ya está en la rejilla de abajo («Para no perder» o «Monto máximo sensato»).
  let linea = lineaVer(c, 'ficha', true);
  let frase = comprobando(c) ? 'Llegaron datos nuevos y el veredicto se está confirmando: vuelve en unos segundos.' : VER_FRASE[v] || VER_FRASE['?'];
  if (v === 'espera' && num(s.faltan) && s.faltan > 1) {
    const l = faltasDe(c);
    frase = l.length === s.faltan ? `Le faltan ${s.faltan} cosas: ${enumerar(l)}. ${frase}` : `Le faltan ${s.faltan} de las 9 condiciones del sí. ${frase}`;
  }
  if (c._fuera) { linea = 'Ya no está en la lista de Radar'; frase = 'Sus datos pueden ir con retraso.'; }
  // El aviso legal va siempre bajo el veredicto (§6.4 de Pro).
  let h = `<h4>¿Le meto?<span class="t3">con ${esc(montoTxt())} en ${PLAT[prefs.app]}</span></h4>
    <div class="veredicto"><span class="ver ${k}">${grande_}</span><span class="t2">${esc(linea)}</span></div><p class="nota legal cerca">${AVISO_LEGAL}.</p><p class="nota cerca">${esc(frase)}</p>`;
  // Regla 2: las cifras de abajo van con FOMO, que es donde sí se opera (y se dice).
  const q = cifras(c);
  if (enFomo(c)) h += '<p class="nota">Las cifras de abajo son con FOMO, donde sí se opera.</p>';
  const cot = S.ficha && S.ficha.datos && esObj(S.ficha.datos.cot) ? S.ficha.datos.cot : null;
  if (cot && num(cot.m) && cot.m !== m && cot.app === prefs.app) h += `<p class="nota">La cotización real se hizo con ${esc(montoTxt(cot.m))}, el monto estándar más cercano al tuyo.</p>`;
  const nivel = s.riesgo && s.riesgo.nivel;
  if (num(q.E) || num(q.Mmax) || num(q.costo_usd) || nivel) {
    const pasa = num(q.Mmax) && m > q.Mmax;
    const rcl = nivel === 'Alto' ? 'warn' : nivel === 'Muy alto' ? 'dn' : '';
    const items = s.riesgo && Array.isArray(s.riesgo.items) ? s.riesgo.items.filter((x) => typeof x === 'string') : [];
    h += `<div class="grid2 mt">
      <div><span>Para no perder, que suba</span><b class="${num(q.E) && q.E > 0.05 ? 'warn' : ''}">${num(q.E) ? pct(q.E * 100) : RAYA}</b></div>
      <div><span>Monto máximo sensato</span><b class="${pasa ? 'warn' : ''}">${num(q.Mmax) ? M.fmtUsd(q.Mmax) : RAYA}${pasa ? ' <span class="txt">· tu monto lo pasa</span>' : ''}</b></div>
      <div><span>Comprar y vender cuesta</span><b>${num(q.costo_usd) ? dinero(-q.costo_usd, true) : RAYA}${num(q.costo_usd) ? ` <span class="t3">(${M.fmtNum(q.costo_usd / m * 100, 1)}${NB}%)</span>` : ''}</b></div>
      <div><span>Riesgo de estafa</span><b class="txt ${rcl}">${esc(nivel || RAYA)}</b>${items.length ? `<button type="button" class="ver-porque" data-porque aria-expanded="${S.ficha.porque}">${S.ficha.porque ? 'Ocultar' : 'Ver por qué'}</button>` : ''}</div>
      ${S.ficha.porque && items.length ? `<div class="porque"><ul class="lista en-contra">${items.map((t) => `<li>${esc(cap(t))}</li>`).join('')}</ul></div>` : ''}
    </div>`;
  }
  const fr = [];
  if (num(q.p_ganar?.h1)) fr.push(`<li><b>${M.fmtProb(q.p_ganar.h1)} de 100</b> veces, a la hora estás arriba.</li>`);
  if (num(q.p95?.h1)) fr.push(q.p95.h1 > 0 ? `<li>1 de cada 20 veces ganas más de <b class="up">${M.fmtUsd(q.p95.h1)}</b> en 1${NB}h.</li>` : `<li>Ni 1 de cada 20 veces recuperas en 1${NB}h.</li>`);
  if (num(q.p5?.h1)) fr.push(q.p5.h1 < 0 ? `<li>1 de cada 20 veces pierdes más de <b class="dn">${M.fmtUsd(-q.p5.h1)}</b> en 1${NB}h, sin contar estafas.</li>` : `<li>Ni 1 de cada 20 veces pierdes en 1${NB}h, sin contar estafas.</li>`);
  if (fr.length) h += `<ul class="frases">${fr.join('')}</ul>`;
  const mot = Array.isArray(s.motivos) ? s.motivos : [];
  const rie = Array.isArray(s.riesgos) ? s.riesgos : [];
  h += `<div class="dos-listas"><div><h5>A favor</h5>${mot.length ? `<ul class="lista a-favor">${mot.map((t) => `<li>${esc(cap(t))}</li>`).join('')}</ul>` : '<p class="t3">Nada destacable</p>'}</div>
    <div><h5>En contra</h5>${rie.length ? `<ul class="lista en-contra">${rie.map((t) => `<li>${esc(cap(t))}</li>`).join('')}</ul>` : '<p class="t3">Nada destacable; una memecoin siempre puede caer a cero</p>'}</div></div>`;
  return h;
}
// «Si hubieras metido»: 5 min, 1 h, 6 h y 24 h, y una 5.ª casilla con el lapso elegido si no es uno de esos (§6.4).
function res4(c) {
  const m = prefs.monto;
  const ls = BASE4.map((l) => l.id);
  if (!LAPSO[prefs.lapso].campo) ls.push(prefs.lapso);
  return ls.map((id) => {
    const l = LAPSO[id];
    const g = dineroLapso(c, id);
    const sel = id === prefs.lapso ? ' class="sel"' : '';
    if (!num(g)) {
      const sd = sinDinero(c, id);
      return `<div${sel}><span>Hace ${l.corto}</span><strong class="${sd.k}" title="${esc(sd.t)}">${sd.h}</strong><em>${sd.e}</em></div>`;
    }
    const ap = aprox(c, id);
    return `<div${sel}><span>Hace ${l.corto}</span><strong class="${cls(g)}"${ap ? ` title="${esc(cap(ap))}"` : ''}>${dinero(g, true)}</strong><em>${g >= 0 ? 'ganabas' : 'perdías'} · ${ap ? APROX + NB : ''}${pct(cambio(c, id))}</em><em>tendrías ${dinero(m + g)}</em></div>`;
  }).join('');
}
function textoMov(c) {
  const s = cifras(c);
  const m = prefs.monto;
  const mov = S.ficha.mov;
  const v = num(s.X) ? M.valorFinal(m, 1 + mov / 100, s.X, s.phi, appCifras(c), S.sol ? S.sol[0] : null, S.cfg) : null;
  if (!num(v)) return 'Sin liquidez medible para calcularlo.';
  const g = v - m;
  return `Si se mueve <b>${pct(mov)}</b>: te quedan <b>${dinero(v)}</b> (<b class="${cls(g)}">${dinero(g, true)}</b>)`;
}
function pintarBloqueSi(el, c) {
  const m = prefs.monto;
  const ae = document.activeElement;
  const cinco = !LAPSO[prefs.lapso].campo;
  const controles = `<h4>Si hubieras metido<span class="t3">con todas las comisiones de ${PLAT[appCifras(c)]}</span></h4>
    <div class="montos" role="group" aria-label="Monto">${MONTOS_FICHA.map((v) => `<button type="button" data-monto="${v}" aria-pressed="${v === m}">$${v}</button>`).join('')}
      <label class="campo"><span>Otro</span><input id="f-monto" type="number" min="1" max="100000" step="1" inputmode="decimal" value="${m}" aria-label="Otro monto en dólares"></label></div>
    <div class="res4${cinco ? ' res5' : ''}" id="f-res"></div>
    <div class="rango"><input id="f-mov" type="range" min="-90" max="500" step="5" value="${S.ficha.mov}" aria-label="Cuánto se mueve el precio" aria-describedby="f-mov-texto"><span id="f-mov-texto"></span></div>`;
  if (!el.querySelector('#f-res')) { el.innerHTML = controles; ULTIMO.set(el, { html: controles }); }
  else if (ae !== $('#f-monto') && ae !== $('#f-mov') && ULTIMO.get(el)?.html !== controles) {
    const foco = el.contains(ae) ? recordarFoco() : null;
    el.innerHTML = controles;
    ULTIMO.set(el, { html: controles });
    if (foco) devolverFoco(foco);
  } else {
    for (const b of $$('.montos button', el)) b.setAttribute('aria-pressed', String(Number(b.dataset.monto) === m));
  }
  $('#f-res').classList.toggle('res5', cinco);
  pintarHtml($('#f-res'), res4(c));
  pintarHtml($('#f-mov-texto'), textoMov(c));
}
/* ---------- Lapsos (§6.4 de Pro): 10 filas × métricas ---------- */
const COLS_LAPSOS = [
  ['p', 'Precio', ''], ['vol', 'Volumen', ''], ['pc', '% compras', ''], ['cv', 'Compras / ventas', 'c-mas'],
  ['bil', 'Billeteras', 'c-mas'], ['net', 'Netos', 'c-mas'], ['hold', 'Holders', 'c-mas c-mas2'],
  ['liq', 'Liquidez', 'c-mas c-mas2'], ['org', 'Orgánicos', 'c-mas c-mas2'], ['f', 'Fuente', 'c-mas'],
];
function celdaLapso(c, l, col, b) {
  const ent = (v) => (num(v) ? M.fmtEnt(v) : RAYA);
  const vacia = (t) => `<td class="${col[2]} t3"${t ? ` title="${esc(t)}" aria-label="${esc(`${RAYA}: ${t}`)}"` : ''}>${RAYA}</td>`;
  // En la columna Precio, el porqué va también escrito bajo el «—» (en el teléfono no se puede pasar por encima).
  const sinPrecio = (t) => `<td class="t3 mot" title="${esc(t)}">${RAYA}<small>${esc(t)}</small></td>`;
  const ap = b && Array.isArray(b.aprox) ? b.aprox : [];
  const casi = (k) => (ap.includes(k) ? APROX + NB : '');
  switch (col[0]) {
    case 'p': {
      // 5m, 1h, 6h y 24h: la cifra de la cabecera y de la lista (la del ent, que se renueva con cada precio).
      if (LAPSO[l].campo && !masJoven(c, l) && num(cambio(c, l))) {
        const v = cambio(c, l);
        const apx = aprox(c, l);
        return `<td class="${cls(v)}"${apx ? ` title="${esc(cap(apx))}"` : ''}>${apx ? APROX + NB : ''}${pct(v)}</td>`;
      }
      if (!b || !num(b.p)) {
        if (l === 'm1' && !S.ficha.trades && (!b || b.motivo !== 'no_existia')) return `<td><button type="button" class="lnk-btn" data-trades>toca para cargar</button></td>`;
        return sinPrecio(cap(motivo(c, l)));
      }
      if (b.ini) return `<td class="${cls(b.p)}" title="Desde que nació">${pct(b.p)} <span class="t3">desde que nació</span></td>`;
      const t = num(b.desde) && ap.includes('p') ? ` title="≈ desde hace ${esc(duracion(ahoraServidor() - b.desde))}"` : '';
      return `<td class="${cls(b.p)}"${t}>${casi('p')}${pct(b.p)}</td>`;
    }
    case 'vol': return b && num(b.vol) ? `<td class="${col[2]}">${casi('vol')}${compacto(b.vol)}</td>` : vacia('');
    case 'cv': return b && (num(b.nc) || num(b.nv)) ? `<td class="${col[2]}">${casi('nc') || casi('nv')}${ent(b.nc)} / ${ent(b.nv)}</td>` : vacia('');
    case 'pc': return b && num(b.pc) ? `<td class="${col[2]}" title="${b.pc_base === 'ops' ? 'por número de operaciones' : 'por volumen'}">${casi('pc')}${M.fmtNum(b.pc, 0)}${NB}%</td>` : vacia('');
    case 'bil': return b && num(b.bil) ? `<td class="${col[2]}">${casi('bil')}${ent(b.bil)}</td>` : vacia('');
    case 'net': return b && num(b.net) ? `<td class="${col[2]} ${cls(b.net)}">${casi('net')}${ent(b.net)}</td>` : vacia('');
    case 'hold': return b && num(b.hold) ? `<td class="${col[2]} ${cls(b.hold)}">${pct(b.hold)}</td>` : vacia('');
    case 'liq': return b && num(b.liq) ? `<td class="${col[2]} ${cls(b.liq)}">${pct(b.liq)}</td>` : vacia('');
    case 'org': return b && (num(b.org) || num(b.vco)) ? `<td class="${col[2]}">${ent(b.org)} · ${compacto(b.vco)}</td>` : vacia('');
    case 'f': {
      if (!b || !b.f) return vacia('');
      const aproxF = ap.length || b.a === 'pool';
      const tit = b.a === 'pool' ? 'aproximado: un solo pool' : b.f === 'jsum' ? 'aproximado: suma de ventanas de Jupiter' : ap.length ? 'aproximado' : '';
      return `<td class="${col[2]} txt"${tit ? ` title="${esc(tit)}"` : ''}>${aproxF ? APROX + NB : ''}${esc(FUENTE_W[b.f] || b.f)}${num(b.t) ? ` <span class="t3">${esc(hace(b.t))}</span>` : ''}</td>`;
    }
    default: return vacia('');
  }
}
function bloqueLapsos(c) {
  const f = S.ficha;
  const filas = LAPSOS.map((l) => {
    const b = wDe(c, l.id);
    const sel = l.id === prefs.lapso;
    return `<tr${sel ? ' class="sel" aria-current="true"' : ''}><th scope="row"><button type="button" class="lnk-btn" data-lapso="${l.id}" aria-label="Elegir ${l.corto.replace(NB, ' ')}">${l.chip}</button></th>${COLS_LAPSOS.map((col) => celdaLapso(c, l.id, col, b)).join('')}</tr>`;
  }).join('');
  return `<h4>Lapsos<span class="t3">el elegido va resaltado</span></h4>
    <div class="t-lapsos-caja"><table class="t-lapsos num${f.mas ? ' abierta' : ''}"><thead><tr><th scope="col">Lapso</th>${COLS_LAPSOS.map((col) => `<th scope="col" class="${col[2]}">${col[1]}</th>`).join('')}</tr></thead><tbody>${filas}</tbody></table></div>
    <button type="button" class="lnk-btn mas-lapsos" data-mas-lapsos aria-expanded="${f.mas}">${f.mas ? 'Menos' : 'Más'}</button>
    <p class="nota">«≈» es aproximado (un solo pool o la suma de ventanas de Jupiter). Bajo cada «—» del precio va el porqué.</p>`;
}
/* ---------- Gráfico: el rango sigue al lapso (§6.4 de Pro) ---------- */
function reducirPorHora(vs) {
  const m = new Map();
  for (const p of vs) m.set(Math.floor(p[0] / 3600), p);
  return [...m.values()].sort((a, b) => a[0] - b[0]);
}
// → {pts: [[fx, precio]], origen, rango (s)} | null. ≤ 1 h: la última hora (velas de 1 min o el buffer de Radar);
// 4 h a 7 d: velas de 15 min (7 d, un cierre por hora: 168 puntos).
function puntosVelas(vs, rango) {
  const v = (Array.isArray(vs) ? vs : []).filter((p) => Array.isArray(p) && num(p[0]) && num(p[4]) && p[4] > 0);
  if (v.length < 3) return null;
  const tFin = v[v.length - 1][0];
  const pts = v.filter((p) => tFin - p[0] <= rango).map((p) => [Math.max(0, 1 - (tFin - p[0]) / rango), p[4]]);
  return pts.length >= 3 ? pts : null;
}
function puntosGrafico(c) {
  const f = S.ficha;
  const l = prefs.lapso;
  if (LARGOS.has(l)) {
    const rango = LAPSO[l].h * 3600;
    const v15 = f.velas15 && Array.isArray(f.velas15.puntos) ? f.velas15.puntos : null;
    const pts = v15 ? puntosVelas(l === 'd7' ? reducirPorHora(v15) : v15, rango) : null;
    if (pts) return { pts, rango, origen: `velas de 15 min · GeckoTerminal${num(f.velas15.t) ? ' · ' + hace(f.velas15.t) : ''}` };
    return null;
  }
  const rango = 3600;
  const v1 = f.velas1 && Array.isArray(f.velas1.puntos) ? f.velas1.puntos : null;
  const pts = v1 ? puntosVelas(v1, rango) : null;
  if (pts) return { pts, rango, origen: `velas de 1 min · GeckoTerminal${num(f.velas1.t) ? ' · ' + hace(f.velas1.t) : ''}` };
  const sp = c.spark;
  const ref = num(c._sparkP) ? c._sparkP : c._ent.precio;
  if (esObj(sp) && Array.isArray(sp.p) && num(ref) && ref > 0 && !c._ent._nofiable) {
    const paso = num(sp.paso) && sp.paso > 0 ? sp.paso : 150;
    const n = sp.p.length;
    const out = [];
    sp.p.forEach((v, i) => { if (num(v)) out.push([Math.max(0, 1 - ((n - 1 - i) * paso) / rango), ref * (1 + v / 100)]); });
    if (out.length >= 3) return { pts: out, rango, origen: 'precios de Radar' };
  }
  return null;
}
const tituloGrafico = (l) => (!LARGOS.has(l) ? 'Última hora' : l === 'd7' ? 'Últimos 7 días' : `Últimas ${LAPSO[l].corto}`);
// «8 min», «1,5 h», «3,5 d»: lo que cubre un trozo del gráfico.
function lapsoTxt(s) {
  if (s >= 2 * 86400) { const d = s / 86400; return `${Number.isInteger(d) ? d : M.fmtNum(d, 1)}${NB}d`; }
  if (s >= 3600) { const h = s / 3600; return `${Number.isInteger(h) ? h : M.fmtNum(h, 1)}${NB}h`; }
  return `${Math.max(1, Math.round(s / 60))}${NB}min`;
}
const haceRango = (s) => `hace ${lapsoTxt(s)}`;
// Gráfico SVG (§4.23.2): verde si sube y rojo si baja, máx. y mín. encima, raya punteada en el precio del inicio del
// lapso y eje de horas, de «hace {rango}» a «ahora», a la misma escala que el trazo. `cifra`: {p, joven}, la cifra de
// la cabecera para ese lapso (una sola cifra para lo mismo) y si la moneda es más joven que el lapso.
// Si la serie no llega al inicio del lapso (moneda joven o historial corto), la raya es su primer precio y nunca se
// rotula «en {lapso}» con los extremos del trazo: va la cifra del lapso (si se sabe), «desde que nació» (la de la
// tabla «Lapsos») o lo que de verdad cubre el gráfico («+5,3 % en 8 min»).
function dibujarGrafico(g, l, cifra, titulo, sinVelas = false) {
  const tit = `<h4>${esc(titulo)}</h4>`;
  if (!g) return `${tit}<p class="t3">${!LARGOS.has(l) ? 'Sin historial de la última hora.' : sinVelas ? 'Sin velas de este lapso para esta moneda.' : 'El gráfico de este lapso llega en unos segundos.'}</p>`;
  const { pts, origen, rango } = g;
  const W = 600;
  const H = 128;
  let min = Infinity;
  let max = -Infinity;
  for (const [, v] of pts) { if (v < min) min = v; if (v > max) max = v; }
  const r = max - min;
  const y = (v) => (r > 0 ? 14 + (H - 28) * (1 - (v - min) / r) : H / 2);
  const linea = pts.map(([fx, v], i) => `${i ? 'L' : 'M'}${(fx * W).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const n = pts.length;
  const x0 = (pts[0][0] * W).toFixed(1);
  const x1 = (pts[n - 1][0] * W).toFixed(1);
  const area = `${linea}L${x1} ${H}L${x0} ${H}Z`;
  const fin = pts[n - 1][1];
  const cubre = (1 - pts[0][0]) * rango;
  const paso = n > 1 ? ((pts[n - 1][0] - pts[0][0]) * rango) / (n - 1) : 0;
  const desdeS = Math.min(rango, LAPSO[l].h * 3600);
  const p = cifra && num(cifra.p) ? cifra.p : null;
  const joven = !!(cifra && cifra.joven);
  // ¿La serie llega al inicio del lapso? Con un paso de margen: la primera vela abre a esa hora.
  const llega = !joven && cubre + Math.max(60, paso) >= desdeS;
  let fxRef;
  let ini;
  let raya;
  let ch;
  let enTxt;
  if (llega) {
    fxRef = 1 - desdeS / rango;
    ini = (pts.find(([fx]) => fx >= fxRef - 1e-9) || pts[0])[1];
    raya = `La raya punteada es el precio de ${haceRango(desdeS)}.`;
    ch = p ?? (fin / ini - 1) * 100;
    enTxt = `en ${LAPSO[l].corto}`;
  } else {
    fxRef = pts[0][0];
    ini = pts[0][1];
    raya = `La raya punteada es el primer precio, de ${haceRango(cubre)}.`;
    if (joven) { ch = p; enTxt = p === null ? `no existía hace ${LAPSO[l].corto}` : 'desde que nació'; }
    else if (p !== null) { ch = p; enTxt = `en ${LAPSO[l].corto}`; }
    else { ch = (fin / ini - 1) * 100; enTxt = `en ${lapsoTxt(cubre)}`; }
  }
  const cifraTxt = ch === null ? enTxt : `${pct(ch)} ${enTxt}`;
  // El color es el de la cifra que se escribe debajo (y en la cabecera): nunca dos señales distintas.
  const k = cls(ch);
  const refX = (fxRef * W).toFixed(1);
  return `${tit}<div class="grafico ${k}"><div class="g-caja"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Precio, ${esc(titulo.toLowerCase())}: ${esc(cifraTxt)}">
      <line class="guia" x1="0" x2="${W}" y1="${H - 0.5}" y2="${H - 0.5}" vector-effect="non-scaling-stroke"/>
      <path class="ref" d="M${refX} ${y(ini).toFixed(1)}H${W}" vector-effect="non-scaling-stroke"/>
      <path class="area" d="${area}"/>
      <path class="linea" d="${linea}" vector-effect="non-scaling-stroke"/></svg>
      <span class="g-max num">máx. ${precio(max)}</span><span class="g-min num">mín. ${precio(min)}</span></div>
    <div class="eje num"><span>${haceRango(rango)}</span><span>${haceRango(rango / 2)}</span><span>ahora</span></div>
    <div class="g-pie"><span>${raya}</span><span class="${ch === null ? 't3' : `num ${k}`}">${esc(cifraTxt)}</span></div>
    <p class="g-origen">${esc(origen)}</p></div>`;
}
function bloqueGrafico(c) {
  const l = prefs.lapso;
  // Sin pool conocido no hay velas de GeckoTerminal: se dice, en lugar de prometer que llegan.
  const sinPool = !(typeof c.pool === 'string' && BASE58.test(c.pool) && c.pool !== c.contrato);
  // Más joven que el lapso: la cifra es la de «desde que nació» (la misma que la tabla «Lapsos»), o ninguna.
  const joven = masJoven(c, l);
  const b = wDe(c, l);
  const p = joven ? (b && b.ini && num(b.p) ? b.p : null) : cambio(c, l);
  return dibujarGrafico(puntosGrafico(c), l, { p, joven }, tituloGrafico(l), sinPool || DEMO);
}
function bloqueActividad(c) {
  const e = c._ent;
  const s = salMostrada(c);
  const pr = s.presion;
  // Por volumen en dólares (no por número de operaciones, que va en «Datos»): así no parecen dos cifras de lo mismo.
  const fuente = { org: 'compras reales (por volumen)', tot: 'compras (por volumen)', ops: 'operaciones de compra' }[s.presion_fuente] || 'compras';
  const d = S.ficha && S.ficha.datos;
  const ops = d && esObj(d.ops) && num(d.ops.ops5) ? d.ops.ops5 : e.ops5;
  const barra = num(pr)
    ? `<p class="act-t"><b class="up">${M.fmtNum(pr * 100, 0)}${NB}%</b> ${fuente} · <b class="dn">${M.fmtNum((1 - pr) * 100, 0)}${NB}%</b> ventas</p><div class="barra-c" aria-hidden="true"><i data-w="${(pr * 100).toFixed(1)}"></i></div>`
    : '<p class="t3">Sin datos de compras de la última hora.</p>';
  const netos = num(e.netos1) && num(e.traders1) && e.traders1 > 0 ? ` <span class="t3">(${M.fmtNum(e.netos1 / e.traders1 * 100, 0)}${NB}%)</span>` : '';
  const nivelOrg = { high: 'alta', medium: 'media', low: 'baja' }[e.organico];
  const org = num(e.organico_score) ? `${M.fmtNum(e.organico_score, 0)} de 100${nivelOrg ? ` <span class="t3">· ${nivelOrg}</span>` : ''}` : RAYA;
  return `<h4>Actividad<span class="t3">última hora</span></h4>${barra}<div class="grid2 mt">
    <div><span>Operaciones en 5 min</span><b>${num(ops) ? M.fmtEnt(ops) : RAYA}</b></div>
    <div><span>Billeteras en 1 h</span><b>${num(e.traders1) ? M.fmtEnt(e.traders1) : num(c.traders_h1) ? M.fmtEnt(c.traders_h1) : RAYA}</b></div>
    <div><span>Compradores netos en 1 h</span><b>${num(e.netos1) ? M.fmtEnt(e.netos1) : RAYA}${netos}</b></div>
    <div><span>Actividad orgánica</span><b>${org}</b></div></div>`;
}
function bloqueSeguridad(c) {
  const e = c._ent;
  const d = S.ficha && S.ficha.datos;
  const seg = d && esObj(d.seguridad) ? d.seguridad : null;
  const pool = d && esObj(d.pool) ? d.pool : null;
  const li = (clase, marca, texto, der = '') => `<li class="${clase}"><i aria-hidden="true">${marca}</i><span>${texto}</span>${der ? `<span class="der-c">${der}</span>` : ''}</li>`;
  const out = [];
  out.push(e.mint_libre === true ? li('ok', '✓', 'No pueden crear más monedas') : e.mint_libre === false ? li('mal', '✕', 'Pueden crear más monedas') : li('nd', '–', 'Sin dato de si pueden crear más monedas'));
  out.push(e.freeze_libre === true ? li('ok', '✓', 'No pueden congelar tu saldo') : e.freeze_libre === false ? li('mal', '✕', 'Pueden congelar tu saldo') : li('nd', '–', 'Sin dato de si pueden congelar tu saldo'));
  const top10 = num(e.top10) ? e.top10 : seg && num(seg.top10) ? seg.top10 : null;
  if (num(top10)) {
    const k = top10 >= 50 ? ['mal', '✕'] : top10 >= 30 ? ['ojo', '!'] : ['ok', '✓'];
    out.push(li(k[0], k[1], `Las 10 billeteras más grandes tienen el <span class="num">${M.fmtNum(top10, 0)}${NB}%</span>`));
  }
  if (num(e.dev_pct)) out.push(li(e.dev_pct >= 10 ? 'mal' : e.dev_pct >= 3 ? 'ojo' : 'ok', e.dev_pct >= 10 ? '✕' : e.dev_pct >= 3 ? '!' : '✓', `El creador tiene el <span class="num">${M.fmtNum(e.dev_pct, 0)}${NB}%</span>`));
  if ((e.dev_mints || 0) >= 50 && (e.dev_migr || 0) / e.dev_mints < 0.05) out.push(li('ojo', '!', `Creador en serie: <span class="num">${M.fmtEnt(e.dev_mints)}</span> monedas, <span class="num">${M.fmtEnt(e.dev_migr || 0)}</span> graduadas`));
  const lb = pool && num(pool.liquidez_bloqueada_pct) ? pool.liquidez_bloqueada_pct : null;
  if (num(lb)) out.push(li(lb >= 90 ? 'ok' : 'ojo', lb >= 90 ? '✓' : '!', `Liquidez bloqueada: <span class="num">${M.fmtNum(lb, 0)}${NB}%</span>`));
  const v = esObj(e.venta) ? e.venta : {};
  if (v.trampa === true) out.push(li('mal', '✕', 'Vender cuesta mucho más de lo normal'));
  else if ((v.fallos || 0) >= 2) out.push(li('mal', '✕', 'No hay ruta para vender'));
  else if (v.ok === true && num(v.t)) {
    // «con Pump.fun» solo si la moneda se opera ahí. Una comprobación de hace más de 10 min va en ámbar.
    const con = PLAT[v.app] && (v.app !== 'pumpfun' || c._pump) ? ' con ' + PLAT[v.app] : '';
    const vieja = ahoraServidor() - v.t > cfgVista().frescura_s.venta_max;
    out.push(vieja ? li('ojo', '!', `Se puede vender: comprobado${con}; toca volver a comprobarlo`, hace(v.t)) : li('ok', '✓', `Se puede vender: comprobado${con}`, hace(v.t)));
  }
  else out.push(li('nd', '–', 'Venta sin comprobar todavía'));
  const graves = Array.isArray(e.shield_graves) ? e.shield_graves.filter((x) => typeof x === 'string') : [];
  if (graves.length) out.push(li('mal', '✕', `Jupiter avisa: ${esc(graves.join(', '))}`));
  else if (num(e.t_shield)) out.push(li('ok', '✓', 'Jupiter no ve avisos graves', hace(e.t_shield)));
  else out.push(li('nd', '–', 'Avisos de Jupiter sin revisar todavía'));
  const hp = seg && typeof seg.honeypot === 'string' ? seg.honeypot : e.honeypot;
  if (hp === 'yes') out.push(li('mal', '✕', 'GeckoTerminal la marca como trampa (no deja vender)'));
  if (seg && num(seg.gt_score)) out.push(li(seg.gt_score >= 50 ? 'ok' : 'ojo', seg.gt_score >= 50 ? '✓' : '!', `Puntuación de GeckoTerminal: <span class="num">${M.fmtNum(seg.gt_score, 0)}</span> de 100`));
  // Con riesgo de estafa alto, el bloque lo dice (en ámbar; «muy alto», en rojo) y enseña sus motivos: nunca solo ✓.
  const rg = salMostrada(c).riesgo;
  const nivel = rg?.nivel;
  const alto = nivel === 'Alto' || nivel === 'Muy alto';
  const kn = nivel === 'Muy alto' ? 'dn' : alto ? 'warn' : 't3';
  const motivos = alto && Array.isArray(rg.items) ? rg.items.filter((x) => typeof x === 'string') : [];
  const cabeza = alto ? `<div class="riesgo-alto ${kn}"><p><b>Riesgo de estafa ${esc(nivel.toLowerCase())}</b>${motivos.length ? ' por esto:' : ''}</p>${motivos.length ? `<ul class="lista">${motivos.map((t) => `<li>${esc(cap(t))}</li>`).join('')}</ul>` : ''}</div>` : '';
  return `<h4>Seguridad<span class="${kn}">${nivel ? 'riesgo de estafa ' + esc(nivel.toLowerCase()) : ''}</span></h4>${cabeza}<ul class="checks">${out.join('')}</ul>`;
}
// Redes (§4.6 de Pro): lo que declara el creador, con el dominio siempre a la vista, y la búsqueda a mano.
function dominioDe(u, d) {
  if (typeof d === 'string' && /^[a-z0-9.-]{3,80}$/i.test(d)) return d;
  try { return new URL(u).hostname; } catch { return u; }
}
function bloqueRedes(c) {
  const r = redesDe(c) || {};
  const x = xDe(c);
  const filas = [];
  const fuente = (f) => (FUENTE_RED[f] ? ` · ${FUENTE_RED[f]}` : '');
  if (x) filas.push(`<li><a class="lnk-in" href="${esc(x.url)}" ${AFUERA}>X${x.usuario ? ` · @${esc(x.usuario)}` : ''}${EXT}</a><span class="t3">${TIPO_X[x.tipo] || 'Enlace'}${fuente(x.fuente)}</span></li>`);
  for (const o of lista(r.x_otras).slice(0, 3)) {
    if (typeof o.url !== 'string' || !RE_X.test(o.url)) continue;
    filas.push(`<li><a class="lnk-in" href="${esc(o.url)}" ${AFUERA}>Otra X${o.usuario ? ` · @${esc(o.usuario)}` : ''}${EXT}</a><span class="t3">${TIPO_X[o.tipo] || 'Enlace'}${fuente(o.fuente)}</span></li>`);
  }
  for (const w of lista(r.web).slice(0, 2)) {
    const u = https(w.url);
    if (u) filas.push(`<li><a class="lnk-in" href="${esc(u)}" ${AFUERA}>${esc(dominioDe(u, w.dominio))}${EXT}</a><span class="t3">Web${fuente(w.fuente)}</span></li>`);
  }
  for (const t of lista(r.telegram).slice(0, 2)) {
    if (typeof t.url !== 'string' || !RE_TG.test(t.url)) continue;
    filas.push(`<li><a class="lnk-in" href="${esc(t.url)}" ${AFUERA}>Telegram · ${esc(t.url.replace(/^https:\/\//, ''))}${EXT}</a><span class="t3">Comunidad${fuente(t.fuente)}</span></li>`);
  }
  const avisos = (Array.isArray(r.avisos) ? r.avisos : []).filter((a) => AVISO_RED[a] && !(a === 'sin_x' && x)).map((a) => `<p class="nota warn">${AVISO_RED[a]}</p>`).join('');
  const busca = buscarXDe(c);
  // Sin símbolo no hay cashtag que buscar: el nombre que se ve es el contrato corto.
  const tag = !c._sinSimbolo && typeof r.buscar_cashtag === 'string' && RE_X_BUSCA.test(r.buscar_cashtag) ? r.buscar_cashtag : null;
  return `<h4>Redes<span class="t3">Declarado por el creador · sin verificar</span></h4>
    ${filas.length ? `<ul class="redes">${filas.join('')}</ul>` : '<p class="t3">Sin redes declaradas.</p>'}${avisos}
    <div class="botones mt"><a class="btn" ${AFUERA} href="${esc(busca)}">Buscar contrato en X${EXT}</a>${tag ? `<a class="btn" ${AFUERA} href="${esc(tag)}">Buscar $${esc(c.simbolo)} en X${EXT}</a>` : ''}</div>
    ${tag ? '<p class="nota">La búsqueda por ticker puede mezclar monedas con el mismo ticker.</p>' : ''}`;
}
function bloqueDatos(c) {
  const e = c._ent;
  const s = salMostrada(c);
  const d = S.ficha && S.ficha.datos;
  const seg = d && esObj(d.seguridad) ? d.seguridad : null;
  const fase = FASE[e.fase] || RAYA;
  const mercado = e.fase === 'pumpswap' && e.canonico ? `${fase} · pool oficial` : e.fase === 'curva' && num(s.prog) ? `${fase} · ${M.fmtNum(s.prog, 0)}${NB}% hasta graduarse` : fase;
  const holders = num(e.holders) ? e.holders : seg && num(seg.holders) ? seg.holders : num(c.holders) ? c.holders : null;
  const datos = [
    ['Capitalización', compacto(e.mcap ?? c.mcap)],
    // Sin la liquidez del pool (el hueco del dinero dice «falta la liquidez del pool»), la de la lista es otra cosa.
    [num(cifras(c).X) || num(s.liq_real) || num(e.liq_usd) ? 'Liquidez' : 'Liquidez (total)', compacto(num(s.liq_real) ? s.liq_real : e.liq_usd ?? c.liquidez)],
    ['Volumen 1 h / 24 h', `${compacto(c.volumen_h1)} / ${compacto(e.vol24 ?? c.volumen_24h)}`],
    ['Holders', holders == null ? RAYA : M.fmtEnt(holders) + (num(c.holders_cambio_h1) ? ` <span class="${cls(c.holders_cambio_h1)}">${pct(c.holders_cambio_h1)} en 1${NB}h</span>` : '')],
    ['Operaciones de compra / venta en 1 h', num(e.ops_c1) ? `${M.fmtEnt(e.ops_c1)} / ${M.fmtEnt(e.ops_v1 ?? 0)}` : RAYA],
    ['Edad', edadH(c) != null ? edad(edadH(c)) : RAYA],
    ['Mercado', `<span class="txt">${esc(mercado)}</span>`],
    ['Nació en', `<span class="txt">${esc(e.launchpad || c.origen || RAYA)}</span>`],
  ];
  return `<h4>Datos</h4><div class="grid2">${datos.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>
    ${c.contrato ? `<div class="contrato"><code title="${esc(c.contrato)}">${esc(c.contrato)}</code><button type="button" class="btn" data-copiar="${esc(c.contrato)}">Copiar contrato</button></div>
    <p class="nota">El contrato es la dirección única de la moneda: pégalo en ${c._pump ? 'Pump.fun o FOMO' : 'FOMO'} para encontrar la exacta, porque hay muchas copias con el mismo nombre.</p>` : ''}`;
}
// Barra fija (§6.3 de la v3): [Abrir en Pump.fun] [FOMO] [X] [Compartir] [Copiar]. Si no cabe, X, Compartir y Copiar
// pasan a solo iconos de 44 × 44 (con su aria-label) y «Abrir en Pump.fun» a «Pump.fun»; si aun así no cabe (texto
// grande), el botón principal ocupa su propia fila. Se decide por el ancho de la barra, en rem (estilos.css).
function barraFicha(c) {
  const ca = c.contrato ? encodeURIComponent(c.contrato) : null;
  const enPump = !!c._pump;
  const tk = esc(c.simbolo);
  let h = '';
  if (ca) {
    if (enPump) h += `<a class="btn pri" ${AFUERA} href="https://pump.fun/coin/${ca}" aria-label="Abrir ${tk} en Pump.fun (se abre en otra pestaña)"><span class="larga">Abrir en Pump.fun</span><span class="corta">Pump.fun</span></a>`;
    h += `<a class="btn${enPump ? '' : ' pri'}" ${AFUERA} href="https://fomo.family/tokens/solana/${ca}" aria-label="Abrir ${tk} en FOMO (se abre en otra pestaña)"><span class="larga">${enPump ? 'FOMO' : 'Abrir en FOMO'}</span><span class="corta">${enPump ? 'FOMO' : 'Abrir en FOMO'}</span></a>`;
  }
  h += `<a class="btn ico btn-x" ${AFUERA} href="${esc(enlaceX(c))}" aria-label="${xDe(c) ? `Ver ${tk} en X` : `Buscar ${tk} en X por contrato`} (se abre en otra pestaña)"><svg aria-hidden="true"><use href="#i-x"/></svg><span class="larga">En X</span></a>`;
  h += `<button type="button" class="btn ico" data-compartir="${esc(clave(c))}" aria-label="Compartir ${tk}"><svg class="trazo" aria-hidden="true"><use href="#i-compartir"/></svg><span class="larga">Compartir</span></button>`;
  if (c.contrato) h += `<button type="button" class="btn ico" data-copiar="${esc(c.contrato)}" aria-label="Copiar contrato"><svg class="trazo" aria-hidden="true"><use href="#i-copiar"/></svg><span class="larga">Copiar</span></button>`;
  return h;
}
/* ---------- ficha de una grande (§4.23.4 y §6.5 de Pro) ---------- */
function pintarFichaCripto(f) {
  const g = grande(f.cripto);
  if (!g) return;
  const l = prefs.lapso;
  const v = cambioG(g, l);
  const enL = num(g.w[l]?.p) || l === 'h24' ? `en ${LAPSO[l].corto}` : `en 24${NB}h`;
  const vc = num(g.w[l]?.p) || l === 'h24' ? v : cambioG(g, 'h24');
  const { x, busca, rotulo } = xGrande(g);
  const ed = num(g.t) ? ahoraServidor() - g.t : null;
  const cab = `<div class="f-cab-in" data-item data-k="${esc(f.k)}"><div class="f-f1">${logoCripto(g)}<div class="f-nom"><div class="f-tk"><h3 id="f-titulo">${esc(g.nombre)}</h3>${botonXGrande(g)}</div><div class="f-sub">${esc(g.id)} · sin veredicto</div></div>
      <button class="cerrar" type="button" data-cerrar aria-label="Cerrar ficha"><svg aria-hidden="true" focusable="false"><use href="#i-cerrar"/></svg></button></div>
    <div class="f-f2">${precioGrande(g, ' f-p', '$')}<span class="f-cam num" data-c="cam"><span class="${cls(vc)}">${pct(vc)}</span> ${enL}</span><span class="f-hace" data-c="hace">${ed !== null ? `precio ${hace(g.t)}` : ''}${g.fuente === 'radar' ? ' · vía Radar' : ''}</span></div></div>`;
  const cont = $('#f-cab');
  if (cont.firstElementChild && cont.firstElementChild.dataset.k === f.k) parchear(cont.firstElementChild, cab);
  else { cont.innerHTML = cab; aplicarEstilos(cont); ULTIMO.set(cont.firstElementChild, { html: cab, esq: null }); }
  const m = prefs.monto;
  const b = g.w[l] || {};
  // 24 h: la de Binance (w.h24) si está, o la de /api/grandes; la misma que la fila 24h de «Lapsos».
  const c24 = cambioG(g, 'h24');
  const g24 = num(c24) ? m * c24 / 100 : null;
  const usoSol = g.id === 'SOL' ? `<p class="nota">Radar usa el precio de SOL para calcular el gas y la renta de cada compra en ${PLAT[prefs.app]}.</p>` : '';
  const filas = LAPSOS.map((L) => {
    const bb = g.w[L.id];
    const p = num(bb?.p) ? bb.p : L.id === 'h24' ? g.c24 : null;
    const sel = L.id === prefs.lapso;
    return `<tr${sel ? ' class="sel" aria-current="true"' : ''}><th scope="row"><button type="button" class="lnk-btn" data-lapso="${L.id}" aria-label="Elegir ${L.corto.replace(NB, ' ')}">${L.chip}</button></th><td class="${num(p) ? cls(p) : 't3'}">${pct(p)}</td><td class="${num(bb?.vol) ? '' : 't3'}">${compacto(bb?.vol)}</td><td class="${num(bb?.ops) ? '' : 't3'}">${num(bb?.ops) ? M.fmtEnt(bb.ops) : RAYA}</td></tr>`;
  }).join('');
  const gr = puntosCripto(f, l);
  const web = https(g.web);
  pintarHtml($('#f-cuerpo'), `<section class="f-sec"><p class="t2">Sin veredicto: el modelo es para memecoins de Solana.</p>${usoSol}</section>
    <section class="f-sec"><h4>Datos<span class="t3">${g.fuente === 'jup' ? 'Jupiter, en vivo' : g.fuente === 'radar' ? 'Radar' : 'Binance'}</span></h4><div class="grid2">
      <div><span>Precio</span><b>$${precio(g.precio)}</b></div>
      <div><span>Cambio en ${LAPSO[l].corto}</span><b class="${cls(v)}">${pct(v)}</b></div>
      <div><span>Volumen en ${LAPSO[l].corto}</span><b>${compacto(b.vol)}</b></div>
      <div><span>Operaciones en ${LAPSO[l].corto}</span><b>${num(b.ops) ? M.fmtEnt(b.ops) : RAYA}</b></div>
      <div><span>Cambio en 24${NB}h</span><b class="${cls(c24)}">${pct(c24)}</b></div>
      <div><span>${esc(montoTxt())} hace 24${NB}h, sin comisiones</span><b class="${cls(g24)}">${num(g24) ? dinero(g24, true) : RAYA}</b></div>
    </div></section>
    <section class="f-sec"><h4>Lapsos<span class="t3">Binance · el elegido va resaltado</span></h4><div class="t-lapsos-caja"><table class="t-lapsos num abierta"><thead><tr><th scope="col">Lapso</th><th scope="col">Precio</th><th scope="col">Volumen (USDT)</th><th scope="col">Operaciones</th></tr></thead><tbody>${filas}</tbody></table></div></section>
    <section class="f-sec">${dibujarGrafico(gr, l, { p: cambioG(g, l), joven: false }, tituloGrafico(l))}</section>
    <section class="f-sec"><h4>En X<span class="t3">${esc(rotulo || 'sin cuenta oficial en CoinGecko')}</span></h4>
      ${x ? `<ul class="redes"><li><a class="lnk-in" href="${esc(x.url)}" ${AFUERA}>X · @${esc(x.usuario || '')}${EXT}</a><span class="t3">${esc(rotulo)}</span></li>${web ? `<li><a class="lnk-in" href="${esc(web)}" ${AFUERA}>${esc(dominioDe(web))}${EXT}</a><span class="t3">Web · según CoinGecko</span></li>` : ''}</ul>` : web ? `<ul class="redes"><li><a class="lnk-in" href="${esc(web)}" ${AFUERA}>${esc(dominioDe(web))}${EXT}</a><span class="t3">Web · según CoinGecko</span></li></ul>` : ''}
      <div class="botones mt"><a class="btn" ${AFUERA} href="${esc(busca)}">Buscar $${esc(g.id)} en X${EXT}</a></div></section>`);
  pintarHtml($('#f-acc'), `${x ? `<a class="btn pri" ${AFUERA} href="${esc(x.url)}" aria-label="Ver ${esc(g.nombre)} en X (se abre en otra pestaña)"><svg aria-hidden="true"><use href="#i-x"/></svg>Ver en X</a>` : ''}<a class="btn${x ? '' : ' pri'}" ${AFUERA} href="${esc(busca)}" aria-label="Buscar $${esc(g.id)} en X (se abre en otra pestaña)"><svg aria-hidden="true"><use href="#i-x"/></svg><span class="larga">Buscar $${esc(g.id)} en X</span><span class="corta">$${esc(g.id)}</span></a><button type="button" class="btn ico" data-compartir-cripto="${esc(g.id)}" aria-label="Compartir ${esc(g.nombre)}"><svg class="trazo" aria-hidden="true"><use href="#i-compartir"/></svg><span class="larga">Compartir</span></button>`);
}
function puntosCripto(f, l) {
  const vs = f.velas && Array.isArray(f.velas.puntos) ? f.velas.puntos : null;
  if (!vs) return null;
  const largo = LARGOS.has(l);
  if (largo !== (f.resVelas === '15m')) return null;
  const rango = largo ? LAPSO[l].h * 3600 : 3600;
  const pts = puntosVelas(l === 'd7' ? reducirPorHora(vs) : vs, rango);
  return pts ? { pts, rango, origen: `velas de ${largo ? '15 min' : '1 min'} · Binance${num(f.velas.t) ? ' · ' + hace(f.velas.t) : ''}` } : null;
}
// Velas de una grande (klines de Binance, por cripto.js): 1 min (≤ 1 h) cada 60 s o 15 min (≥ 4 h) cada 300 s.
async function pedirVelasCripto(ya = false) {
  const f = S.ficha;
  if (!f || !f.cripto || !S.cr.con) return;
  const res = LARGOS.has(prefs.lapso) ? '15m' : '1m';
  const cada = res === '15m' ? VELAS15_MS : 60000;
  clearTimeout(f.timer);
  if (ya || f.resVelas !== res || Date.now() - f.tVelas >= cada) {
    let d = null;
    try { d = await S.cr.con.velas(f.cripto, res); } catch { d = null; }
    if (S.ficha !== f) return;
    if (d && Array.isArray(d.puntos)) { f.velas = d; f.resVelas = res; f.tVelas = Date.now(); parcharFicha(); }
  }
  f.timer = setTimeout(() => pedirVelasCripto(false), cada);
}
// Pedidos de la ficha (§4.23.5 y §5.2 de Pro): /api/moneda a los 1,5 s; con «pendiente», cada 2 s (3 veces); luego
// cada 30 s si hubo actividad en 5 min. Las velas del gráfico van aparte (pedirVelas de fuente.js).
function programarPedido(ms) {
  const f = S.ficha;
  if (!f || f.cripto) return;
  clearTimeout(f.timer);
  f.timer = setTimeout(pedirDatosFicha, ms);
}
async function pedirDatosFicha() {
  const f = S.ficha;
  if (!f || f.cripto) return;
  if (document.hidden || Date.now() - S.tInteraccion > ACTIVIDAD_MS || sinRed() || S.conexion === 'pausa') { f.parada = true; return; }
  if (f.pedido) f.pedido.abort();
  const ctl = new AbortController();
  f.pedido = ctl;
  let d = null;
  try { d = await pedirFicha(f.k, { senal: ctl.signal }); } catch (e) { if (ctl.signal.aborted || e?.name === 'AbortError') return; d = null; }
  if (ctl.signal.aborted || S.ficha !== f) return;
  f.pedido = null;
  if (esObj(d)) {
    aplicarFicha(f, d);
    const pendiente = Array.isArray(d.pendiente) && d.pendiente.length > 0;
    if (pendiente && f.reintentos < 3 && !DEMO) { f.reintentos++; programarPedido(REINTENTO_FICHA_MS); pedirVelasFicha(f); return; }
    f.reintentos = 0;
  }
  pedirVelasFicha(f);
  if (!DEMO) programarPedido(CADA_FICHA_MS);
}
// Velas para el gráfico: 1 min si no llegaron con /api/moneda (o tienen más de 60 s); 15 min con un lapso de 4 h o más.
async function pedirVelasFicha(f) {
  if (DEMO || S.ficha !== f) return;
  // Un «pool» igual al contrato no es un pool (la nube lo pone así cuando no lo conoce): GeckoTerminal daría 404.
  const pool = typeof f.c.pool === 'string' && BASE58.test(f.c.pool) && f.c.pool !== f.c.contrato ? f.c.pool : null;
  if (!pool) return;
  const ahora = Date.now();
  const largo = LARGOS.has(prefs.lapso);
  const res = largo ? '15m' : '1m';
  if (largo ? ahora - f.tVelas15 < VELAS15_MS : ahora - f.tVelas1 < 60000) return;
  if (largo) f.tVelas15 = ahora; else f.tVelas1 = ahora;
  let d = null;
  try { d = await pedirVelas(f.k, pool, res); } catch { d = null; }
  if (S.ficha !== f || !esObj(d) || !Array.isArray(d.puntos)) return;
  if (largo) f.velas15 = { t: num(d.t) ? d.t : ahoraServidor(), puntos: d.puntos };
  else f.velas1 = { t: num(d.t) ? d.t : ahoraServidor(), puntos: d.puntos };
  parcharFicha();
}
function aplicarFicha(f, d) {
  const c = f.c;
  f.datos = d;
  f.tRec = ahoraServidor();
  const mo = esObj(d.moneda) ? d.moneda : null;
  if (mo) {
    if (esObj(mo.ent)) { mezclarEnt(c._ent, mo.ent, c.precio); sanearPrecio(c); }
    if (esObj(mo.w)) { c.w = mo.w; c._siL = null; }
    if (esObj(mo.redes)) c.redes = mo.redes;
    if (typeof mo.pool === 'string' && BASE58.test(mo.pool) && !c.pool) c.pool = mo.pool;
    if (c._extra) {
      for (const k of ['simbolo', 'nombre', 'icono']) if (typeof mo[k] === 'string') c[k] = mo[k];
      nombrar(c);
      if (esObj(mo.spark)) { c.spark = mo.spark; c._sparkP = c._ent.precio; }
    }
  }
  if (esObj(d.velas) && Array.isArray(d.velas.puntos) && d.velas.puntos.length) { f.velas1 = d.velas; f.tVelas1 = Date.now(); }
  const cot = d.cot;
  if (esObj(cot) && num(cot.r) && PLAT[cot.app]) c._ent.cot = { r: cot.r, m: cot.m, app: cot.app, t: num(cot.t) ? cot.t : null };
  leer(c, ahoraServidor(), true);
  pintarVivo();
}
// Un contrato que no está en la lista (desde el buscador o un enlace #ficha=): se pide a /api/moneda y se abre igual.
// Desde el buscador, lo que pasa se dice ahí; desde un enlace (con el buscador cerrado), con un aviso, y el #ficha= que
// no se pudo abrir se quita de la barra.
async function abrirContrato(k, origen) {
  const enBuscador = origen === $('#buscar');
  const fallo = (titulo, texto, aviso) => {
    if (enBuscador) { mensajeBusqueda(titulo, texto); return; }
    avisoSimple(aviso, 6000);
    if (/^#ficha=/.test(location.hash)) history.replaceState(history.state, '', location.pathname + location.search);
  };
  if (enBuscador) mensajeBusqueda('Buscando el contrato…', '');
  let d = null;
  let st = 200;
  try { d = await pedirFicha(k); } catch (e) { st = num(e?.status) ? e.status : 0; }
  if (st === 404 || (st === 200 && !esObj(d?.moneda))) { fallo('No encontrada', 'Revisa el contrato.', 'Esa moneda ya no está en Radar'); return; }
  if (st !== 200) { fallo('No se pudo abrir la ficha', 'Inténtalo otra vez en un momento.', 'No se pudo abrir la ficha · inténtalo otra vez'); return; }
  let c = S.porClave.get(k);
  if (!c) {
    const m = d.moneda;
    c = nombrar({ simbolo: m.simbolo, nombre: m.nombre || '', icono: m.icono, pool: m.pool, contrato: k, red: 'solana', spark: esObj(m.spark) ? m.spark : null, redes: esObj(m.redes) ? m.redes : null, w: esObj(m.w) ? m.w : null });
    prepararEnt(c, m.ent);
    c._extra = true;
    c._sparkP = c._ent.precio;
    S.extra.set(k, c);
    S.porClave.set(k, c);
    leer(c, ahoraServidor(), true);
    marcarRepetidos();
  }
  if (enBuscador) cerrarBuscador();
  abrirFicha(k, { origen });
  if (S.ficha && S.ficha.k === k) aplicarFicha(S.ficha, d);
}

/* ================================================================== ★ en el dispositivo (§6.9 de Pro: como mucho 30) */
function seguir(k) {
  const on = !S.seguidas.has(k);
  try {
    const r = seguirNube(k, on);
    S.seguidas = new Set(Array.isArray(r?.seguidas) ? r.seguidas : []);
  } catch (e) {
    if (DEMO && e?.status === 400) {   // los contratos de la demo son inventados: la ★ vive solo en la página
      if (on) { if (S.seguidas.size >= MAX_SEGUIDAS) { avisoSimple('Máximo 30 en este dispositivo'); return; } S.seguidas.add(k); } else S.seguidas.delete(k);
    } else {
      avisoSimple(e?.error === 'máximo 30' || e?.status === 409 ? 'Máximo 30 en este dispositivo' : 'No se pudo guardar · inténtalo otra vez');
    }
  }
  if (!on) S.meta = S.meta.filter((c) => c.contrato !== k);
  marcarEstrellas(k);
  pintarTabs();
  if (prefs.filtro === 'siguiendo') { pintarMovers(true); pintarTabla(true); pintarCuantas(); }
  pintarAjustesSeguidas();
}
function marcarEstrellas(k) {
  const on = S.seguidas.has(k);
  for (const b of $$(`[data-seguir="${CSS.escape(k)}"]`)) {
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Siguiendo' : 'Seguir';
    const c = S.porClave.get(k);
    b.setAttribute('aria-label', `${on ? 'Dejar de seguir' : 'Seguir'} ${c ? c.simbolo : ''}`.trim());
  }
}

/* ================================================================== avisos (§4.22) */
// Los avisos salen de uno en uno. Los que esperan a que se toquen («Nueva versión · Actualizar», «Importar 7 ★ de este
// enlace») van aparte y no paran a los demás: si llega uno con tiempo («Contrato copiado», el Sí de una ★), el que
// espera se oculta mientras tanto y vuelve al acabar. Con la ficha o la hoja abiertas también espera oculto (no tapa
// sus botones) y sale al cerrarlas. La cola guarda 3 sencillos; los de riesgo y los Sí de las ★ (`importante`) nunca
// se tiran por el recorte.
const AV = { cola: [], actual: null, timer: 0, fijos: [] };
const COLA_MAX = 3;
const COLA_MAX_IMPORTANTES = 10;
function encolar(nodo, ms = AVISO_MS, importante = false) {
  if (!num(ms)) { ponerFijo(nodo); return; }
  AV.cola.push({ nodo, ms, importante });
  while (AV.cola.length > COLA_MAX) {
    const i = AV.cola.findIndex((x) => !x.importante);
    if (i < 0 && AV.cola.length <= COLA_MAX_IMPORTANTES) break;
    AV.cola.splice(Math.max(0, i), 1);
  }
  if (!AV.actual) siguienteAviso();
}
function ponerFijo(nodo) {
  AV.fijos.push(nodo);
  if (AV.fijos.length === 1) mostrarFijo(nodo);
}
function mostrarFijo(n) {
  $('#avisos').append(n);
  aplicarEstilos(n);
  capaAvisos(true);
}
// La caja de avisos es un «popover»: así queda por encima de la ficha y de la hoja, que van en la capa superior. Con
// un diálogo modal abierto, todo lo que queda fuera de él es inerte: el aviso se vería, pero un toque lo atravesaría
// y caería en la ficha. Por eso, mientras la ficha o la hoja están abiertas, la caja va dentro del diálogo, y vuelve a
// su sitio al cerrarse.
const CASA_AVISOS = { padre: null };
const hayAvisos = () => !!AV.actual || AV.fijos.length > 0;
function capaAvisos(mostrar) {
  const caja = $('#avisos');
  if (!CASA_AVISOS.padre) CASA_AVISOS.padre = caja.parentElement;
  const modal = [dlg, $('#ajustes')].find((d) => d && d.open && d.matches(':modal')) || null;
  // El que espera a que se toque solo se ve si no hay otro con tiempo ni un diálogo abierto.
  if (AV.fijos[0]) AV.fijos[0].hidden = !!AV.actual || !!modal;
  try {
    if (caja.matches(':popover-open')) caja.hidePopover();
    const destino = modal || CASA_AVISOS.padre;
    if (caja.parentElement !== destino) destino.append(caja);
    if (mostrar) caja.showPopover();
  } catch { /* sin popover: la caja sigue fija en la página */ }
}
function siguienteAviso() {
  const a = AV.cola.shift();
  if (!a) { AV.actual = null; capaAvisos(AV.fijos.length > 0); return; }
  AV.actual = a.nodo;
  $('#avisos').append(a.nodo);
  capaAvisos(true);
  aplicarEstilos(a.nodo);
  AV.timer = setTimeout(() => quitarAviso(a.nodo), a.ms);
}
function quitarAviso(n) {
  if (!n) return;
  const i = AV.fijos.indexOf(n);
  if (i >= 0) {
    AV.fijos.splice(i, 1);
    n.remove();
    if (i === 0 && AV.fijos.length) mostrarFijo(AV.fijos[0]);
    else if (!AV.fijos.length && !AV.actual) capaAvisos(false);
    return;
  }
  if (AV.actual !== n) { AV.cola = AV.cola.filter((x) => x.nodo !== n); return; }
  clearTimeout(AV.timer);
  n.remove();
  AV.actual = null;
  siguienteAviso();
}
const CERRAR_A = '<button type="button" class="cerrar-a" data-cerrar-aviso aria-label="Cerrar aviso"><svg aria-hidden="true"><use href="#i-cerrar"/></svg></button>';
function avisarSi(c) {
  const s = c._sal;
  const n = document.createElement('div');
  n.className = 'aviso';
  const texto = `${cap(s.linea)}${num(s.p5?.h1) && s.p5.h1 < 0 ? ` · 1 de cada 20 veces pierdes más de ${M.fmtUsd(-s.p5.h1)} en 1${NB}h` : ''} · ${AVISO_LEGAL}`;
  n.innerHTML = `<div class="a-tit"><span class="ver si">Sí</span>${esc(c.simbolo)}<span class="t3">${esc(c.nombre || '')}</span></div>
    <p title="${esc(texto)}">${esc(texto)}</p>
    <button type="button" class="btn" data-k="${esc(clave(c))}">Ver ficha</button>${CERRAR_A}`;
  encolar(n, AVISO_MS, true);
}
function avisarAlerta(a, c) {
  const n = document.createElement('div');
  n.className = `aviso n-${a.nivel === 'riesgo' ? 'riesgo' : 'aviso'}${c ? '' : ' simple'}`;
  const { texto } = botonesAlerta(a.texto);
  n.innerHTML = `<div class="a-tit">${esc(numerosEs(sinMayusculas(sinEmoji(a.titulo))) || 'Aviso')}</div>${texto ? `<p title="${esc(texto)}">${esc(texto)}</p>` : ''}${c ? `<button type="button" class="btn" data-k="${esc(clave(c))}">Ver ficha</button>` : ''}${CERRAR_A}`;
  encolar(n, AVISO_MS, a.nivel === 'riesgo' || a.tipo === 'seguida');
}
function avisoSimple(texto, ms = 4000) {
  const n = document.createElement('div');
  n.className = 'aviso simple';
  n.innerHTML = `<div class="a-tit">${esc(texto)}</div>${CERRAR_A}`;
  encolar(n, ms);
}
// Un aviso con un botón que hace algo («Actualizar», «Importar 7 ★ de este enlace», «Instalar Radar»). Sin `ms`, se
// queda hasta que se toca.
function avisoAccion(titulo, texto, boton, accion, ms = null) {
  const n = document.createElement('div');
  n.className = 'aviso simple con-accion';
  n.innerHTML = `<div class="a-tit">${esc(titulo)}</div>${texto ? `<p>${esc(texto)}</p>` : ''}<button type="button" class="btn pri" data-accion>${esc(boton)}</button>${CERRAR_A}`;
  n.querySelector('[data-accion]').addEventListener('click', () => { quitarAviso(n); accion(); });
  encolar(n, ms);
  return n;
}
function puedeAvisar(k) {   // como mucho 1 por moneda cada 30 min (localStorage['radar2.avisos'], el mapa de fuente.js)
  const ahora = ahoraServidor();
  let mapa = S.avisosMem;
  const o = leerLocal('radar2.avisos');
  if (esObj(o)) mapa = o;
  if (num(mapa[k]) && ahora - mapa[k] < AVISO_MONEDA_S) return false;
  for (const [x, t] of Object.entries(mapa)) if (!num(t) || ahora - t >= AVISO_MONEDA_S) delete mapa[x];
  mapa[k] = ahora;
  S.avisosMem = mapa;
  escribirLocal('radar2.avisos', mapa);
  return true;
}
function nuevoSi(c) { if (S.hay && puedeAvisar(c.contrato)) avisarSi(c); }

/* ================================================================== compartir (§6.4 y §6.9 de Pro) */
async function compartir(datos, copiado = 'Enlace copiado') {
  try {
    if (navigator.share && (!navigator.canShare || navigator.canShare(datos))) { await navigator.share(datos); return; }
  } catch (e) {
    if (e && e.name === 'AbortError') return;   // el usuario cerró la hoja de compartir
  }
  await copiar(datos.url, copiado);
}
// «Sí con $100 · recuperas con +3,1 % · Análisis automático, no es asesoría financiera». El monto es el que se ve.
function compartirFicha(k) {
  const c = S.porClave.get(k);
  if (!c) return;
  const [, vt] = verDe(c);
  const l = lineaVer(c, 'ficha');
  compartir({ title: `${c.simbolo} en Radar`, text: `${vt} con ${montoTxt()} · ${l.charAt(0).toLowerCase()}${l.slice(1)} · ${AVISO_LEGAL}`, url: `https://radar-memecoins.vercel.app/#ficha=${encodeURIComponent(c.contrato)}` });
}
function compartirCripto(id) {
  const g = grande(id);
  if (!g) return;
  compartir({ title: `${g.nombre} en Radar`, text: `${g.nombre} ${precio(g.precio)} · ${pct(g.c24)} en 24 h`, url: `https://radar-memecoins.vercel.app/#cripto=${encodeURIComponent(id)}` });
}
function compartirLista() {
  if (!S.seguidas.size) { avisoSimple('Todavía no sigues ninguna'); return; }
  let url = '';
  try { url = enlaceSeguidas(); } catch { url = ''; }
  if (!url) return;
  compartir({ title: 'Mi lista ★ en Radar', text: `${S.seguidas.size} monedas que sigo en Radar · ${AVISO_LEGAL}`, url });
}
// Las ★ guardadas en este dispositivo (las de fuente.js; S.seguidas llega con la ronda).
function seguidasAhora() {
  try { const l = seguidasNube(); if (Array.isArray(l)) return new Set(l.filter((x) => typeof x === 'string')); } catch { /* las de la ronda */ }
  return new Set(S.seguidas);
}
// Un enlace #seguir=R1.… pregunta antes de importar; suma a la lista (máximo 30), nunca la reemplaza. El número es el
// de las que de verdad se van a importar: las nuevas que caben («Importar 30 de 1000 ★ de este enlace»).
function revisarEnlaceSeguidas() {
  const h = location.hash;
  if (!h.startsWith('#seguir=')) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  let validas = [];
  try { validas = [...new Set(leerCodigoSeguidas(h))]; } catch { validas = []; }
  const ya = seguidasAhora();
  const nuevas = validas.filter((c) => !ya.has(c)).length;
  if (!nuevas) { avisoSimple(validas.length ? 'Ya sigues todas las de este enlace' : 'El enlace no trae monedas válidas'); return; }
  const n = Math.min(nuevas, Math.max(0, MAX_SEGUIDAS - ya.size));
  if (!n) { avisoSimple('Máximo 30 en este dispositivo'); return; }
  const titulo = n < nuevas ? `Importar ${n} de ${nuevas} ★ de este enlace` : `Importar ${n} ★ de este enlace`;
  const texto = n < nuevas ? `Solo caben ${n} más: el máximo es 30 en este dispositivo.` : 'Se suman a las que ya sigues en este dispositivo (máximo 30).';
  avisoAccion(titulo, texto, `Importar ${n} ★`, () => importarCodigo(h));
}
function importarCodigo(codigo) {
  let n = 0;
  try { n = importarSeguidas(codigo); } catch { n = 0; }
  if (!n) { avisoSimple(seguidasAhora().size >= MAX_SEGUIDAS ? 'Máximo 30 en este dispositivo' : 'No había ninguna nueva para importar'); return; }
  // Las ★, la pestaña «Siguiendo» y el contador de Ajustes, en el acto (la ronda trae después las monedas que falten).
  S.seguidas = seguidasAhora();
  for (const k of S.seguidas) marcarEstrellas(k);
  pintarTabs();
  pintarAjustesSeguidas();
  avisoSimple(`Se importaron ${n}`);
  alRonda();
}

/* ================================================================== buscador (§4.5) */
const B = { res: [], sel: -1, timer: 0, msg: null, contrato: null, nube: [], qNube: '', timerNube: 0 };
function buscar(q) {
  const t = q.trim();
  B.msg = null;
  B.contrato = null;
  if (!t) return [];
  if (BASE58.test(t)) {
    const c = S.porClave.get(t);
    if (c) return [c];
    B.contrato = t;
    return [];
  }
  const n = sinTilde(t).replace(/^\$/, '');
  // Las grandes van primero (por ticker o por nombre) y abren su ficha de cripto, sin veredicto.
  const gs = grandes().filter((g) => {
    const tk = g.id.toLowerCase();
    const no = sinTilde(g.nombre);
    return num(g.precio) && (tk === n || no.startsWith(n) || (n.length >= 2 && tk.startsWith(n)));
  }).slice(0, 3).map((g) => ({ cripto: g.id }));
  const puntos = [];
  for (const c of S.monedas) {
    const tk = sinTilde(c.simbolo);
    const no = sinTilde(c.nombre);
    const p = tk === n ? 0 : tk.startsWith(n) ? 1 : tk.includes(n) ? 2 : no.includes(n) ? 3 : -1;
    if (p >= 0) puntos.push([p, c]);
  }
  const memes = puntos.sort((a, b) => a[0] - b[0] || comparar(M.claveOrden(salMostrada(a[1])), M.claveOrden(salMostrada(b[1])))).map((x) => x[1]);
  return [...gs, ...memes].slice(0, 8);
}
// Fuera de la lista: /api/buscar (por fuente.js), con 300 ms de espera y solo si en Radar hay pocas.
function buscarFuera(q) {
  clearTimeout(B.timerNube);
  const t = q.trim();
  if (DEMO || t.length < 2 || BASE58.test(t)) { B.nube = []; B.qNube = ''; return; }
  B.timerNube = setTimeout(async () => {
    let r = [];
    try { r = await buscarNube(t); } catch { r = []; }
    if ($('#buscar').value.trim() !== t) return;
    const dentro = new Set(S.monedas.map(clave));
    B.nube = lista(r).filter((x) => typeof x.contrato === 'string' && BASE58.test(x.contrato) && !dentro.has(x.contrato)).slice(0, 5);
    B.qNube = t;
    pintarResultados();
  }, 300);
}
const claveRes = (r) => (r.cripto ? 'cripto:' + r.cripto : clave(r));
function opcionCripto(id, i) {
  const g = grande(id) || { id, nombre: id };
  return `<button type="button" class="b-op" role="option" id="b-op-${i}" aria-selected="${i === B.sel}" data-item data-k="cripto:${esc(id)}" data-cripto="${esc(id)}">${logoCripto(g)}
    <span class="crece"><b>${esc(g.nombre)}</b><small>${esc(id)} · sin veredicto</small></span><span class="b-der"><span class="num ${cls(g.c24)}" data-c="c">${pct(g.c24)} en 24${NB}h</span><span class="num t2" data-c="p">${precio(g.precio)}</span></span></button>`;
}
function mensajeBusqueda(t, s) {
  B.msg = [t, s];
  pintarResultados(true);
}
function pintarResultados(forzar = true) {
  const caja = $('#b-res');
  const inp = $('#buscar');
  const q = inp.value.trim();
  if (!q && !B.msg) { caja.hidden = true; inp.setAttribute('aria-expanded', 'false'); return; }
  if (!forzar && caja.hidden) return;
  caja.hidden = false;
  inp.setAttribute('aria-expanded', 'true');
  if (B.msg) { pintarHtml(caja, `<div class="b-nada"><b>${esc(B.msg[0])}</b>${esc(B.msg[1])}</div>`); return; }
  if (B.contrato) {
    pintarHtml(caja, `<button type="button" class="b-op" role="option" aria-selected="true" data-contrato="${esc(B.contrato)}"><span class="crece"><b>Abrir la ficha de este contrato</b><small class="num">${esc(B.contrato)}</small></span></button>`);
    return;
  }
  const fuera = B.qNube === q ? B.nube : [];
  if (!B.res.length && !fuera.length) { pintarHtml(caja, '<div class="b-nada"><b>Ninguna moneda se llama así en Radar</b>Pega el contrato para buscarla aunque no esté en la lista.</div>'); return; }
  const items = B.res.map((c, i) => [claveRes(c), c.cripto ? opcionCripto(c.cripto, i) : `<button type="button" class="b-op" role="option" id="b-op-${i}" aria-selected="${i === B.sel}" data-item data-k="${esc(clave(c))}">${logo(c)}
    <span class="crece"><b>${esc(c.simbolo)}</b>${dupTxt(c)}<small>${esc(c.nombre || '')}</small></span><span class="b-der"><span data-c="v">${chip(c)}</span>${precioVivo(c)}</span></button>`]);
  fuera.forEach((r, j) => {
    const i = B.res.length + j;
    const tk = nombreDe(r.simbolo, r.contrato);
    items.push(['nube:' + r.contrato, `<button type="button" class="b-op" role="option" id="b-op-${i}" aria-selected="${i === B.sel}" data-item data-k="nube:${esc(r.contrato)}" data-contrato="${esc(r.contrato)}">${ponerLogo({ simbolo: tk, contrato: r.contrato, icono: r.icono })}
      <span class="crece"><b>${esc(tk)}</b><small>${esc(juntar(sinTexto(r.nombre) ? '' : r.nombre, 'fuera de la lista'))}</small></span><span class="b-der"><span class="num t3 par">cap.${NB}${compacto(r.mcap)}</span></span></button>`]);
  });
  pintarItems(caja, items);
  if (B.sel >= 0) inp.setAttribute('aria-activedescendant', `b-op-${B.sel}`); else inp.removeAttribute('aria-activedescendant');
}
function cerrarBuscador() {
  const inp = $('#buscar');
  inp.value = '';
  B.res = [];
  B.sel = -1;
  B.msg = null;
  B.contrato = null;
  B.nube = [];
  B.qNube = '';
  pintarResultados();
  $('.top').classList.remove('buscando');
  $('#abrir-buscar').setAttribute('aria-expanded', 'false');
}
const totalRes = () => B.res.length + (B.qNube === $('#buscar').value.trim() ? B.nube.length : 0);
$('#buscar').addEventListener('input', () => {
  clearTimeout(B.timer);
  B.msg = null;
  B.timer = setTimeout(() => {
    const q = $('#buscar').value;
    B.res = buscar(q);
    B.sel = B.res.length ? 0 : -1;
    pintarResultados();
    if (B.res.length < 3) buscarFuera(q); else { B.nube = []; B.qNube = ''; }
  }, 150);
});
$('#buscar').addEventListener('keydown', (ev) => {
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const n = totalRes();
    if (!n) return;
    B.sel = (B.sel + (ev.key === 'ArrowDown' ? 1 : -1) + n) % n;
    for (const [i, b] of $$('#b-res .b-op').entries()) b.setAttribute('aria-selected', String(i === B.sel));
    $('#buscar').setAttribute('aria-activedescendant', `b-op-${B.sel}`);
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    clearTimeout(B.timer);
    B.res = buscar($('#buscar').value);
    if (B.contrato) { abrirContrato(B.contrato, $('#buscar')); return; }
    const i = B.sel >= 0 ? B.sel : 0;
    const c = B.res[i];
    const fuera = B.qNube === $('#buscar').value.trim() ? B.nube[i - B.res.length] : null;
    if (c && c.cripto) { cerrarBuscador(); abrirCripto(c.cripto, $('#buscar')); }
    else if (c) { cerrarBuscador(); abrirFicha(clave(c), { origen: $('#buscar') }); }
    else if (fuera) abrirContrato(fuera.contrato, $('#buscar'));
  } else if (ev.key === 'Escape') {
    ev.preventDefault();
    cerrarBuscador();
    $('#buscar').blur();
  }
});

/* ================================================================== monto, app y Ajustes (§4.4 y §6.5 de la v3) */
function cambiarMonto(v) {
  if (!num(v) || v < 1 || v > 100000) return;
  if (v === prefs.monto) return;
  prefs.monto = v;
  trasCambioPerfil();
}
function cambiarApp(a) {
  if (!PLAT[a] || a === prefs.app) return;
  prefs.app = a;
  trasCambioPerfil();
}
function trasCambioPerfil() {
  guardar();
  const t = ahoraServidor();
  for (const c of todas()) { c._est = null; c._salVista = null; c._siL = null; calcular(c, t, true); }
  if (S.vivo) S.vivo.perfil({ m: prefs.monto, app: prefs.app });
  if (S.ficha && !S.ficha.cripto) S.ficha.reintentos = 0;
  pintarTodo(true);
  if (S.ficha && !S.ficha.cripto) programarPedido(ESPERA_FICHA_MS);
}
$('#monto').addEventListener('input', (ev) => { const v = Number(ev.target.value); if (v >= 1 && v <= 100000) cambiarMonto(v); });
$('#monto').addEventListener('change', (ev) => { if (!(Number(ev.target.value) >= 1)) ev.target.value = prefs.monto; });
$('#aj-monto').addEventListener('input', (ev) => { const v = Number(ev.target.value); if (v >= 1 && v <= 100000) cambiarMonto(v); });
document.addEventListener('input', (ev) => {
  if (!S.ficha || S.ficha.cripto) return;
  if (ev.target.id === 'f-monto') {
    const v = Number(ev.target.value);
    if (v >= 1 && v <= 100000) cambiarMonto(v);
  } else if (ev.target.id === 'f-mov') {
    S.ficha.mov = Number(ev.target.value);
    pintarHtml($('#f-mov-texto'), textoMov(S.ficha.c));
  }
});
// Hoja «Ajustes»: monto y app, lapso al abrir, de dónde salen los datos, la pausa larga, ★, instalar y la versión.
const VERSION_PROPIA = (() => {
  const m = document.querySelector('meta[name="radar-version"]');
  return versionDeMeta(m ? m.getAttribute('content') : null, m ? m.getAttribute('data-serie') : null);
})();
function pintarAjustes() {
  marcarControles();
  const sel = $('#aj-lapso');
  if (!sel.options.length) sel.innerHTML = `<option value="">El último que elegí</option>${LAPSOS.map((l) => `<option value="${l.id}">${l.corto}</option>`).join('')}`;
  sel.value = prefs.lapsoAbrir;
  $('#aj-pausa').checked = prefs.pausaLarga;
  $('#aj-version').textContent = VERSION_PROPIA.version ? `Versión ${VERSION_PROPIA.version}` : 'Versión de desarrollo';
  pintarAjustesDatos();
  pintarAjustesSeguidas();
  pintarInstalar();
}
function pintarAjustesDatos() {
  const el = $('#aj-datos');
  if (!el) return;
  let modo = modoJup();
  try { modo = estadoTransporte()?.modo || modo; } catch { /* sin transporte todavía */ }
  const txt = DEMO ? ['Datos: demo', 'Sin red: una grabación de la v2 que se repite.']
    : modo === 'respaldo' ? ['Datos: vía Radar (automático)', `${RESPALDO[motivoRespaldo()][1]}: los precios llegan por la nube de Radar, unos segundos más tarde. Vuelve a directo sola.`]
      : ['Datos: directos', 'Los precios los pide este dispositivo a Jupiter. Si no llega a Jupiter o tu red se queda sin cupo, pasa sola a «vía Radar».'];
  pintarHtml(el, `<b>${esc(txt[0])}</b><span class="t3">${esc(txt[1])}</span>`);
}
function pintarAjustesSeguidas() {
  const el = $('#aj-seg-n');
  if (el) el.textContent = `${S.seguidas.size} de ${MAX_SEGUIDAS} en este dispositivo`;
}
$('#aj-lapso').addEventListener('change', (ev) => {
  prefs.lapsoAbrir = LAPSO[ev.target.value] ? ev.target.value : '';
  guardar();
});
$('#aj-pausa').addEventListener('change', (ev) => {
  prefs.pausaLarga = ev.target.checked;
  guardar();
  try { configurar({ pausaLarga: prefs.pausaLarga }); } catch { /* nada */ }
});
$('#aj-exportar').addEventListener('click', () => {
  let codigo = '';
  try { codigo = exportarSeguidas(); } catch { codigo = ''; }
  if (codigo) copiar(codigo, 'Código copiado');
});
$('#aj-importar').addEventListener('click', () => {
  const caja = $('#aj-importar-caja');
  caja.hidden = !caja.hidden;
  $('#aj-importar').setAttribute('aria-expanded', String(!caja.hidden));
  if (!caja.hidden) $('#aj-codigo').focus();
});
$('#aj-importar-ok').addEventListener('click', () => {
  const v = $('#aj-codigo').value.trim();
  if (!v) return;
  const n = leerCodigoSeguidas(v).length;
  if (!n) { avisoSimple('Ese código no trae monedas válidas'); return; }
  importarCodigo(v);
  $('#aj-codigo').value = '';
  $('#aj-importar-caja').hidden = true;
});
$('#aj-compartir').addEventListener('click', compartirLista);
$('#aj-buscar-version').addEventListener('click', () => buscarActualizacion(true));

/* ================================================================== instalación (§7.6 de Pro) */
const INST = { prompt: null };
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function pintarInstalar() {
  const caja = $('#aj-instalar');
  if (!caja) return;
  if (instalada()) { caja.hidden = true; return; }
  if (INST.prompt) { caja.hidden = false; pintarHtml(caja, '<button type="button" class="btn ancho" data-instalar>Instalar Radar</button>'); return; }
  if (esSafariIos({ ua: navigator.userAgent, toques: navigator.maxTouchPoints || 0, standalone: navigator.standalone === true })) {
    caja.hidden = false;
    pintarHtml(caja, '<p class="t3">Para instalar Radar: toca Compartir y luego «Agregar a inicio».</p>');
    return;
  }
  caja.hidden = true;
}
async function instalar() {
  const p = INST.prompt;
  if (!p) return;
  INST.prompt = null;
  try { await p.prompt(); await p.userChoice; } catch { /* el navegador no lo dejó: no pasa nada */ }
  pintarInstalar();
}
addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  INST.prompt = ev;
  pintarInstalar();
  // Una sola vez, desde la 3.ª visita: un aviso con «Instalar Radar».
  if (avisoInstalar({ visitas: prefs.visitas, avisado: prefs.instalarVisto, hayPrompt: true, instalada: instalada() })) {
    prefs.instalarVisto = true;
    guardar();
    avisoAccion('Instalar Radar', 'Ábrelo como una app, también sin conexión.', 'Instalar Radar', instalar, 12000);
  }
});
addEventListener('appinstalled', () => { INST.prompt = null; pintarInstalar(); });

/* ================================================================== vistas y navegación (§3.5, §3.7 y §6.5 de la v3) */
function vistaValida(v) {
  if (!VISTAS.includes(v)) return 'monedas';
  if (v === 'alertas' && !S.alertas.length) return 'monedas';
  return v;
}
function ponerVista(v, { hash = true, arriba = true } = {}) {
  v = vistaValida(v);
  document.body.dataset.vista = v;
  for (const a of $$('#barra a')) { if (a.dataset.ir === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  if (hash && esMovil() && location.hash !== '#' + v && !/^#(ficha|cripto)=/.test(location.hash)) history.replaceState(history.state, '', '#' + v);
  if (arriba) window.scrollTo(0, 0);
  verCripto();
  requestAnimationFrame(lapsoALaVista);
}
function irA(id) {
  if (esMovil()) { ponerVista(id); return; }
  const s = document.getElementById(id);
  if (s) s.scrollIntoView({ block: 'start', behavior: MQ_QUIETO.matches ? 'auto' : 'smooth' });
  history.replaceState(history.state, '', '#' + id);
}
function leerHash(inicial = false) {
  const h = location.hash;
  const mf = /^#ficha=(.+)$/.exec(h);
  const mc = /^#cripto=([A-Z0-9]{2,10})$/.exec(h);
  if (mf) {
    let k = '';
    try { k = decodeURIComponent(mf[1]); } catch { /* hash raro */ }
    if (k && (!S.ficha || S.ficha.k !== k)) abrirFicha(k);
    return;
  }
  if (mc) { if (!S.ficha || S.ficha.cripto !== mc[1]) abrirCripto(mc[1]); return; }
  if (h.startsWith('#seguir=')) { revisarEnlaceSeguidas(); return; }
  if (S.ficha && dlg.open) { S.porPopstate = true; dlg.close(); S.porPopstate = false; }
  const v = h.slice(1);
  // «/» sin hash abre siempre la lista (Monedas, arriba del todo).
  if (!v) { if (esMovil()) ponerVista('monedas', { hash: false, arriba: !inicial }); return; }
  if (!VISTAS.includes(v)) return;
  if (esMovil()) ponerVista(v, { hash: false, arriba: !inicial });
  else if (inicial) { const s = document.getElementById(v); if (s) s.scrollIntoView({ block: 'start' }); }
}
window.addEventListener('popstate', () => leerHash());
window.addEventListener('hashchange', () => { if (!/^#(ficha|cripto)=/.test(location.hash) || !dlg.open) leerHash(); });
function trasCargar() {
  if (location.hash.length > 1) leerHash(true);
  observarSecciones();
  arribaEnTelefono();
}
// En el teléfono, una vista que llega en el hash (#pump, #cripto…) empieza arriba del todo: si no, el navegador salta
// al ancla de la sección y la cabecera fija tapa la cinta.
function arribaEnTelefono() {
  if (!esMovil() || dlg.open || /^#(ficha|cripto|seguir)=/.test(location.hash)) return;
  window.scrollTo(0, 0);
  requestAnimationFrame(() => { if (!dlg.open) window.scrollTo(0, 0); });
}
addEventListener('load', arribaEnTelefono, { once: true });
function observarSecciones() {
  const mapa = { monedas: 'monedas', todas: 'monedas', cripto: 'cripto', pump: 'pump', mercado: 'mercado', gta: 'mercado', buscado: 'mercado', alertas: 'alertas' };
  const io = new IntersectionObserver((entradas) => {
    if (esMovil()) return;
    for (const e of entradas) {
      if (!e.isIntersecting) continue;
      const id = mapa[e.target.id];
      for (const a of $$('#nav a')) { if (a.dataset.sec === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }
    }
  }, { rootMargin: '-35% 0px -60% 0px' });
  for (const id of Object.keys(mapa)) { const s = document.getElementById(id); if (s) io.observe(s); }
  // Binance solo con la tabla Cripto a la vista (PC); en el teléfono, con la pestaña Cripto.
  new IntersectionObserver((entradas) => {
    for (const e of entradas) S.cr.visible = e.isIntersecting;
    verCripto();
  }, { rootMargin: '200px 0px' }).observe($('#cripto'));
}
// La fila de lapsos: en el PC y la tableta, junto al título; en el teléfono, una fila fija bajo la cabecera (§6.2).
function colocarLapsos() {
  const destino = esMovil() ? $('#fila-lapsos') : $('#cab-lapsos');
  const sel = $('#lapsos');
  if (sel.parentElement !== destino) destino.append(sel);
  requestAnimationFrame(lapsoALaVista);
}
MQ_MOVIL.addEventListener('change', () => {
  ULTIMO.delete($('#tabla-filas'));
  ULTIMO.delete($('#lista-movil'));
  S.ordenTabla = null;
  colocarLapsos();
  if (S.hay) { pintarTabla(true); pintarCuantas(); }
  ponerVista(document.body.dataset.vista || 'monedas', { hash: false, arriba: false });
});
// Alto real de la cabecera (y de la fila de lapsos en el teléfono): la fila de títulos de la tabla se pega debajo, y
// el scroll-padding de la página lo usa para que lo enfocado no quede tapado. Con poco alto (teléfono en horizontal)
// la cabecera sigue fija y solo la fila de lapsos se desplaza con la página. --th-alto es el alto de esa fila de
// títulos (crece con la letra o con el puntero grueso): lo enfocado dentro de la tabla queda por debajo.
const cabecera = $('#cabecera');
function fijarAlto() {
  const fija = getComputedStyle(cabecera).position === 'sticky';
  const raiz = document.documentElement.style;
  raiz.setProperty('--cab-alto', (fija ? cabecera.offsetHeight : 0) + 'px');
  const fl = $('#fila-lapsos');
  const flFija = fl.offsetHeight && getComputedStyle(fl).position === 'sticky';
  raiz.setProperty('--lapsos-alto', (flFija ? fl.offsetHeight : 0) + 'px');
  const th = $('#tabla-cab');
  if (th && th.offsetHeight) raiz.setProperty('--th-alto', th.offsetHeight + 'px');
}
new ResizeObserver(fijarAlto).observe(cabecera);
new ResizeObserver(fijarAlto).observe($('#fila-lapsos'));
new ResizeObserver(fijarAlto).observe($('#tabla-cab'));
matchMedia('(max-height: 500px)').addEventListener('change', fijarAlto);
// El texto del buscador se acorta si no cabe entero (p. ej. a 1280 px el campo mide unos 190 px).
const regla = document.createElement('canvas').getContext('2d');
function ajustarPlaceholder() {
  const i = $('#buscar');
  if (!i.clientWidth) return;
  const largo = 'Buscar moneda o contrato';
  const cs = getComputedStyle(i);
  regla.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const p = regla.measureText(largo).width <= i.clientWidth ? largo : 'Moneda o contrato';
  if (i.placeholder !== p) i.placeholder = p;
}
new ResizeObserver(ajustarPlaceholder).observe($('#buscar'));
document.fonts.ready.then(ajustarPlaceholder);

/* ================================================================== eventos */
$('#estado').addEventListener('click', () => {
  if (S.conexion === 'pausa') { try { despertar(); } catch { /* nada */ } }
  const pop = $('#pop-fuentes');
  pop.hidden = !pop.hidden;
  $('#estado').setAttribute('aria-expanded', String(!pop.hidden));
  if (!pop.hidden) pintarPop();
});
$('#abrir-buscar').addEventListener('click', () => {
  const top = $('.top');
  top.classList.toggle('buscando');
  const abierto = top.classList.contains('buscando');
  $('#abrir-buscar').setAttribute('aria-expanded', String(abierto));
  if (abierto) $('#buscar').focus(); else cerrarBuscador();
});
for (const id of ['#abrir-ajustes', '#abrir-ajustes-pc']) {
  $(id).addEventListener('click', () => { pintarAjustes(); try { $('#ajustes').showModal(); } catch { /* sin diálogo */ } if (hayAvisos()) capaAvisos(true); });
}
// Al cerrarse la ficha o la hoja, los avisos vuelven a su sitio (dentro de un diálogo cerrado no se verían).
for (const d of [dlg, $('#ajustes')]) d.addEventListener('close', () => { if (hayAvisos() || $('#avisos').parentElement === d) capaAvisos(hayAvisos()); });
$('#ver-todas').addEventListener('click', () => { S.tablaCompleta = true; pintarTabla(false); });
for (const sel of ['#plataforma', '#aj-app']) {
  $(sel).addEventListener('click', (ev) => { const b = ev.target.closest('button[data-app]'); if (b) cambiarApp(b.dataset.app); });
}
$('#lapsos').addEventListener('keydown', (ev) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) return;
  ev.preventDefault();
  const bs = $$('#lapsos button[data-lapso]');
  let i = bs.findIndex((b) => b.dataset.lapso === prefs.lapso);
  if (ev.key === 'Home') i = 0; else if (ev.key === 'End') i = bs.length - 1;
  else i = (i + (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1) + bs.length) % bs.length;
  cambiarLapso(bs[i].dataset.lapso);
  $(`#lapsos button[data-lapso="${prefs.lapso}"]`)?.focus();
});
function cambiarLapso(w) {
  if (!LAPSO[w] || w === prefs.lapso) return;
  prefs.lapso = w;
  if (prefs.orden === 'g' || prefs.orden === 'g2' || prefs.orden === 'vol' || prefs.orden === 'pc') prefs.orden = 'veredicto';
  guardar();
  if (S.vivo) S.vivo.lapso(w);
  if (S.cr.con) S.cr.con.lapso(w);
  pintarLapsos();
  pintarTodo(true);
  lapsoALaVista();
  const f = S.ficha;
  if (f && !f.cripto) { avisarFoco(); pedirVelasFicha(f); }
  if (f && f.cripto) pedirVelasCripto(false);
}
for (const t of ['pointerdown', 'wheel', 'touchstart']) {
  document.addEventListener(t, (ev) => {
    S.tInteraccion = Date.now();
    S.tocada = true;
    if (ev.target.closest && ev.target.closest('#movers, #tabla-filas, #lista-movil, #pump-lista')) S.tToque = performance.now();
    if (S.ficha && S.ficha.parada) { S.ficha.parada = false; programarPedido(0); }
  }, { passive: true, capture: true });
}
document.addEventListener('keydown', () => { S.tInteraccion = Date.now(); S.tocada = true; if (S.ficha && S.ficha.parada) { S.ficha.parada = false; programarPedido(0); } }, { capture: true });
document.addEventListener('visibilitychange', () => {
  verCripto();
  if (document.hidden) { if (ACT) ACT.revisar(); return; }
  S.tInteraccion = Date.now();
  if (S.ficha && S.ficha.parada) { S.ficha.parada = false; programarPedido(0); }
  buscarActualizacion(false);
});
addEventListener('scroll', () => { clearTimeout(S.tScroll); S.tScroll = setTimeout(informarVisibles, 400); }, { passive: true });
// En las filas que se deslizan de lado (la cinta, las pestañas y los lapsos), lo que recibe el foco con Tab se ve
// entero: el navegador no las desliza si el control ya asoma un poco por el borde. Solo con Tab: el foco que se
// devuelve tras repintar (con preventScroll) nunca mueve la página.
let tTab = -1e9;
document.addEventListener('keydown', (ev) => { if (ev.key === 'Tab') tTab = performance.now(); }, { capture: true });
document.addEventListener('focusin', (ev) => {
  const t = ev.target;
  if (performance.now() - tTab > 500 || !(t instanceof Element) || !t.closest('#cinta, #tabs, #lapsos')) return;
  tTab = -1e9;
  t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
// El título del precio («Precio en USD de hace 4 s») se calcula al pasar el ratón: así no se repinta cada segundo.
document.addEventListener('pointerover', (ev) => {
  const v = ev.target.closest && ev.target.closest('.vivo[data-t]');
  if (!v) return;
  const t = Number(v.dataset.t);
  if (v.dataset.v !== '' && !precioFiable(Number(v.dataset.v))) v.title = 'Precio no fiable';
  else v.title = num(t) && v.dataset.t !== '' ? `Precio en USD de ${hace(t)}` : 'Sin precio reciente';
});
document.addEventListener('click', async (ev) => {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  if (!t.closest('#estado') && !t.closest('#pop-fuentes') && !$('#pop-fuentes').hidden) { $('#pop-fuentes').hidden = true; $('#estado').setAttribute('aria-expanded', 'false'); }
  if (!t.closest('#buscar-caja') && !t.closest('#abrir-buscar') && !$('#b-res').hidden) $('#b-res').hidden = true;
  if (t.closest('[data-cerrar-aviso]')) { quitarAviso(t.closest('.aviso')); return; }
  if (t.closest('[data-accion]')) return;
  const ir = t.closest('[data-ir]');
  if (ir && !ir.closest('#cinta') && (ir.closest('#barra') || ir.classList.contains('marca'))) {
    ev.preventDefault();
    if (ir.classList.contains('marca') && !esMovil()) { window.scrollTo({ top: 0, behavior: MQ_QUIETO.matches ? 'auto' : 'smooth' }); history.replaceState(history.state, '', location.pathname + location.search); return; }
    ponerVista(ir.dataset.ir);
    return;
  }
  if (ir && ir.closest('#cinta')) { ev.preventDefault(); irA(ir.dataset.ir); return; }
  if (t.closest('[data-compartir-lista]')) { compartirLista(); return; }
  const comp = t.closest('[data-compartir]');
  if (comp) { compartirFicha(comp.dataset.compartir); return; }
  const compC = t.closest('[data-compartir-cripto]');
  if (compC) { compartirCripto(compC.dataset.compartirCripto); return; }
  if (t.closest('[data-instalar]')) { instalar(); return; }
  if (t.closest('[data-mas-lapsos]') && S.ficha) { S.ficha.mas = !S.ficha.mas; parcharFicha(); $('#f-cuerpo [data-mas-lapsos]')?.focus(); return; }
  if (t.closest('[data-trades]') && S.ficha) { S.ficha.trades = true; avisarFoco(); parcharFicha(); return; }
  const cr = t.closest('[data-cripto]');
  if (cr && !t.closest('a')) {
    const enBusqueda = !!cr.closest('#b-res');
    if (enBusqueda) cerrarBuscador();
    abrirCripto(cr.dataset.cripto, enBusqueda ? $('#buscar') : cr);
    return;
  }
  const filtro = t.closest('[data-filtro]');
  if (filtro) {
    prefs.filtro = filtro.dataset.filtro;
    S.tablaCompleta = false;
    $('#movers').classList.remove('abierta');
    guardar();
    pintarTabs();
    pintarMovers(true);
    pintarTabla(true);
    pintarCuantas();
    S.tOrden = performance.now();
    if (!filtro.closest('#tabs')) $('#tabs').querySelector(`[data-filtro="${CSS.escape(prefs.filtro)}"]`)?.focus();
    return;
  }
  const lapso = t.closest('[data-lapso]');
  if (lapso) { cambiarLapso(lapso.dataset.lapso); return; }
  const orden = t.closest('[data-orden]');
  if (orden) {
    const id = orden.dataset.orden;
    prefs.dir = prefs.orden === id ? -prefs.dir : ORDENES[id].dir;
    prefs.orden = id;
    guardar();
    S.tablaCompleta = false;
    pintarTabla(true);
    pintarCuantas();
    $(`#tabla-cab [data-orden="${id}"]`)?.focus();
    return;
  }
  const om = t.closest('[data-om]');
  if (om) { prefs.ordenM = om.dataset.om; guardar(); pintarTabla(true); pintarCuantas(); return; }
  const seg = t.closest('[data-seguir]');
  if (seg) { seguir(seg.dataset.seguir); return; }
  const mas = t.closest('[data-mas]');
  if (mas) {
    const id = mas.dataset.mas;
    S.abiertas.add(id);
    if (id === 'movers') { $('#movers').classList.add('abierta'); mas.remove(); return; }
    if (id === 'alertas') pintarAlertas();
    return;
  }
  const porque = t.closest('[data-porque]');
  if (porque && S.ficha) { S.ficha.porque = !S.ficha.porque; parcharFicha(); $('#f-cuerpo [data-porque]')?.focus(); return; }
  const cop = t.closest('[data-copiar]');
  if (cop) { copiar(cop.dataset.copiar, 'Contrato copiado'); return; }
  const mon = t.closest('[data-monto]');
  if (mon) { cambiarMonto(Number(mon.dataset.monto)); return; }
  if (t.closest('[data-reintentar]')) { S.tError = Date.now(); alRonda(); return; }
  if (t.closest('[data-cerrar]')) { dlg.close(); return; }
  if (t.closest('[data-cerrar-hoja]')) { $('#ajustes').close(); return; }
  const con = t.closest('[data-contrato]');
  if (con) { abrirContrato(con.dataset.contrato, $('#buscar')); return; }
  if (t.closest('a, input, label, select')) return;
  const el = t.closest('[data-k]');
  if (el && !el.closest('#cinta')) {
    const origen = el.closest('[data-item]') || el;
    if (el.closest('#b-res')) cerrarBuscador();
    if (el.closest('.aviso')) quitarAviso(el.closest('.aviso'));
    if (el.closest('#gta-lista') && !el.classList.contains('clic')) return;
    abrirFicha(el.dataset.k, { origen });
  }
});
document.addEventListener('keydown', (ev) => {
  const t = ev.target;
  const enCampo = t.matches && t.matches('input, textarea, select');
  if ((ev.key === 'Enter' || ev.key === ' ') && t.matches && t.matches('[role="button"][data-k], [role="button"][data-cripto]') && !enCampo) {
    ev.preventDefault();
    if (t.dataset.cripto) abrirCripto(t.dataset.cripto, t); else abrirFicha(t.dataset.k, { origen: t });
    return;
  }
  if (ev.key === 'Escape') {
    if (!$('#pop-fuentes').hidden) { $('#pop-fuentes').hidden = true; $('#estado').setAttribute('aria-expanded', 'false'); $('#estado').focus(); }
    if ($('.top').classList.contains('buscando') && !dlg.open) cerrarBuscador();
    return;
  }
  if (enCampo || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.key === '/') {
    ev.preventDefault();
    if (dlg.open) dlg.close();
    if (esMovil()) { $('.top').classList.add('buscando'); $('#abrir-buscar').setAttribute('aria-expanded', 'true'); }
    $('#buscar').focus();
  } else if (ev.key === '[' || ev.key === ']') {
    const ids = LAPSOS.map((l) => l.id);
    const i = ids.indexOf(prefs.lapso);
    cambiarLapso(ids[(i + (ev.key === ']' ? 1 : -1) + ids.length) % ids.length]);
  } else if (S.ficha && !S.ficha.cripto && ev.key === 'c' && S.ficha.c.contrato) {
    copiar(S.ficha.c.contrato, 'Contrato copiado');
  } else if (S.ficha && !S.ficha.cripto && ev.key === 'o') {
    const c = S.ficha.c;
    const ca = encodeURIComponent(c.contrato);
    const u = prefs.app === 'pumpfun' && c._pump ? `https://pump.fun/coin/${ca}` : `https://fomo.family/tokens/solana/${ca}`;
    window.open(u, '_blank', 'noopener,noreferrer');
  }
});
// Logos: si cargan, se ven encima del monograma; si fallan, se quitan y queda el monograma.
document.addEventListener('load', (ev) => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement) || !img.parentElement || !img.parentElement.classList.contains('logo')) return;
  img.classList.add('ok');
  img.parentElement.classList.add('cargado');
  S.logosOk.add(img.getAttribute('src'));
}, true);
document.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement) || !img.parentElement || !img.parentElement.classList.contains('logo')) return;
  S.logosMal.add(img.getAttribute('src'));
  img.parentElement.classList.remove('con-img', 'cargado');
  img.remove();
}, true);
async function copiar(texto, bien = 'Copiado') {
  let ok = false;
  try {
    if (isSecureContext && navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(texto); ok = true; }
  } catch { /* se prueba de otra forma */ }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = texto;
      ta.setAttribute('readonly', '');
      ta.className = 'sr';
      const capa = dlg.open ? dlg : $('#ajustes').open ? $('#ajustes') : document.body;
      capa.append(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  avisoSimple(ok ? bien : 'No se pudo copiar · mantén pulsado el texto para copiarlo', ok ? 2000 : 4000);
}

/* ================================================================== reloj (1 s) */
function tic() {
  if (document.hidden) return;
  pintarPulso();
  if (!S.hay) { pintarSinDatos(); return; }
  const t = ahoraServidor();
  for (const c of todas()) calcular(c, t, false);
  pintarVivo();
  if (!$('#pop-fuentes').hidden) pintarPop();
}
function relojLento() {
  if (document.hidden || !S.hay) return;
  for (const el of $$('time[data-hace]')) { const t = Number(el.dataset.hace); if (num(t)) el.textContent = hace(t); }
  $('#barra-alertas').textContent = recientes() ? String(Math.min(99, recientes())) : '';
  pintarPie();
  informarVisibles();
}

/* ================================================================== la PWA siempre al día (§7.3 de Pro, con actualizar.js) */
let ACT = null;
let REG = null;
const hayDialogo = () => dlg.open || $('#ajustes').open;
async function borrarTodo() {
  try { if (REG) await REG.unregister(); } catch { /* nada */ }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* nada */ }
}
function avisarActualizacion(tipo, accion) {
  if (tipo === 'nueva') avisoAccion('Nueva versión', 'Toca para usarla ahora.', 'Actualizar', accion);
  else if (tipo === 'cerrar') avisoAccion('Hay una versión nueva', 'Cierra y vuelve a abrir Radar para usarla.', 'Entendido', () => {});
  else if (tipo === 'actualizado') avisoSimple('Radar se actualizó', AVISO_ACTUALIZADO_MS);
}
// La versión del SW nuevo (por MessageChannel, §7.2): así cada versión provoca como mucho una recarga.
function versionDeSw(sw) {
  return new Promise((ok) => {
    if (!sw) { ok(null); return; }
    const canal = new MessageChannel();
    const t = setTimeout(() => ok(null), 1500);
    canal.port1.onmessage = (ev) => { clearTimeout(t); ok(ev.data && typeof ev.data.version === 'string' ? ev.data.version : null); };
    try { sw.postMessage({ tipo: 'VERSION' }, [canal.port2]); } catch { clearTimeout(t); ok(null); }
  });
}
function buscarActualizacion(forzar) {
  if (DEMO) return;
  if (REG) REG.update().catch(() => { /* sin red: la próxima vez */ });
  leerVersion({ forzar }).then((d) => {
    if (d && ACT) ACT.alVersionJson(d);
    // La serie de version.json frente a la de la página: «Hay una versión nueva: se está instalando» o «Ya tienes la
    // última versión» (nunca «la última» justo antes de «Nueva versión»).
    if (forzar) avisoSimple(textoBuscar(esObj(d) ? d.serie : null, VERSION_PROPIA.serie), 3000);
  }).catch(() => { if (forzar) avisoSimple(textoBuscar(null, null), 3000); });
}
function alVersion(d) {
  if (!esObj(d)) return;
  if (ACT) ACT.alVersionJson(d);
  // Avisos cortos de version.json («Mantenimiento: …»), una vez por texto.
  const avisos = Array.isArray(d.avisos) ? d.avisos.filter((a) => typeof a === 'string' && a.trim()).slice(0, 2) : [];
  const firma = avisos.join('|');
  if (firma && firma !== S.avisosVersion) { S.avisosVersion = firma; for (const a of avisos) avisoSimple(a, 8000); }
}
function registrarSW() {
  ACT = new Actualizador({
    version: VERSION_PROPIA.version, serie: VERSION_PROPIA.serie, sesion,
    recargar: () => location.reload(), borrarTodo, avisar: avisarActualizacion, ahoraMs: () => Date.now(),
    pagina: () => ({ oculta: document.hidden, tocada: S.tocada, msSinTocar: Date.now() - S.tInteraccion, fichaAbierta: !!S.ficha, dialogoAbierto: hayDialogo() }),
  });
  ACT.alCargar();
  try {
    if (DEMO || !('serviceWorker' in navigator) || !isSecureContext) return;
    const sw = navigator.serviceWorker;
    // Si había un SW al mando se mira en cada cambio, no solo al cargar: en la primera visita (o tras Ctrl+Mayús+R) el
    // primer SW toma el control, y el siguiente cambio ya es de verdad una versión nueva.
    let habia = !!sw.controller;
    sw.addEventListener('controllerchange', async () => {
      const antes = habia;
      habia = true;
      const nueva = await versionDeSw(sw.controller);
      ACT.alCambioControlador({ habiaControlador: antes, nueva });
    });
    sw.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      REG = reg;
      const mirar = (w) => {
        if (!w) return;
        // Se le pregunta su VERSION: si es la de la página (la interfaz llegó ya de la red), no hay nada que ofrecer.
        const ver = async () => {
          if (w.state !== 'installed' || !sw.controller || reg.waiting !== w) return;
          const v = await versionDeSw(w);
          if (w.state === 'installed' && reg.waiting === w) ACT.alEnEspera(w, v);
        };
        w.addEventListener('statechange', ver);
        ver();
      };
      mirar(reg.waiting);
      mirar(reg.installing);
      reg.addEventListener('updatefound', () => mirar(reg.installing));
      reg.update().catch(() => {});
      setInterval(() => { if (!document.hidden) reg.update().catch(() => {}); }, BUSCAR_SW_MS);
      // Si el aviso «Nueva versión» sigue sin tocar, se vuelve a mirar cada minuto si ya se puede cambiar sin preguntar.
      setInterval(() => ACT.revisar(), 60000);
    }).catch(() => { /* sin SW: la web funciona igual */ });
  } catch { /* idem */ }
}

/* ================================================================== arranque */
const MANEJADORES = {
  hola: () => {},
  precios: alPrecios,
  actividad: alActividad,
  ronda: () => { alRonda(); },
  alerta: alAlerta,
  fuentes: alFuentes,
  ping: () => {},
  conexion: alConexion,
  ventanas: alVentanas,
  version: alVersion,
};
colocarLapsos();
fijarAlto();
{
  // «/» sin hash abre siempre la lista; con #pump, #cripto… (atajos del manifest) abre esa vista.
  const h = location.hash.slice(1);
  ponerVista(VISTAS.includes(h) ? h : 'monedas', { hash: false, arriba: false });
}
pintarLapsos();
marcarControles();
pintarPulso();
registrarSW();
S.tError = Date.now();
procesar(await cargarEstado());
S.vivo = conectar(MANEJADORES, { m: prefs.monto, app: prefs.app });
S.vivo.lapso(prefs.lapso);
try { if (prefs.pausaLarga) configurar({ pausaLarga: true }); } catch { /* nada */ }
if (!DEMO) {
  S.cr.con = conectarCripto({ meta: alMetaCripto, precios: alPreciosCripto, ventanas: alVentanasCripto });
  S.cr.con.lapso(prefs.lapso);
  verCripto();
}
if (location.hash.startsWith('#seguir=')) revisarEnlaceSeguidas();
setInterval(tic, 1000);
setInterval(relojLento, 15000);
