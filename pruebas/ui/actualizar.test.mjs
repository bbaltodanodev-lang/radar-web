// P34 · Interruptor sin bucles (§7.3 de diseno/spec-radar-pro.md): web/actualizar.js sin navegador.
// - Como mucho 1 recarga del interruptor por sesión; si la serie sigue siendo menor tras recargar, aviso sin recargar.
// - Una versión nueva cuyo hash queda antes en orden alfabético no se trata como vieja: se comparan SERIES (números).
// - Un SW nuevo provoca como mucho una recarga por versión, y la actualización silenciosa sigue las reglas del paso 3.
// - Lo que arregló la revisión: «Actualizar» funciona en una pestaña que se abrió sin SW (PWA1); un SW que trae la
//   versión que ya tiene la página no avisa ni recarga (PWA2); una pestaña oculta no recarga de golpe la que se está
//   usando (PWA3); «Buscar actualización» compara series (PWA5) y las recargas no cuentan como visitas (PWA6).
// Uso: node --test pruebas/ui/actualizar.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Actualizador, CLAVE_ACTUALIZADO, CLAVE_INTERRUPTOR, CLAVE_RECARGADO, RECIEN_ABIERTA_MS, SIN_TOCAR_MS,
  VISITAS_AVISO_INSTALAR, actualizacionSilenciosa, avisoInstalar, cuentaVisita, debeInterrumpir, debeRecargar,
  esSafariIos, serieDe, textoBuscar, versionDeMeta,
} from '../../web/actualizar.js';

/** Una sesión del navegador (sessionStorage) que sobrevive a las recargas de la misma pestaña. */
function crearSesion({ rota = false } = {}) {
  const m = new Map();
  return {
    mapa: m,
    get: (k) => { if (rota) throw new Error('sin almacenamiento'); return m.has(k) ? m.get(k) : null; },
    set: (k, v) => { if (rota) throw new Error('sin almacenamiento'); m.set(k, String(v)); },
    del: (k) => { if (rota) throw new Error('sin almacenamiento'); m.delete(k); },
  };
}

/** Una pestaña: cada «carga» crea un Actualizador nuevo con la misma sesión; cuenta recargas, borrados y avisos. */
function crearPestana({ version = 'radar-ffffffffff', serie = 100, sesion = crearSesion(), pagina = {} } = {}) {
  const cuenta = { recargas: 0, borrados: 0, avisos: [], mensajes: [] };
  let reloj = 1_000_000;
  const cargar = () => new Actualizador({
    version, serie, sesion,
    recargar: () => { cuenta.recargas++; },
    borrarTodo: async () => { cuenta.borrados++; },
    avisar: (tipo, accion) => { cuenta.avisos.push(tipo); if (accion) cuenta.accion = accion; },
    ahoraMs: () => reloj,
    pagina: () => ({ oculta: false, tocada: true, msSinTocar: 0, fichaAbierta: false, dialogoAbierto: false, ...pagina }),
  });
  return { cuenta, sesion, cargar, pasar: (ms) => { reloj += ms; } };
}
const swFalso = () => {
  const s = { mensajes: [], postMessage: (m) => s.mensajes.push(m) };
  return s;
};

test('serieDe: solo enteros ≥ 0 (número o texto de cifras); nunca un hash', () => {
  assert.equal(serieDe(1793750000), 1793750000);
  assert.equal(serieDe('1793750000'), 1793750000);
  assert.equal(serieDe(' 42 '), 42);
  for (const v of [-1, 1.5, NaN, Infinity, null, undefined, '', 'radar-3f9c2a1b7e', '12a', {}, [], true]) assert.equal(serieDe(v), null, String(v));
});

test('versionDeMeta: la versión propia de <meta name="radar-version">', () => {
  assert.deepEqual(versionDeMeta('radar-3f9c2a1b7e', '1793750000'), { version: 'radar-3f9c2a1b7e', serie: 1793750000 });
  assert.deepEqual(versionDeMeta('radar-dev', '0'), { version: 'radar-dev', serie: 0 });
  assert.deepEqual(versionDeMeta('<script>', 'x'), { version: null, serie: null });
  assert.deepEqual(versionDeMeta(null, null), { version: null, serie: null });
});

test('debeInterrumpir compara series como números: 9 < 10 aunque «9» > «10» como texto', () => {
  assert.equal(debeInterrumpir({ serie: 9, minima_serie: 10 }), 'recargar');
  assert.equal(debeInterrumpir({ serie: '9', minima_serie: '10' }), 'recargar');
  assert.equal(debeInterrumpir({ serie: 10, minima_serie: 9 }), 'nada');
  assert.equal(debeInterrumpir({ serie: 10, minima_serie: 10 }), 'nada');
  assert.equal(debeInterrumpir({ serie: 100, minima_serie: 0 }), 'nada');
  // Ya se recargó en esta sesión: aviso, nunca otra recarga.
  assert.equal(debeInterrumpir({ serie: 9, minima_serie: 10, sesion: '10' }), 'avisar');
  // Datos rotos: nada (mejor no recargar que recargar en bucle).
  for (const [s, m] of [[null, 10], [9, null], ['radar-0000000000', 'radar-ffffffffff'], [9, 'mil']]) {
    assert.equal(debeInterrumpir({ serie: s, minima_serie: m }), 'nada');
  }
});

test('P34: el interruptor recarga como mucho una vez por sesión, y después avisa sin recargar', async () => {
  const p = crearPestana({ serie: 100 });
  const vjson = { version: 'radar-0123456789', serie: 300, minima_serie: 200 };
  // 1.ª carga: serie 100 < 200 → borra cachés y recarga una vez.
  let a = p.cargar();
  assert.equal(await a.alVersionJson(vjson), 'recargar');
  assert.equal(p.cuenta.recargas, 1);
  assert.equal(p.cuenta.borrados, 1);
  assert.equal(p.sesion.get(CLAVE_INTERRUPTOR), '200');
  // La misma página no vuelve a recargar aunque relea version.json (cada 10 min).
  await a.alVersionJson(vjson);
  assert.equal(p.cuenta.recargas, 1);
  // 2.ª carga (una copia vieja en algún caché sigue sirviendo la serie 100): aviso, sin recarga.
  for (let i = 0; i < 20; i++) {
    a = p.cargar();
    a.alCargar();
    assert.equal(await a.alVersionJson(vjson), 'avisar');
    await a.alVersionJson(vjson);
  }
  assert.equal(p.cuenta.recargas, 1, 'nunca más de 1 recarga del interruptor por sesión');
  assert.equal(p.cuenta.borrados, 1);
  assert.equal(p.cuenta.avisos.filter((x) => x === 'cerrar').length, 20, 'un aviso «cierra y vuelve a abrir» por carga, no por lectura');
});

test('P34: una versión nueva con un hash «menor» no se trata como vieja', async () => {
  // La página nueva tiene un hash que queda antes en orden alfabético que el de la vieja, pero su serie es mayor.
  const p = crearPestana({ version: 'radar-0000000001', serie: 1793750500 });
  const a = p.cargar();
  const vjson = { version: 'radar-0000000001', serie: 1793750500, minima_serie: 1793750000 };
  assert.equal(await a.alVersionJson(vjson), 'nada');
  assert.equal(p.cuenta.recargas, 0);
  // Con minima_serie = la serie propia, tampoco.
  assert.equal(await a.alVersionJson({ minima_serie: 1793750500 }), 'nada');
  assert.equal(p.cuenta.recargas, 0);
});

test('P34: sin sessionStorage el interruptor nunca recarga (no hay forma de recordar que ya lo hizo)', async () => {
  const p = crearPestana({ serie: 100, sesion: crearSesion({ rota: true }) });
  for (let i = 0; i < 5; i++) {
    const a = p.cargar();
    assert.equal(await a.alVersionJson({ minima_serie: 200 }), 'avisar');
  }
  assert.equal(p.cuenta.recargas, 0);
  assert.equal(p.cuenta.borrados, 0);
  assert.ok(p.cuenta.avisos.includes('cerrar'));
});

test('debeRecargar sin la versión de la página: una recarga por versión del SW nuevo; nunca en la primera visita', () => {
  assert.equal(debeRecargar({ habiaControlador: false, nueva: 'radar-1111111111' }), false);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: 'radar-1111111111', recargado: null }), true);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: 'radar-1111111111', recargado: 'radar-1111111111' }), false);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: 'radar-2222222222', recargado: 'radar-1111111111' }), true);
  // Sin respuesta del SW nuevo: «?», también una sola vez.
  assert.equal(debeRecargar({ habiaControlador: true, nueva: null, recargado: null }), true);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: null, recargado: '?' }), false);
});

test('controllerchange: recarga una sola vez por versión, aunque el evento se repita', () => {
  // La página no se está usando (oculta): recarga sin preguntar (PWA3: si se usara, avisaría).
  const p = crearPestana({ pagina: { oculta: true } });
  let a = p.cargar();
  assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: 'radar-0000000002' }), true);
  assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: 'radar-0000000002' }), false);
  assert.equal(p.cuenta.recargas, 1);
  assert.equal(p.sesion.get(CLAVE_RECARGADO), 'radar-0000000002');
  // Tras recargar, la página nueva dice «Radar se actualizó» una vez.
  a = p.cargar();
  assert.equal(a.alCargar(), true);
  assert.equal(a.alCargar(), false);
  assert.deepEqual(p.cuenta.avisos.filter((x) => x === 'actualizado'), ['actualizado']);
  // Un segundo controllerchange con la misma versión (otra pestaña, otro evento) no recarga otra vez.
  assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: 'radar-0000000002' }), false);
  assert.equal(p.cuenta.recargas, 1);
  // La siguiente versión sí, una vez.
  assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: 'radar-0000000003' }), true);
  assert.equal(p.cuenta.recargas, 2);
});

test('actualizacionSilenciosa sigue el paso 3 de §7.3', () => {
  assert.equal(actualizacionSilenciosa({ oculta: true, fichaAbierta: true, tocada: true }), true);
  assert.equal(actualizacionSilenciosa({ msAbierta: RECIEN_ABIERTA_MS - 1, tocada: false }), true);
  assert.equal(actualizacionSilenciosa({ msAbierta: RECIEN_ABIERTA_MS - 1, tocada: true, msSinTocar: 0 }), false);
  assert.equal(actualizacionSilenciosa({ msAbierta: 5 * 60000, tocada: true, msSinTocar: SIN_TOCAR_MS }), true);
  assert.equal(actualizacionSilenciosa({ msAbierta: 5 * 60000, tocada: true, msSinTocar: SIN_TOCAR_MS, fichaAbierta: true }), false);
  assert.equal(actualizacionSilenciosa({ msAbierta: 5 * 60000, tocada: true, msSinTocar: SIN_TOCAR_MS, dialogoAbierto: true }), false);
  assert.equal(actualizacionSilenciosa({ msAbierta: 5 * 60000, tocada: true, msSinTocar: SIN_TOCAR_MS - 1 }), false);
});

test('SW en espera: con la página en uso, aviso «Nueva versión · Actualizar» (una vez); el botón manda SKIP_WAITING', () => {
  const p = crearPestana({ pagina: { tocada: true, msSinTocar: 1000, fichaAbierta: true } });
  const a = p.cargar();
  const sw = swFalso();
  assert.equal(a.alEnEspera(sw), 'aviso');
  assert.equal(a.alEnEspera(sw), null);
  assert.deepEqual(p.cuenta.avisos, ['nueva']);
  assert.deepEqual(sw.mensajes, []);
  p.cuenta.accion();
  assert.deepEqual(sw.mensajes, [{ tipo: 'SKIP_WAITING' }]);
  assert.equal(p.sesion.get(CLAVE_ACTUALIZADO), '1');
  assert.equal(p.cuenta.recargas, 0, 'la recarga llega después, con controllerchange');
});

test('SW en espera: silencioso con la página oculta, y revisar() lo aplica cuando la página deja de usarse', () => {
  const estado = { oculta: false, tocada: true, msSinTocar: 0, fichaAbierta: true };
  const p = crearPestana({ pagina: estado });
  const a = new Actualizador({ ...p.cargar().e, pagina: () => estado });
  const sw = swFalso();
  assert.equal(a.alEnEspera(sw), 'aviso');
  assert.equal(a.revisar(), false);
  estado.oculta = true;
  assert.equal(a.revisar(), true);
  assert.deepEqual(sw.mensajes, [{ tipo: 'SKIP_WAITING' }]);
  assert.equal(a.revisar(), false, 'una sola vez');

  const p2 = crearPestana({ pagina: { oculta: true } });
  const sw2 = swFalso();
  assert.equal(p2.cargar().alEnEspera(sw2), 'silenciosa');
  assert.deepEqual(sw2.mensajes, [{ tipo: 'SKIP_WAITING' }]);
});

test('Serie completa: despliegue nuevo con la app abierta y minima_serie subida, sin bucles', async () => {
  // Pestaña con la versión vieja (serie 100) en uso. Llega un SW nuevo y un version.json con minima_serie 150.
  const p = crearPestana({ version: 'radar-ffffffffff', serie: 100, pagina: { tocada: true, msSinTocar: 0 } });
  let a = p.cargar();
  const sw = swFalso();
  a.alEnEspera(sw);
  assert.equal(await a.alVersionJson({ minima_serie: 150 }), 'recargar');
  // La recarga trae la versión nueva (serie 200): ya no hay nada que hacer, y el controllerchange de esa página no
  // recarga: el SW nuevo trae la versión que ya tiene la página (PWA2).
  const p2 = { ...p, cargar: () => new Actualizador({ ...a.e, version: 'radar-0000000009', serie: 200 }) };
  a = p2.cargar();
  assert.equal(await a.alVersionJson({ minima_serie: 150 }), 'nada');
  a.alCambioControlador({ habiaControlador: true, nueva: 'radar-0000000009' });
  a.alCambioControlador({ habiaControlador: true, nueva: 'radar-0000000009' });
  assert.equal(p.cuenta.recargas, 1, 'la del interruptor; ninguna más');
});

test('avisoInstalar: una sola vez, desde la 3.ª visita y solo si el navegador lo ofrece', () => {
  assert.equal(avisoInstalar({ visitas: VISITAS_AVISO_INSTALAR, hayPrompt: true }), true);
  assert.equal(avisoInstalar({ visitas: VISITAS_AVISO_INSTALAR - 1, hayPrompt: true }), false);
  assert.equal(avisoInstalar({ visitas: 10, hayPrompt: true, avisado: true }), false);
  assert.equal(avisoInstalar({ visitas: 10, hayPrompt: false }), false);
  assert.equal(avisoInstalar({ visitas: 10, hayPrompt: true, instalada: true }), false);
});

test('esSafariIos: Safari de iPhone o iPad, no Chrome ni Firefox de iOS, ni la app ya instalada', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const crios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1';
  assert.equal(esSafariIos({ ua: iphone }), true);
  assert.equal(esSafariIos({ ua: ipad, toques: 5 }), true);
  assert.equal(esSafariIos({ ua: ipad, toques: 0 }), false, 'un Mac de verdad');
  assert.equal(esSafariIos({ ua: crios }), false);
  assert.equal(esSafariIos({ ua: iphone, standalone: true }), false);
});

// ------------------------------------------------------------------ lo que arregló la revisión (PWA1, PWA2, PWA3)
const A = 'radar-aaaaaaaaaa';
const B = 'radar-bbbbbbbbbb';

test('debeRecargar con la versión de la página: solo si el SW nuevo trae otra, haya o no un SW al mando antes', () => {
  // Primera visita: el primer SW trae la misma VERSION que la página → no recarga.
  assert.equal(debeRecargar({ habiaControlador: false, nueva: A, propia: A }), false);
  // Una página que se abrió sin SW (primera visita, Ctrl+Mayús+R, recarga del interruptor) y recibe otra versión → sí.
  assert.equal(debeRecargar({ habiaControlador: false, nueva: B, propia: A }), true);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: B, propia: A }), true);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: B, propia: A, recargado: B }), false, 'una vez por versión');
  // La página ya es la nueva (la interfaz llegó de la red) o el despliegue no cambió la interfaz → no.
  assert.equal(debeRecargar({ habiaControlador: true, nueva: A, propia: A }), false);
  // Sin respuesta del SW: la regla de siempre.
  assert.equal(debeRecargar({ habiaControlador: false, nueva: null, propia: A }), false);
  assert.equal(debeRecargar({ habiaControlador: true, nueva: null, propia: A }), true);
});

test('PWA1: «Actualizar» funciona en una pestaña que se abrió sin service worker', () => {
  const p = crearPestana({ version: A, pagina: { tocada: true, msSinTocar: 1000 } });
  const a = p.cargar();
  // Primera visita: el SW de A toma el control (antes no había ninguno) → nada.
  assert.equal(a.alCambioControlador({ habiaControlador: false, nueva: A }), false);
  // Se publica B: queda en espera y, con la página en uso, sale «Nueva versión».
  const sw = swFalso();
  assert.equal(a.alEnEspera(sw, B), 'aviso');
  p.cuenta.accion();
  assert.deepEqual(sw.mensajes, [{ tipo: 'SKIP_WAITING' }]);
  // El controllerchange de B: ahora sí había un SW al mando (el de A) → recarga una vez.
  assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: B }), true);
  assert.equal(p.cuenta.recargas, 1);
  // Aunque app.js no hubiera visto el primer cambio, la versión distinta basta.
  const p2 = crearPestana({ version: A, pagina: { oculta: true } });
  const b = p2.cargar();
  b.alEnEspera(swFalso(), B);
  assert.equal(b.alCambioControlador({ habiaControlador: false, nueva: B }), true, 'pestaña oculta de la primera visita');
  assert.equal(p2.cuenta.recargas, 1);
  // Ctrl+Mayús+R (página sin SW al mando) y B toma el control solo: con la página en uso, aviso; al tocar, recarga.
  const p3 = crearPestana({ version: A, pagina: { tocada: true, msSinTocar: 1000 } });
  const d = p3.cargar();
  assert.equal(d.alCambioControlador({ habiaControlador: false, nueva: B }), false);
  assert.deepEqual(p3.cuenta.avisos, ['nueva']);
  p3.cuenta.accion();
  assert.equal(p3.cuenta.recargas, 1);
});

test('PWA2: un SW en espera con la versión que ya tiene la página no avisa ni recarga', () => {
  // (a) y (b) Abrir tras desplegar: la página ya es B (red primero) con el SW de A al mando; B queda en espera.
  for (const pagina of [{ tocada: true, msSinTocar: 0 }, { tocada: false }]) {
    const p = crearPestana({ version: B, pagina });
    const a = p.cargar();
    const sw = swFalso();
    assert.equal(a.alEnEspera(sw, B), 'misma');
    assert.deepEqual(sw.mensajes, [{ tipo: 'SKIP_WAITING' }], 'se cambia sin preguntar');
    assert.deepEqual(p.cuenta.avisos, [], 'sin «Nueva versión»');
    assert.equal(p.sesion.get(CLAVE_ACTUALIZADO), null, 'sin «Radar se actualizó» después');
    assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: B }), false);
    assert.equal(p.cuenta.recargas, 0);
    assert.equal(a.alEnEspera(sw, B), 'misma', 'repetirlo no cambia nada');
    assert.deepEqual(p.cuenta.avisos, []);
  }
  // (c) Despliegue que no cambia la interfaz (misma VERSION, otra serie): igual.
  const p = crearPestana({ version: A, pagina: { tocada: true, msSinTocar: 0 } });
  const a = p.cargar();
  assert.equal(a.alEnEspera(swFalso(), A), 'misma');
  assert.equal(a.alCambioControlador({ habiaControlador: true, nueva: A }), false);
  assert.deepEqual([p.cuenta.avisos, p.cuenta.recargas], [[], 0]);
  // Paso desde la v1: la página Pro A abre bajo el SW de la v1, y el SW Pro A toma el control → nada.
  const v1 = crearPestana({ version: A, pagina: { tocada: false } });
  assert.equal(v1.cargar().alCambioControlador({ habiaControlador: true, nueva: A }), false);
  assert.equal(v1.cuenta.recargas, 0);
  // Con otra versión en espera, el aviso de siempre.
  const otra = crearPestana({ version: A, pagina: { tocada: true, msSinTocar: 0 } });
  assert.equal(otra.cargar().alEnEspera(swFalso(), B), 'aviso');
  assert.deepEqual(otra.cuenta.avisos, ['nueva']);
});

test('PWA3: una pestaña oculta no recarga de golpe la que se está usando', () => {
  // Pestaña 1, visible y con la ficha abierta; pestaña 2, oculta. Cada una tiene su sessionStorage.
  const p1 = crearPestana({ version: A, pagina: { tocada: true, msSinTocar: 1000, fichaAbierta: true } });
  const p2 = crearPestana({ version: A, pagina: { oculta: true } });
  const a1 = p1.cargar();
  const a2 = p2.cargar();
  const sw = swFalso();
  assert.equal(a1.alEnEspera(sw, B), 'aviso');
  assert.equal(a2.alEnEspera(sw, B), 'silenciosa', 'la oculta manda SKIP_WAITING');
  // El SW nuevo toma el control de las dos: la oculta recarga; la que se usa sigue con su aviso, sin recargar.
  assert.equal(a2.alCambioControlador({ habiaControlador: true, nueva: B }), true);
  assert.equal(a1.alCambioControlador({ habiaControlador: true, nueva: B }), false);
  assert.deepEqual([p1.cuenta.recargas, p2.cuenta.recargas], [0, 1]);
  assert.deepEqual(p1.cuenta.avisos, ['nueva'], 'el mismo aviso, no otro');
  // Al tocar «Actualizar» recarga una vez (el SW ya cambió: no hace falta otro SKIP_WAITING).
  p1.cuenta.accion();
  p1.cuenta.accion();
  assert.equal(p1.cuenta.recargas, 1);
  // Sin aviso previo (el SW nuevo llegó por otra pestaña): avisa, y si la página deja de usarse, recarga sola.
  const estado = { oculta: false, tocada: true, msSinTocar: 1000, fichaAbierta: true };
  const p3 = crearPestana({ version: A });
  const a3 = new Actualizador({ ...p3.cargar().e, pagina: () => estado });
  assert.equal(a3.alCambioControlador({ habiaControlador: true, nueva: B }), false);
  assert.deepEqual(p3.cuenta.avisos, ['nueva']);
  assert.equal(a3.revisar(), false);
  estado.oculta = true;
  assert.equal(a3.revisar(), true);
  assert.equal(p3.cuenta.recargas, 1);
  assert.equal(p3.sesion.get(CLAVE_RECARGADO), B);
});

test('PWA5: «Buscar actualización» compara la serie de version.json con la de la página', () => {
  assert.equal(textoBuscar(1793924842, 1793923042), 'Hay una versión nueva: se está instalando');
  assert.equal(textoBuscar(1793923042, 1793923042), 'Ya tienes la última versión');
  assert.equal(textoBuscar('1793923042', 1793923042), 'Ya tienes la última versión');
  assert.equal(textoBuscar(null, 1793923042), 'Sin conexión: se busca la próxima vez');
  assert.equal(textoBuscar(1793923042, null), 'Ya tienes la última versión, o se está instalando');
});

test('PWA6: una visita por sesión; las recargas automáticas no cuentan', () => {
  assert.equal(cuentaVisita({ visitas: 0, marca: null }), 1);
  assert.equal(cuentaVisita({ visitas: 1, marca: '1' }), 1, 'recarga de la misma sesión');
  assert.equal(cuentaVisita({ visitas: 1, marca: null }), 2, 'otra apertura');
  assert.equal(cuentaVisita({ visitas: 1000, marca: null }), 1000);
  assert.equal(cuentaVisita({ visitas: -3, marca: null }), 1);
  // Primera visita y una actualización en la misma sesión: 1 visita, sin «Instalar Radar».
  let v = 0;
  let marca = null;
  for (let i = 0; i < 3; i++) { v = cuentaVisita({ visitas: v, marca }); marca = '1'; }
  assert.equal(v, 1);
  assert.equal(avisoInstalar({ visitas: v, hayPrompt: true }), false);
});
