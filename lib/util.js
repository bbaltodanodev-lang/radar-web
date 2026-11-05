// Utilidades compartidas por las funciones de Radar. Copia en JavaScript de las de monitor.py.
import { ahora as reloj } from './reloj.js';

/** Segundos epoch (el reloj de lib/reloj.js, que las pruebas pueden simular). */
export const ahora = () => reloj();

/** Convierte a número; null si no se puede (como num() del monitor). */
export function num(x) {
  if (x === null || x === undefined || x === '' || typeof x === 'object') return null;
  const valor = Number(x);
  return Number.isFinite(valor) ? valor : null;
}

/** Quita caracteres de control y recorta: los nombres de tokens los elige cualquiera. */
export function limpiar(texto, largo = 80) {
  const limpio = String(texto || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  const letras = Array.from(limpio);
  return letras.length <= largo ? limpio : letras.slice(0, largo - 1).join('') + '…';
}

export const normalizar = (texto) => String(texto || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function escalon(valor, tramos) {
  for (const [minimo, puntos] of tramos) if ((valor || 0) >= minimo) return puntos;
  return 0;
}

export const fmtPct = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(1) + '%');

export function fmtEdad(horas) {
  if (horas == null) return '—';
  if (horas < 1) return `${Math.max(1, Math.round(horas * 60))} min`;
  if (horas < 48) return `${horas.toFixed(0)} h`;
  return `${(horas / 24).toFixed(0)} d`;
}

/** Segundos desde 1970 de una fecha ISO; null si no es válida. */
export function segundosIso(texto) {
  const t = Date.parse(String(texto));
  return Number.isFinite(t) ? t / 1000 : null;
}
