// Tope por cliente de api/radar.js (punto 9 de la revisión de seguridad): las respuestas del CDN no llegan aquí, pero
// una consulta distinta en cada petición (otro contrato, otra búsqueda) sí, y gastaría el cupo de las fuentes que
// comparten todas las visitas. Cada instancia cuenta las peticiones de cada IP por minuto; al pasar del tope, 429.
//
// - La IP sale solo de las cabeceras que pone Vercel (x-vercel-forwarded-for, x-real-ip): sin ellas (npm run dev,
//   las pruebas) no hay tope. Nunca se guarda la IP en claro ni se escribe en el registro: solo un hash en memoria.
// - El mapa se vacía al pasar de MAX_CLIENTES, para que no crezca sin fin.
import { createHash } from 'node:crypto';
import { ahora } from './reloj.js';

export const POR_MINUTO = 120;
const MAX_CLIENTES = 5000;

let cuentas = new Map();

function ipDe(request) {
  const h = request?.headers;
  if (!h || typeof h.get !== 'function') return null;
  const v = h.get('x-vercel-forwarded-for') || h.get('x-real-ip') || '';
  const ip = v.split(',')[0].trim();
  return ip ? ip.slice(0, 64) : null;
}

/** null si la petición entra; si no, los segundos hasta que vuelva a haber hueco. */
export function excedido(request, t = ahora()) {
  const ip = ipDe(request);
  if (!ip) return null;
  const k = createHash('sha256').update(ip).digest('base64url').slice(0, 16);
  const minuto = Math.floor(t / 60);
  let c = cuentas.get(k);
  if (!c || c.minuto !== minuto) {
    if (!c && cuentas.size >= MAX_CLIENTES) cuentas = new Map();
    c = { minuto, n: 0 };
    cuentas.set(k, c);
  }
  c.n += 1;
  return c.n > POR_MINUTO ? Math.max(1, Math.ceil((minuto + 1) * 60 - t)) : null;
}

/** Vacía los contadores (solo las pruebas). */
export function reiniciarPorCliente() {
  cuentas = new Map();
}
