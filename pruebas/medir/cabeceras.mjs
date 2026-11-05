// P13 · Cabeceras (§8.2, §8.3 y §11.5 de spec-radar-pro.md). Lo ejecuta T6 después de desplegar:
//
//   node pruebas/medir/cabeceras.mjs https://radar-memecoins.vercel.app
//   node pruebas/medir/cabeceras.mjs http://127.0.0.1:3000 --local        (contra npm run dev)
//
// - En producción, la CSP tiene que ser exactamente la constante CSP de scripts/revisar.mjs, que es la de vercel.json,
//   con «upgrade-insecure-requests». Con --local se acepta sin esa directiva: servidor-local la quita porque en
//   http://127.0.0.1 no hay https al que subir las peticiones. Nunca se usa --local contra Vercel.
// - Además: HSTS, nosniff, Referrer-Policy, X-Frame-Options, Cross-Origin-Opener-Policy y Permissions-Policy en la
//   portada; /sw.js y /version.json con max-age=0; /assets/* y /fuentes/* immutable; /api/* y /v1/* con noindex;
//   /google7a5a7a2012528fae.html responde 200; /api/logo sin firma responde 403; /api/hora sin caché.
// - Hace unas 12 peticiones a esa URL y ninguna a terceros. Para una preview con F0-8, la variable de entorno
//   VERCEL_BYPASS va en la cabecera x-vercel-protection-bypass; nunca se imprime ni se guarda.
// Sale con 1 si algo no cuadra. No va en CI (necesita la red): la parte local la prueba pruebas/build/servidor.test.mjs.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP } from '../../scripts/revisar.mjs';

const VERIFICACION = '/google7a5a7a2012528fae.html';
export const CSP_LOCAL = CSP.replace('; upgrade-insecure-requests', '');

/** Todas las comprobaciones de P13 contra `base`. Devuelve [{ok, que, detalle}]; nunca lanza por una respuesta mala. */
export async function comprobarCabeceras(base, { local = false, pedir = globalThis.fetch, bypass = '' } = {}) {
  const res = [];
  const anotar = (ok, que, detalle = '') => res.push({ ok: Boolean(ok), que, detalle });
  const cabecerasPeticion = bypass ? { 'x-vercel-protection-bypass': bypass } : {};
  const traer = async (ruta) => {
    try {
      const r = await pedir(new URL(ruta, base), { redirect: 'manual', headers: cabecerasPeticion });
      const texto = await r.text();
      return { status: r.status, h: (k) => r.headers.get(k), texto };
    } catch (e) {
      return { status: 0, h: () => null, texto: '', error: e && e.message ? e.message : 'sin conexión' };
    }
  };
  const igual = (que, valor, esperado) => anotar(valor === esperado, que, valor === esperado ? '' : `es ${JSON.stringify(valor)}`);
  const contiene = (que, valor, trozos) => {
    const ok = typeof valor === 'string' && trozos.every((t) => valor.includes(t));
    anotar(ok, que, ok ? '' : `es ${JSON.stringify(valor)}`);
  };

  // Portada: CSP exacta y cabeceras de seguridad.
  const inicio = await traer('/');
  anotar(inicio.status === 200, '/ responde 200', inicio.error || `status ${inicio.status}`);
  const csp = inicio.h('content-security-policy');
  if (local) {
    anotar(csp === CSP_LOCAL || csp === CSP, 'CSP de §8.2 (en local, sin upgrade-insecure-requests)', csp === CSP_LOCAL || csp === CSP ? '' : 'distinta');
  } else {
    anotar(csp === CSP, 'CSP exacta de §8.2, con upgrade-insecure-requests', csp === CSP ? '' : csp ? 'distinta' : 'falta');
  }
  anotar(!/fonts\.(googleapis|gstatic)\.com/.test(csp || ''), 'CSP sin Google Fonts (D15)');
  igual('Strict-Transport-Security', inicio.h('strict-transport-security'), 'max-age=63072000; includeSubDomains');
  igual('X-Content-Type-Options', inicio.h('x-content-type-options'), 'nosniff');
  igual('Referrer-Policy', inicio.h('referrer-policy'), 'no-referrer');
  igual('X-Frame-Options', inicio.h('x-frame-options'), 'DENY');
  igual('Cross-Origin-Opener-Policy', inicio.h('cross-origin-opener-policy'), 'same-origin');
  igual('Permissions-Policy', inicio.h('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  igual('la portada se indexa (sin X-Robots-Tag)', inicio.h('x-robots-tag'), null);

  // Caché de lo que se actualiza solo y de lo que lleva hash.
  for (const ruta of ['/sw.js', '/version.json']) {
    const r = await traer(ruta);
    anotar(r.status === 200, `${ruta} responde 200`, r.error || `status ${r.status}`);
    contiene(`${ruta} con max-age=0`, r.h('cache-control'), ['max-age=0', 'must-revalidate']);
  }
  const app = /\/assets\/app\.[0-9a-f]{10}\.js/.exec(inicio.texto)?.[0];
  anotar(Boolean(app), 'la portada enlaza /assets/app.<hash>.js');
  for (const ruta of [app, '/fuentes/inter-v20.woff2'].filter(Boolean)) {
    const r = await traer(ruta);
    anotar(r.status === 200, `${ruta} responde 200`, r.error || `status ${r.status}`);
    contiene(`${ruta} immutable`, r.h('cache-control'), ['max-age=31536000', 'immutable']);
  }

  // noindex en /api/* y /v1/*.
  const v1 = await traer('/v1/');
  anotar(v1.status === 200, '/v1/ responde 200', v1.error || `status ${v1.status}`);
  igual('/v1/ con noindex', v1.h('x-robots-tag'), 'noindex');
  const hora = await traer('/api/hora');
  anotar(hora.status === 200, '/api/hora responde 200', hora.error || `status ${hora.status}`);
  igual('/api/hora con noindex', hora.h('x-robots-tag'), 'noindex');
  igual('/api/hora sin caché', hora.h('cache-control'), 'no-store');

  // Search Console y /api/logo.
  const g = await traer(VERIFICACION);
  anotar(g.status === 200 && g.texto.includes('google-site-verification'), `${VERIFICACION} responde 200`, g.error || `status ${g.status}`);
  const logo = await traer('/api/logo?u=https%3A%2F%2Fejemplo.com%2Fa.png&f=mala&i=X');
  anotar(logo.status === 403, '/api/logo sin firma responde 403', logo.error || `status ${logo.status}`);
  igual('/api/logo con noindex', logo.h('x-robots-tag'), 'noindex');
  return res;
}

function esPrincipal() {
  if (!process.argv[1]) return false;
  const yo = fileURLToPath(import.meta.url);
  const llamado = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? yo.toLowerCase() === llamado.toLowerCase() : yo === llamado;
}

if (esPrincipal()) {
  const args = process.argv.slice(2);
  const base = args.find((a) => !a.startsWith('--'));
  if (!base || !/^https?:\/\//.test(base)) {
    console.error('uso: node pruebas/medir/cabeceras.mjs <url> [--local]');
    process.exit(2);
  }
  const local = args.includes('--local');
  const res = await comprobarCabeceras(base, { local, bypass: process.env.VERCEL_BYPASS || '' });
  for (const r of res) console.log(`${r.ok ? 'bien' : 'MAL '} · ${r.que}${r.detalle && !r.ok ? ` · ${r.detalle}` : ''}`);
  const malas = res.filter((r) => !r.ok).length;
  console.log(malas ? `P13: ${malas} de ${res.length} comprobaciones fallan.` : `P13: las ${res.length} comprobaciones, bien.`);
  process.exit(malas ? 1 : 0);
}
