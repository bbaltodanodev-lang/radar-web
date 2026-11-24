// Radar · los 10 lapsos de «¿Cuánto habría ganado?» (diseno/spec-lapsos-dinero.md §4.2).
// El mismo archivo, byte a byte, en monitor/web/v3/, monitor/web/ y radar-web/web/. Importa ./modelo.js, que no cambia.
// Puro: sin DOM, sin red y sin reloj. Ninguna función lanza.
import * as M from './modelo.js';

const NB = '\u00a0';
export const LAPSOS = Object.freeze([
  { id: 'm1', corto: '1 min', chip: '1m', s: 60 },
  { id: 'm5', corto: '5 min', chip: '5m', s: 300, base: true },
  { id: 'm15', corto: '15 min', chip: '15m', s: 900 },
  { id: 'm30', corto: '30 min', chip: '30m', s: 1800 },
  { id: 'h1', corto: '1 h', chip: '1h', s: 3600, base: true },
  { id: 'h4', corto: '4 h', chip: '4h', s: 14400 },
  { id: 'h6', corto: '6 h', chip: '6h', s: 21600, base: true },
  { id: 'h12', corto: '12 h', chip: '12h', s: 43200 },
  { id: 'h24', corto: '24 h', chip: '24h', s: 86400, base: true },
  { id: 'd7', corto: '7 d', chip: '7d', s: 604800 },
].map((l) => Object.freeze({ ...l, corto: l.corto.replace(' ', NB), h: l.s / 3600, base: l.base === true })));
export const LAPSO = Object.freeze(Object.fromEntries(LAPSOS.map((l) => [l.id, l])));
export const CORTOS = Object.freeze(['m1', 'm15', 'm30']);       // salen del Historial
export const SOLO_FICHA = Object.freeze(['h4', 'h12', 'd7']);    // en la lista, «abre la ficha»

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const esObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** El lapso de la clave l, o null. Solo claves propias de texto: así una clave rara nunca lanza ni lee el prototipo. */
const lapso = (l) => (typeof l === 'string' && Object.prototype.hasOwnProperty.call(LAPSO, l) ? LAPSO[l] : null);

/** p0 válido: un número finito > 0. Los precios rotos se filtran al entrar (§2.5), no aquí. */
export function p0Valido(p0) { return num(p0) && p0 > 0; }
/** p0 a partir de un cambio en %: precio / (1 + pct/100); null si pct ≤ −100. */
export function p0DeCambio(precio, pct) {
  if (!(num(precio) && precio > 0 && num(pct) && pct > -100)) return null;
  const p0 = precio / (1 + pct / 100);
  return p0Valido(p0) ? p0 : null;
}
/** Cambio en % de p0 a precio; null si falta algo. */
export function cambioPct(precio, p0) {
  if (!(num(precio) && precio > 0 && p0Valido(p0))) return null;
  const v = (precio / p0 - 1) * 100;
  return num(v) ? v : null;
}
/** ¿Es la moneda más joven que el lapso? (edad_h < horas del lapso; sin edad, no). */
export function masJoven(edadH, l) { const L = lapso(l); return num(edadH) && L ? edadH < L.h : false; }
/** Ganancia o pérdida en USD si hubieras entrado con m cuando el precio era p0, con todas las comisiones de la app:
 *  siHubieras() sobre una copia del ent con hist.h1 = p0 (sin c_* ni edad), leyendo la casilla h1. */
export function dineroHace(ent, p0, m, app, solUsd, cfg) {
  try {
    if (!esObj(ent) || !p0Valido(p0)) return null;
    const copia = { ...ent, hist: { m5: null, h1: p0, h6: null, h24: null },
      c_m5: null, c_h1: null, c_h6: null, c_h24: null, edad_h: null };
    const r = M.siHubieras(copia, m, app, solUsd, cfg).h1;
    return num(r) ? r : null;
  } catch { return null; }
}
/** Desvío desde el que el precio de entonces va con «≈»: 15 s en 1 min, 60 s hasta 50 min, 2 % del lapso después. */
export function limiteAprox(s) { return num(s) && s > 0 ? Math.max(Math.min(60, 0.25 * s), 0.02 * s) : 60; }
/** Lo más lejos que puede estar el precio de entonces: 60 s en 1 min, 120 s hasta 20 min, 10 % del lapso después. */
export function tolerancia(s) { return num(s) && s > 0 ? Math.max(Math.min(120, s), 0.1 * s) : 120; }
/** ¿Es aproximado el precio de la hora tRef para el lapso l, contando desde tBase (la hora del precio de ahora)? */
export function aproxDe(tRef, tBase, l) {
  const L = lapso(l);
  if (!L || !num(tRef) || !num(tBase)) return false;
  return Math.abs(tRef - (tBase - L.s)) > limiteAprox(L.s);
}
/** Segundos que faltan para tener el lapso l si Radar sigue la moneda sin cortes desde t0 (null si no falta nada o
 *  si no se sabe desde cuándo). */
export function faltanS(t0, tBase, l) {
  const L = lapso(l);
  if (!L || !num(tBase) || !num(t0)) return null;
  const falta = L.s - Math.max(0, tBase - t0);
  return falta > 0 ? falta : null;
}
/** «3 h 40 min», «2 d» (la duracion() de Radar Pro). Redondea primero al minuto: nunca «3 h 60 min» ni «60 min». */
export function duracion(s) {
  if (!num(s) || s < 0) return '';
  const tm = Math.max(1, Math.round(s / 60));
  if (tm < 60) return tm + NB + 'min';
  const h = Math.floor(tm / 60);
  const mi = tm - h * 60;
  return h < 48 ? `${h}${NB}h${mi ? ` ${mi}${NB}min` : ''}` : `${Math.round(h / 24)}${NB}d`;
}
/** «faltan 14 min» hasta 89 min; después, «faltan 2 h 40 min» o «faltan 7 d». Redondea hacia arriba al minuto. */
export function textoFaltan(seg) {
  if (!num(seg) || seg <= 0) return '';
  const min = Math.ceil(seg / 60);
  return 'faltan ' + (min < 90 ? `${min}${NB}min` : duracion(min * 60));
}
/** «ganabas» o «perdías» con la misma regla que dinero(): lo que redondea a $0,00 (|g| < 0,005) dice «ganabas». */
export function ganabas(g) { return num(g) && (g >= 0 || Math.round(Math.abs(g) * 100) === 0); }
/** Grandes de Pro: monto × cambio, sin comisiones (null si falta algo o si se desborda). */
export function sinComisiones(m, pct) {
  const v = num(m) && m > 0 && num(pct) && pct > -100 ? m * pct / 100 : null;
  return num(v) ? v : null;
}
