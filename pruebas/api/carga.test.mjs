// P33 (§11.5 de spec-radar-pro.md): carga. 100 clientes simulados durante 1 h de tiempo simulado, con las cadencias
// de §5.2 (30 % con la ficha abierta, 20 % en respaldo y 10 % que dejan la pestaña sin tocar: reposo a los 5 min y
// pausa a los 12), contra api/radar.js con un fetch falso que responde con los fixtures y cuenta las llamadas a
// terceros, y un CDN simulado (max-age, stale-while-revalidate y stale-if-error de §2.1, una región).
// Umbrales: llamadas a terceros por fuente ≤ los topes de §5.4 (Jupiter ≤ 4 cada 10 s sin clave, GT ≤ 6 por minuto,
// DexScreener ≤ 5 cada 10 s) en cualquier ventana; peticiones al CDN por persona-hora ≤ las de §8.9 (directo ≈ 380,
// respaldo ≈ 1400); las pestañas sin tocar no piden nada tras 12 min.
// Calidad (N7 de la revisión: P33 salía en verde aunque la mayoría de las fichas y ventas llegaran con error): cuenta
// lo que recibe cada cliente por ruta (código y causa del bloque en error) y exige que /api/estado, /api/hora y la
// canónica de /api/precios lleguen bien, y que cada llamada anotada llegue al fetch (N1: un tiempo límite con
// decimales hacía fallar llamadas sin salir). Con 100 personas y sin JUP_API_KEY, las velas, la venta y la búsqueda
// no caben en los topes de §5.4: solo se informa. La calidad del dueño solo va en pruebas/api/dueno.test.mjs.
// Uso: node --test pruebas/api/carga.test.mjs (sin red; tarda unos 40 s).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'red';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { configurarRed } = await import('../../lib/red.js');
const { fijarReloj } = await import('../../lib/reloj.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { fetchDeFixtures, tokensFixture } = await import('../../lib/fixtures.js');

const SOL = 'So11111111111111111111111111111111111111112';
const T0 = 1793750000;
const DURACION = 3600;
const CLIENTES = 100;

// ------------------------------------------------------------------ reloj simulado y fetch falso
let T = T0;
const temporizadores = [];
fijarReloj({ ahora: () => T, dormir: (ms) => new Promise((r) => temporizadores.push({ t: T + ms / 1000, r })) });
const terceros = { jup: [], gt: [], dex: [], otras: [] };
let anotadas = 0;   // llamadas a terceros que anotó el registro (las líneas de cada invocación)
configurarRed({ fetch: fetchDeFixtures({ reloj: () => T, anotar: (u) => {
  const h = new URL(u).hostname;
  terceros[h.endsWith('jup.ag') ? 'jup' : h.includes('geckoterminal') ? 'gt' : h.includes('dexscreener') ? 'dex' : 'otras'].push(T);
} }) });

// Números al azar con semilla (mulberry32): la simulación sale igual cada vez.
let semilla = 20261105;
function azar() {
  semilla = (semilla + 0x6d2b79f5) | 0;
  let x = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

// Montículo de eventos por hora.
class Cola {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(x) {
    const a = this.a;
    a.push(x);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p].t <= a[i].t) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  peek() { return this.a[0]; }
  pop() {
    const a = this.a, x = a[0], y = a.pop();
    if (a.length) {
      a[0] = y;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].t < a[m].t) m = l;
        if (r < a.length && a[r].t < a[m].t) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return x;
  }
}

const vueltas = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

// ------------------------------------------------------------------ CDN simulado (una región)
const cdn = new Map();
const resultado = { invocaciones: 0, por_ruta: {}, codigos: {}, hits: 0, stale: 0, miss: 0, malas: {} };
const recibido = {};   // tipo → {total, ok, causas}: lo que le llega al cliente (después del CDN)

// El tipo de una petición: la ruta, y en /api/precios, «canonica» (lleva SOL) o «extras».
const tipoDe = (publica) => {
  const [camino, consulta] = publica.split('?');
  const ruta = camino.slice('/api/'.length);
  return ruta === 'precios' ? (consulta.includes(SOL) ? 'canonica' : 'extras') : ruta;
};

function contarRecibido(publica, x) {
  const j = jsonDe(x);   // se lee una vez por entrada del CDN (el estado pesa ~280 KB)
  const causa = j?.error?.causa || j?.seguridad?.error?.causa || (typeof j?.error === 'string' ? j.error.replace(/\d+ s/, 'N s') : null);
  const tipo = tipoDe(publica);
  const c = recibido[tipo] || (recibido[tipo] = { total: 0, ok: 0, causas: {} });
  c.total++;
  if (x.status === 200 && !causa) c.ok++;
  if (causa) c.causas[`${x.status} ${causa}`] = (c.causas[`${x.status} ${causa}`] || 0) + 1;
  return x;
}

function directivas(v) {
  const d = { max: 0, swr: 0, sie: 0 };
  for (const parte of String(v || '').split(',')) {
    const [k, n] = parte.trim().split('=');
    if (k === 'max-age') d.max = Number(n);
    else if (k === 'stale-while-revalidate') d.swr = Number(n);
    else if (k === 'stale-if-error') d.sie = Number(n);
  }
  return d;
}

async function invocar(publica) {
  resultado.invocaciones++;
  const [camino, consulta] = publica.split('?');
  const ruta = camino.slice('/api/'.length);
  resultado.por_ruta[ruta] = (resultado.por_ruta[ruta] || 0) + 1;
  const r = await radar.fetch(new Request(`https://radar.test/api/radar?ruta=${ruta}${consulta ? `&${consulta}` : ''}`));
  const cuerpo = await r.text();
  resultado.codigos[r.status] = (resultado.codigos[r.status] || 0) + 1;
  if (r.status === 400) resultado.malas[ruta] = (resultado.malas[ruta] || []).concat(cuerpo.slice(0, 60)).slice(-3);
  return { status: r.status, cabecera: r.headers.get('vercel-cdn-cache-control'), cuerpo, noStore: r.headers.get('cache-control') === 'no-store' };
}

function guardar(publica, x) {
  if ((x.status === 200 || x.status === 404) && x.cabecera && !x.noStore) cdn.set(publica, { ...x, ...directivas(x.cabecera), t: T });
}

async function pedirCdn(publica) {
  return contarRecibido(publica, await desdeCdn(publica));
}

async function desdeCdn(publica) {
  const e = cdn.get(publica);
  const edad = e ? T - e.t : Infinity;
  if (e && edad < e.max) {
    resultado.hits++;
    return e;
  }
  if (e && edad < e.max + e.swr) {
    resultado.stale++;
    if (!e.revalidando) {
      e.revalidando = true;
      invocar(publica).then((x) => {
        e.revalidando = false;
        if (x.status < 500) guardar(publica, x);
      }, () => { e.revalidando = false; });
    }
    return e;
  }
  resultado.miss++;
  const x = await invocar(publica);
  if (x.status >= 500 && e && edad < e.max + e.sie) return e;
  guardar(publica, x);
  return x;
}

// ------------------------------------------------------------------ clientes (§5.2)
let universo = [];
let afuera = [];
const jsonDe = (e) => {
  if (e.json === undefined) {
    try {
      e.json = JSON.parse(e.cuerpo);
    } catch {
      e.json = null;
    }
  }
  return e.json;
};

class Cliente {
  constructor(i) {
    this.i = i;
    this.ficha = i < 30;
    this.respaldo = i % 5 === 0;
    this.sinTocar = i >= 90;
    this.peticiones = 0;
    this.trasPausa = 0;
    this.estado = null;
    // ★ fuera del universo (sin repetir: las listas con repetidos dan 400).
    this.estrellasFuera = i % 10 < 3 ? [...new Map([0, 1, 2].map((k) => afuera[(i + k * 7) % afuera.length])
      .map((x) => [x.contrato, x])).values()] : [];
    this.estrellas = [universo[10 + (i % 30)], universo[11 + (i % 29)]];
    this.monedaFicha = universo[i % 10];
  }

  ritmo(t) {
    if (!this.sinTocar) return 'activo';
    if (t - T0 < 300) return 'activo';
    return t - T0 < 720 ? 'reposo' : 'pausa';
  }

  contar(t) {
    this.peticiones++;
    if (this.sinTocar && t - T0 >= 720) this.trasPausa++;
  }

  canonica() {
    const lista = (this.estado?.candidatos || universo).slice(0, 49).map((c) => c.contrato);
    return [...new Set([SOL, ...lista])].sort();
  }
}

// Tareas: [nombre, cada_s activo, cada_s reposo (null: no se hace), ¿la hace este cliente?, petición].
const TAREAS = [
  ['estado', (c) => (c.ficha ? 15 : 30), 60, () => true, async (c) => {
    const e = await pedirCdn('/api/estado');
    if (e.status === 200 && jsonDe(e)) c.estado = jsonDe(e);
  }],
  ['hora', 600, 600, () => true, () => pedirCdn('/api/hora')],
  ['version', 600, 600, () => true, null],
  ['buscar', 1800, null, () => true, (c) => pedirCdn(`/api/buscar?q=${['gta', 'dog', 'cat', 'pepe', 'moon', 'ai'][(c.i + Math.floor(T)) % 6]}`)],
  ['precios', 6, 30, (c) => c.respaldo, (c) => pedirCdn(`/api/precios?ids=${c.canonica().join(',')}`)],
  ['extras', 6, 30, (c) => c.respaldo && c.estrellasFuera.length > 0, (c) => {
    const canon = new Set(c.canonica());
    const extras = c.estrellasFuera.map((x) => x.contrato).filter((x) => !canon.has(x)).slice(0, 5).sort();
    return extras.length ? pedirCdn(`/api/precios?ids=${extras.join(',')}`) : null;
  }],
  ['venta', 60, null, (c) => c.respaldo && c.ficha, (c) => pedirCdn(`/api/venta?c=${c.monedaFicha.contrato}&m=100&app=pumpfun`)],
  ['seguidas', 60, 300, (c) => c.estrellasFuera.length > 0, (c) =>
    pedirCdn(`/api/seguidas?c=${c.estrellasFuera.map((x) => x.contrato).sort().join(',')}`)],
  ['velas_estrellas', 120, null, () => true, (c) => {
    const s = c.estrellas[Math.floor((T - T0) / 120) % c.estrellas.length];
    return s && s.pool ? pedirCdn(`/api/velas?c=${s.contrato}&p=${s.pool}&r=15m`) : null;
  }],
  ['moneda', 30, null, (c) => c.ficha, (c) => pedirCdn(`/api/moneda?c=${c.monedaFicha.contrato}`)],
  ['pool', 60, null, (c) => c.ficha && c.monedaFicha.pool, (c) => pedirCdn(`/api/pool?c=${c.monedaFicha.contrato}&p=${c.monedaFicha.pool}&trades=0`)],
  ['velas_1m', 60, null, (c) => c.ficha && c.monedaFicha.pool, (c) => pedirCdn(`/api/velas?c=${c.monedaFicha.contrato}&p=${c.monedaFicha.pool}&r=1m`)],
  ['velas_15m', 300, null, (c) => c.ficha && c.monedaFicha.pool, (c) => pedirCdn(`/api/velas?c=${c.monedaFicha.contrato}&p=${c.monedaFicha.pool}&r=15m`)],
];

const valor = (v, c) => (typeof v === 'function' ? v(c) : v);

// ------------------------------------------------------------------ simulación
let clientes = [];
let enVuelo = 0;

async function simular() {
  // Un primer /api/estado para conocer el universo (lo que ve cualquier cliente al abrir).
  const primero = await pedirCdn('/api/estado');
  universo = jsonDe(primero).candidatos;
  const enUniverso = new Set(universo.map((c) => c.contrato));
  afuera = [...tokensFixture().values()].filter((t) => t.id !== SOL && !enUniverso.has(t.id) && !(t.tags || []).some((x) => /stock/i.test(x)))
    .map((t) => ({ contrato: t.id }));
  clientes = Array.from({ length: CLIENTES }, (_, i) => new Cliente(i));

  const cola = new Cola();
  for (const c of clientes) {
    const inicio = T0 + azar() * 60;
    for (const tarea of TAREAS) {
      if (!tarea[3](c)) continue;
      const desfase = tarea[0] === 'estado' || tarea[0] === 'hora' || tarea[0] === 'version' ? 0 : azar() * valor(tarea[1], c);
      cola.push({ t: inicio + desfase, c, tarea });
      if (tarea[0] === 'hora') for (const k of [0.3, 0.6]) cola.push({ t: inicio + k, c, tarea, unaVez: true });
    }
  }

  const fin = T0 + DURACION;
  for (;;) {
    temporizadores.sort((a, b) => a.t - b.t);
    const tTim = temporizadores.length ? temporizadores[0].t : Infinity;
    const tEv = cola.size ? cola.peek().t : Infinity;
    if (Math.min(tTim, tEv) > fin) break;
    if (tTim <= tEv) {
      const x = temporizadores.shift();
      T = Math.max(T, x.t);
      x.r();
      await vueltas();
      continue;
    }
    const ev = cola.pop();
    T = Math.max(T, ev.t);
    const { c, tarea } = ev;
    const ritmo = c.ritmo(T);
    if (ritmo === 'pausa') continue;                 // en pausa no se pide nada (y no se vuelve a programar)
    const cada = ritmo === 'activo' ? valor(tarea[1], c) : tarea[2];
    if (cada === null) continue;
    if (tarea[4]) {
      enVuelo++;
      Promise.resolve().then(() => tarea[4](c)).then((r) => {
        if (r !== null && r !== undefined) c.contar(T);
      }).catch(() => {}).finally(() => { enVuelo--; });
    } else {
      c.contar(T);                                   // version.json: estático, cuenta como petición al CDN
    }
    await vueltas();
    if (!ev.unaVez) cola.push({ t: ev.t + cada + (tarea[0] === 'estado' ? azar() : 0), c, tarea });
  }
  // Lo que quedó esperando a un temporizador termina (sin contar más tiempo de uso).
  for (let i = 0; i < 1000 && (enVuelo > 0 || temporizadores.length); i++) {
    temporizadores.sort((a, b) => a.t - b.t);
    const x = temporizadores.shift();
    if (x) {
      T = Math.max(T, x.t);
      x.r();
    }
    await vueltas();
  }
}

/** Lo más que hay en cualquier ventana [t, t + v) de una lista de horas en orden. */
function maximoEnVentana(horas, v) {
  let max = 0;
  for (let i = 0, j = 0; i < horas.length; i++) {
    while (j < horas.length && horas[j] < horas[i] + v - 1e-9) j++;
    max = Math.max(max, j - i);
  }
  return max;
}

const media = (l) => (l.length ? l.reduce((s, x) => s + x, 0) / l.length : 0);

describe('P33 · 100 clientes durante 1 h (simulado)', () => {
  before(async () => {
    fijarSalida((linea) => {
      for (const n of Object.values(JSON.parse(linea).up || {})) anotadas += n;
    });
    await simular();
  });
  after(() => {
    fijarReloj();
    configurarRed();
    fijarSalida(() => {});
  });

  test('llamadas a terceros ≤ los topes de §5.4 en cualquier ventana', (t) => {
    const jup = maximoEnVentana(terceros.jup, 10), gt = maximoEnVentana(terceros.gt, 60), dex = maximoEnVentana(terceros.dex, 10);
    t.diagnostic(`terceros en 1 h: Jupiter ${terceros.jup.length} (máx. ${jup} en 10 s), GT ${terceros.gt.length} (máx. ${gt} en 60 s), `
      + `DexScreener ${terceros.dex.length} (máx. ${dex} en 10 s), otras ${terceros.otras.length}`);
    assert.ok(jup <= 4, `Jupiter: ${jup} en 10 s`);
    assert.ok(gt <= 6, `GeckoTerminal: ${gt} en 60 s`);
    assert.ok(dex <= 5, `DexScreener: ${dex} en 10 s`);
    assert.ok(terceros.jup.length > 0 && terceros.gt.length > 0 && terceros.dex.length > 0, 'la simulación llamó a las tres fuentes');
  });

  test('peticiones al CDN por persona-hora ≤ las de §8.9', (t) => {
    const directo = clientes.filter((c) => !c.respaldo && !c.sinTocar).map((c) => c.peticiones);
    const respaldo = clientes.filter((c) => c.respaldo && !c.sinTocar).map((c) => c.peticiones);
    const conFicha = clientes.filter((c) => c.ficha && !c.respaldo && !c.sinTocar).map((c) => c.peticiones);
    t.diagnostic(`por persona-hora: directo ${media(directo).toFixed(0)} (con ficha ${media(conFicha).toFixed(0)}), `
      + `respaldo ${media(respaldo).toFixed(0)}; invocaciones ${resultado.invocaciones} (${JSON.stringify(resultado.por_ruta)}); `
      + `CDN HIT ${resultado.hits}, STALE ${resultado.stale}, MISS ${resultado.miss}; códigos ${JSON.stringify(resultado.codigos)}; 400: ${JSON.stringify(resultado.malas)}`);
    assert.ok(media(directo) <= 380, `directo: ${media(directo)}`);
    assert.ok(media(respaldo) <= 1400, `respaldo: ${media(respaldo)}`);
  });

  test('calidad: estado, hora y la canónica de /api/precios llegan bien; cada llamada anotada llegó al fetch (N1, N7)', (t) => {
    const prop = (tipo) => (recibido[tipo]?.total ? recibido[tipo].ok / recibido[tipo].total : 0);
    t.diagnostic(`lo que recibe el cliente (bien/total): ${Object.entries(recibido).map(([k, c]) => `${k} ${c.ok}/${c.total}`
      + `${Object.keys(c.causas).length ? ` ${JSON.stringify(c.causas)}` : ''}`).join('; ')}`);
    const llamadas = terceros.jup.length + terceros.gt.length + terceros.dex.length + terceros.otras.length;
    assert.equal(anotadas, llamadas, 'el registro anotó llamadas que no llegaron al fetch');
    assert.equal(prop('estado'), 1, '/api/estado');
    assert.equal(prop('hora'), 1, '/api/hora');
    assert.ok(prop('canonica') >= 0.95, `canónica de /api/precios: ${prop('canonica')}`);
  });

  test('las pestañas sin tocar no piden nada tras 12 min', () => {
    for (const c of clientes.filter((x) => x.sinTocar)) assert.equal(c.trasPausa, 0, `cliente ${c.i}`);
  });

  test('/api/estado lo reparte el CDN: como mucho una invocación por cada 10 s de max-age (más la primera)', () => {
    assert.ok(resultado.por_ruta.estado <= DURACION / 10 + 2, `${resultado.por_ruta.estado} invocaciones de /api/estado`);
  });
});
