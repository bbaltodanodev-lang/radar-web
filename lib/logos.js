// Logos de las monedas servidos desde la propia web (/api/logo): el navegador no pide imágenes a decenas de
// sitios ajenos (sin cookies de terceros ni bloqueos) y cada logo pesa ~1 KB. /api/estado firma cada URL
// con LOGO_SECRETO (variable de entorno de Vercel) y /api/logo solo sirve las firmadas: nadie puede usarlo de proxy.
import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRETO = process.env.LOGO_SECRETO || (process.env.VERCEL ? '' : 'solo-para-pruebas-locales');

const firma = (url) => createHmac('sha256', SECRETO).update(url).digest('base64url').slice(0, 22);

export function firmaValida(url, recibida) {
  if (!SECRETO || !url || typeof recibida !== 'string') return false;
  const esperada = Buffer.from(firma(url)), dada = Buffer.from(recibida);
  return esperada.length === dada.length && timingSafeEqual(esperada, dada);
}

export const iniciales = (simbolo) => String(simbolo || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 2).toUpperCase();

/** La URL del logo servido desde aquí, o '' si no hay (la web pone las iniciales). */
export function urlLogo(icono, simbolo) {
  if (!SECRETO || typeof icono !== 'string' || !icono.startsWith('https://')) return '';
  const ini = iniciales(simbolo);
  return `/api/logo?u=${encodeURIComponent(icono)}&f=${firma(icono)}${ini ? `&i=${ini}` : ''}`;
}
