// P33b (N2 y N7 de la revisión): el dueño solo, en respaldo (en casa, con el monitor) y con la ficha de una moneda
// fuera de la lista canónica, durante 20 min simulados, contra api/radar.js de verdad (limitador y memo reales), un
// CDN de una región con la caché de lib/respuesta.js y las cadencias de fuente.js en respaldo. P33 solo miraba los
// topes de terceros y no cuántas respuestas llegaban con error; esta prueba mira la calidad de lo que recibe el
// cliente:
// - sin JUP_API_KEY: estado, precios y ficha bien; la búsqueda, bien (sale de DexScreener si Jupiter no tiene hueco);
//   la venta casi nunca se comprueba (solo se informa: hace falta la clave, D21);
// - con JUP_API_KEY: además, la venta bien (≥ 90 %).
// En las dos, cada llamada que se anota llegó al fetch (N1: un tiempo límite con decimales hacía fallar llamadas sin
// salir) y nunca más de 4 (o 9) llamadas a Jupiter en 10 s. Fetch falso con los fixtures: nada sale de este proceso.
// Uso: node --test pruebas/api/dueno.test.mjs (unos 20 s).
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'red';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { configurarRed } = await import('../../lib/red.js');
const { fijarReloj } = await import('../../lib/reloj.js');
const { fijarSalida, reiniciarRegistro } = await import('../../lib/registro.js');
const { fetchDeFixtures } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarLimites } = await import('../../lib/limites.js');
const { reiniciarEstado } = await import('../../lib/estado.js');

const SOL = 'So11111111111111111111111111111111111111112';
const T0 = 1793750000;
const MINUTOS = 20;
const vueltas = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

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

const maximoEnVentana = (horas, v) => {
  let max = 0;
  for (let i = 0, j = 0; i < horas.length; i++) {
    while (j < horas.length && horas[j] < horas[i] + v - 1e-9) j++;
    max = Math.max(max, j - i);
  }
  return max;
};

async function simular({ clave }) {
  if (clave) process.env.JUP_API_KEY = 'clave-de-prueba';
  else delete process.env.JUP_API_KEY;
  reiniciarLimites();
  reiniciarMemo();
  reiniciarEstado();
  reiniciarRegistro();
  let T = T0;
  const temporizadores = [];
  fijarReloj({ ahora: () => T, dormir: (ms) => new Promise((r) => temporizadores.push({ t: T + ms / 1000, r })) });
  const jup = [];
  let alFetch = 0, anotadas = 0;
  fijarSalida((linea) => {
    for (const n of Object.values(JSON.parse(linea).up || {})) anotadas += n;
  });
  configurarRed({ fetch: fetchDeFixtures({ reloj: () => T, anotar: (u) => {
    alFetch++;
    if (new URL(u).hostname.endsWith('jup.ag')) jup.push(T);
  } }) });

  const cdn = new Map();
  const cuenta = {};   // tipo → {total, ok, causas}
  const invocar = async (publica) => {
    const [camino, q] = publica.split('?');
    const r = await radar.fetch(new Request(`https://radar.test/api/radar?ruta=${camino.slice(5)}${q ? `&${q}` : ''}`));
    return { status: r.status, cabecera: r.headers.get('vercel-cdn-cache-control'), cuerpo: await r.text(), noStore: r.headers.get('cache-control') === 'no-store' };
  };
  const guardar = (publica, x) => {
    if ((x.status === 200 || x.status === 404) && x.cabecera && !x.noStore) cdn.set(publica, { ...x, ...directivas(x.cabecera), t: T });
  };
  async function pedir(publica, tipo) {
    const e = cdn.get(publica);
    const edad = e ? T - e.t : Infinity;
    let x;
    if (e && edad < e.max) x = e;
    else if (e && edad < e.max + e.swr) {
      if (!e.revalidando) {
        e.revalidando = true;
        invocar(publica).then((y) => { e.revalidando = false; if (y.status < 500) guardar(publica, y); }, () => { e.revalidando = false; });
      }
      x = e;
    } else {
      x = await invocar(publica);
      if (x.status >= 500 && e && edad < e.max + e.sie) x = e;
      else guardar(publica, x);
    }
    let causa = null;
    try {
      const j = JSON.parse(x.cuerpo);
      causa = j?.error?.causa || j?.seguridad?.error?.causa || (typeof j?.error === 'string' ? j.error.replace(/\d+ s/, 'N s') : null);
    } catch { /* nada */ }
    const c = cuenta[tipo] || (cuenta[tipo] = { total: 0, ok: 0, causas: {} });
    c.total++;
    if (x.status === 200 && !causa) c.ok++;
    if (causa) c.causas[`${x.status} ${causa}`] = (c.causas[`${x.status} ${causa}`] || 0) + 1;
    return x;
  }

  const primero = JSON.parse((await invocar('/api/estado')).cuerpo);
  const universo = primero.candidatos.map((c) => c.contrato);
  const canon = [...new Set([SOL, ...universo.slice(0, 49)])].sort();
  const ficha = universo[60];
  assert.ok(ficha && !canon.includes(ficha), 'la ficha va fuera de la canónica');
  const tareas = [
    { cada: 15, prox: T0 + 1, f: () => pedir('/api/estado', 'estado') },
    { cada: 6, prox: T0 + 2, f: () => pedir(`/api/precios?ids=${canon.join(',')}`, 'canonica') },
    { cada: 6, prox: T0 + 2.05, f: () => pedir(`/api/precios?ids=${ficha}`, 'extras') },
    { cada: 30, prox: T0 + 3, f: () => pedir(`/api/venta?c=${ficha}&m=100&app=pumpfun`, 'venta') },
    { cada: 30, prox: T0 + 4, f: () => pedir(`/api/moneda?c=${ficha}`, 'moneda') },
    { cada: 60, prox: T0 + 20, f: () => pedir(`/api/buscar?q=${['gta', 'dog', 'pepe', 'cat'][Math.floor((T - T0) / 60) % 4]}`, 'buscar') },
  ];
  const fin = T0 + MINUTOS * 60;
  while (T < fin) {
    temporizadores.sort((a, b) => a.t - b.t);
    const tTim = temporizadores.length ? temporizadores[0].t : Infinity;
    const sig = tareas.reduce((a, b) => (a.prox <= b.prox ? a : b));
    if (tTim <= sig.prox) {
      const x = temporizadores.shift();
      T = Math.max(T, x.t);
      x.r();
      await vueltas();
      continue;
    }
    T = Math.max(T, sig.prox);
    sig.prox += sig.cada;
    sig.f().catch(() => null);
    await vueltas();
  }
  for (let i = 0; i < 300 && temporizadores.length; i++) {
    temporizadores.sort((a, b) => a.t - b.t);
    const x = temporizadores.shift();
    T = Math.max(T, x.t);
    x.r();
    await vueltas();
  }
  return { cuenta, jup10: maximoEnVentana(jup, 10), alFetch, anotadas };
}

const proporcion = (c) => (c && c.total ? c.ok / c.total : 0);
const resumen = (r) => Object.entries(r.cuenta).map(([k, c]) => `${k} ${c.ok}/${c.total}${Object.keys(c.causas).length ? ` ${JSON.stringify(c.causas)}` : ''}`).join('; ');

after(() => {
  fijarReloj();
  configurarRed();
  fijarSalida(null);
  delete process.env.JUP_API_KEY;
  reiniciarLimites();
});

describe(`P33b · el dueño en respaldo con la ficha abierta (${MINUTOS} min simulados)`, () => {
  test('sin JUP_API_KEY: estado, precios, ficha y búsqueda bien; la venta, solo informativa', async (t) => {
    const r = await simular({ clave: false });
    t.diagnostic(`sin clave: ${resumen(r)}; Jupiter máx. ${r.jup10} en 10 s`);
    assert.ok(r.jup10 <= 4, `Jupiter: ${r.jup10} en 10 s`);
    assert.equal(r.anotadas, r.alFetch, 'cada llamada anotada llegó al fetch (N1)');
    assert.equal(proporcion(r.cuenta.estado), 1);
    for (const tipo of ['canonica', 'extras', 'moneda']) assert.ok(proporcion(r.cuenta[tipo]) >= 0.95, `${tipo}: ${proporcion(r.cuenta[tipo])}`);
    assert.equal(proporcion(r.cuenta.buscar), 1, 'la búsqueda sale de DexScreener si Jupiter no tiene hueco (N2)');
  });

  test('con JUP_API_KEY: además, la venta se comprueba (≥ 90 %)', async (t) => {
    const r = await simular({ clave: true });
    t.diagnostic(`con clave: ${resumen(r)}; Jupiter máx. ${r.jup10} en 10 s`);
    assert.ok(r.jup10 <= 9, `Jupiter: ${r.jup10} en 10 s`);
    assert.equal(r.anotadas, r.alFetch, 'cada llamada anotada llegó al fetch (N1)');
    assert.equal(proporcion(r.cuenta.estado), 1);
    for (const tipo of ['canonica', 'extras', 'moneda']) assert.ok(proporcion(r.cuenta[tipo]) >= 0.95, `${tipo}: ${proporcion(r.cuenta[tipo])}`);
    assert.equal(proporcion(r.cuenta.buscar), 1);
    assert.ok(proporcion(r.cuenta.venta) >= 0.9, `venta: ${proporcion(r.cuenta.venta)}`);
  });
});
