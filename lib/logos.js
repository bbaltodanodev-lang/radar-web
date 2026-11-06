// Logos de las monedas servidos desde la propia web (/api/logo): el navegador no pide imágenes a decenas de
// sitios ajenos (sin cookies de terceros ni bloqueos) y cada logo pesa ~1 KB. /api/estado firma cada URL
// con LOGO_SECRETO (variable de entorno de Vercel) y /api/logo solo sirve las firmadas: nadie puede usarlo de proxy.
//
// Revisión (S2 y S3):
// - La firma cubre el original y las iniciales («i»), y cada logo tiene una sola URL válida (consultaLogo): sin
//   parámetros de más, sin repetir y sin otro orden ni otra codificación. Si no, cada variante sería otra entrada
//   del CDN y otra descarga del original.
// - El original solo se pide por https, al puerto de siempre, a un nombre de dominio público (hostSeguro) que
//   resuelve solo a IPs públicas (ipPublica), y las redirecciones se siguen a mano (como mucho 3), comprobando cada
//   salto antes de pedirlo. Queda una carrera teórica entre la comprobación del DNS y la conexión (DNS rebinding):
//   la respuesta nunca vuelve a quien pide (sale un WebP de 48 px o las iniciales).
import { createHmac, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const SECRETO = process.env.LOGO_SECRETO || (process.env.VERCEL ? '' : 'solo-para-pruebas-locales');

const firma = (url, ini) => createHmac('sha256', SECRETO).update(JSON.stringify([url, ini])).digest('base64url').slice(0, 22);

/** ¿`recibida` es la firma de este original con estas iniciales? */
export function firmaValida(url, ini, recibida) {
  if (!SECRETO || !url || typeof ini !== 'string' || typeof recibida !== 'string') return false;
  const esperada = Buffer.from(firma(url, ini)), dada = Buffer.from(recibida);
  return esperada.length === dada.length && timingSafeEqual(esperada, dada);
}

/** Las 2 primeras letras o cifras, en mayúsculas: las mismas del monograma de la web (iniciales() de web/app.js). */
export const iniciales = (texto) => [...String(texto || '').replace(/^\$/, '').replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 2)
  .join('').toUpperCase();

// Como encodeURIComponent, pero también !'()*: así el navegador no toca la consulta y la URL llega tal cual.
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** La única consulta que acepta /api/logo para un original y unas iniciales («» si no hay). */
export const consultaLogo = (icono, ini) => `u=${codificar(icono)}&f=${firma(icono, ini)}${ini ? `&i=${codificar(ini)}` : ''}`;

/** La URL del logo servido desde aquí, o '' si no hay (la web pone su monograma). Las iniciales son las del símbolo
 *  o, si no tiene letras ni cifras (la nube manda «?»), las del contrato, como el monograma de la web. */
export function urlLogo(icono, simbolo, contrato = '') {
  if (!SECRETO || typeof icono !== 'string' || !hostSeguro(icono)) return '';
  try {
    return `/api/logo?${consultaLogo(icono, iniciales(simbolo) || iniciales(contrato))}`;
  } catch {
    return ''; // texto con un surrogate suelto: encodeURIComponent no lo admite
  }
}

// ------------------------------------------------------------------ a dónde se puede pedir el original (S3)
// Nombres que apuntan a la propia máquina o a una red interna (también con un punto final: «localhost.»).
const INTERNOS = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home\.arpa|nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me)$/i;

/** El host de una URL de logo si se puede pedir (https, puerto de siempre, sin usuario y con un nombre de dominio
 *  público); si no, ''. */
export function hostSeguro(direccion) {
  let u;
  try {
    u = new URL(direccion);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return '';
  const host = u.hostname.replace(/\.+$/, '').toLowerCase();
  if (!host.includes('.') || host.startsWith('[') || isIP(host) || INTERNOS.test(host)) return '';
  return host;
}

// Redes que no son Internet público: privadas, la propia máquina, enlace local (169.254/16, la de los metadatos de
// la nube), CGNAT (100.64/10), documentación, multidifusión, reservadas y las IPv6 equivalentes o que llevan una IPv4
// dentro (NAT64, 6to4 y Teredo). Una IPv4 escrita en IPv6 (::ffff:127.0.0.1) la compara BlockList con las reglas de
// IPv4; por eso ::ffff:0:0/96 no va aquí (con ella, toda IPv4 saldría «no pública»).
const NO_PUBLICAS = new BlockList();
for (const [red, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) NO_PUBLICAS.addSubnet(red, bits, 'ipv4');
for (const [red, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 32], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) {
  NO_PUBLICAS.addSubnet(red, bits, 'ipv6');
}

/** ¿Es una IP de Internet público? */
export function ipPublica(ip) {
  const tipo = isIP(String(ip || ''));
  return tipo !== 0 && !NO_PUBLICAS.check(ip, tipo === 4 ? 'ipv4' : 'ipv6');
}

const DNS_MS = 2000;
const SALTOS = 3;
const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RadarWeb/1.0';

let fetchFn = null;      // null: el fetch global en el momento de llamar
let resolverFn = null;   // null: dns.lookup con todas las direcciones

/** Cambia el fetch y el DNS de la descarga (solo las pruebas: sin red ni consultas de DNS). Sin argumentos, los reales. */
export function configurarDescarga({ fetch = null, resolver = null } = {}) {
  fetchFn = typeof fetch === 'function' ? fetch : null;
  resolverFn = typeof resolver === 'function' ? resolver : null;
}

async function resuelvePublico(host) {
  const resolver = resolverFn || ((h) => dns.lookup(h, { all: true, verbatim: true }));
  let reloj;
  const tarde = new Promise((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error('DNS sin respuesta')), DNS_MS); });
  try {
    const direcciones = await Promise.race([resolver(host), tarde]);
    return Array.isArray(direcciones) && direcciones.length > 0 && direcciones.every((d) => ipPublica(d && d.address));
  } finally {
    clearTimeout(reloj);
  }
}

async function leer(respuesta, maximo) {
  if (Number(respuesta.headers.get('content-length')) > maximo) throw new Error('demasiado grande');
  if (!respuesta.body) return Buffer.alloc(0);
  const lector = respuesta.body.getReader();
  const partes = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.length;
    if (total > maximo) {
      await lector.cancel();
      throw new Error('demasiado grande');
    }
    partes.push(value);
  }
  return Buffer.concat(partes);
}

/** Descarga el original de un logo (≤ maximo bytes, en ≤ tiempo_ms). Cada salto pasa por hostSeguro() y por el DNS
 *  antes de pedirlo. Lanza si algo no está permitido o falla. */
export async function descargarOriginal(origen, { maximo = 3_000_000, tiempo_ms = 6000 } = {}) {
  const pedir = fetchFn || ((...args) => globalThis.fetch(...args));
  const senal = AbortSignal.timeout(tiempo_ms);
  let direccion = origen;
  for (let salto = 0; ; salto++) {
    const host = hostSeguro(direccion);
    if (!host || !(await resuelvePublico(host))) throw new Error('origen no permitido');
    const r = await pedir(direccion, {
      headers: { 'User-Agent': AGENTE, Accept: 'image/avif,image/webp,image/png,image/*;q=0.8,*/*;q=0.5' },
      redirect: 'manual',
      signal: senal,
    });
    if (r.status >= 300 && r.status < 400) {
      const destino = r.headers.get('location');
      try { await r.body?.cancel(); } catch { /* nada */ }
      if (!destino || salto >= SALTOS) throw new Error('redirección no permitida');
      direccion = new URL(destino, direccion).href;
      continue;
    }
    if (!r.ok) throw new Error(`respondió ${r.status}`);
    return leer(r, maximo);
  }
}
