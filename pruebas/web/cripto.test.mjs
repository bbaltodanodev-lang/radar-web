// web/cripto.js: las grandes desde Binance (§2.17, §3.7 y F6 de §5.6 de spec-radar-pro.md), con un Binance falso
// hecho de los fixtures (bn_24hr.json y bn_ventana_30m.json) y tiempo simulado. Sin red.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Almacen } from '../../web/almacen.js';
import { Cripto, GRANDES, Planificador, VENTANAS_BINANCE, puntosKlines } from '../../web/cripto.js';
import { AlmacenamientoFalso, Reloj, leerDato, responder } from './simulador.test.mjs';

const VENTANA = leerDato('fixtures-pro/bn_ventana_30m.json')[0];
const META = GRANDES.map(([id, s]) => ({ id, nombre: id, binance: s, icono: '', x: null, buscar_x: `https://x.com/search?q=%24${id}&f=live`, web: null, precio: 1, c24: 0 }));

// Binance falso: /ticker/price, /ticker (ventana), /klines; `estado` cambia lo que responde api.binance.com.
function binanceFalso(reloj, { estado = () => 200, data = () => 200 } = {}) {
  const llamadas = [];
  const fetch = async (url) => {
    const u = new URL(url, 'https://radar-memecoins.vercel.app');
    llamadas.push({ t: reloj.s, host: u.host, ruta: u.pathname, url: String(url) });
    if (u.pathname === '/api/grandes') return responder(200, { v: 1, ahora: reloj.s, t: reloj.s - 1, monedas: META });
    const st = u.host === 'api.binance.com' ? estado() : data();
    if (st === 'red') throw new TypeError('Failed to fetch');
    if (st !== 200) return responder(st, { code: -1003 }, st === 429 ? { 'Retry-After': '30' } : {});
    const simbolos = u.searchParams.get('symbols') ? JSON.parse(u.searchParams.get('symbols')) : [u.searchParams.get('symbol')];
    if (u.pathname === '/api/v3/ticker/price') return responder(200, simbolos.map((s) => ({ symbol: s, price: '80479.38' })));
    if (u.pathname === '/api/v3/ticker') {
      const cierre = Math.round((reloj.s - 1.5) * 1000);
      const lista = simbolos.map((s) => ({ ...VENTANA, symbol: s, closeTime: cierre }));
      return responder(200, u.searchParams.get('symbols') ? lista : lista[0]);
    }
    if (u.pathname === '/api/v3/klines') {
      const n = Number(u.searchParams.get('limit'));
      const paso = u.searchParams.get('interval') === '15m' ? 900000 : 60000;
      const fin = Math.floor((reloj.s * 1000) / paso) * paso;
      return responder(200, Array.from({ length: n }, (_, i) => {
        const t = fin - (n - 1 - i) * paso;
        return [t, '1.0', '1.2', '0.9', '1.1', '10', t + paso - 1, '11.5', 20, '5', '5.5', '0'];
      }));
    }
    return responder(404, { code: -1 });
  };
  return { fetch, llamadas };
}

function crear(reloj, red, capacidades = { binance_data_cors: true, binance_ventanas: true }) {
  let ritmo = 'activo';
  let oculta = false;
  const local = new AlmacenamientoFalso();
  const c = new Cripto({ fetch: red.fetch, ahora: () => reloj.s, ahoraMs: reloj.ahoraMs, temporizador: reloj,
    almacen: new Almacen({ local, idb: null }), capacidades: () => capacidades, cadencias: () => ({ grandes_s: 3 }),
    ritmo: () => ritmo, oculta: () => oculta });
  const eventos = [];
  const con = c.conectar({ meta: (d) => eventos.push(['meta', d]), precios: (d) => eventos.push(['precios', d]), ventanas: (d) => eventos.push(['ventanas', d]) });
  return { c, con, eventos, local, ritmo: (r) => { ritmo = r; c.reprogramar(true); }, ocultar: (v) => { oculta = v; c.reprogramar(true); } };
}

test('cripto: precio cada 3 s con la vista visible (30 s en reposo) y nada oculta, en pausa o sin vista', async () => {
  const reloj = new Reloj();
  const red = binanceFalso(reloj);
  const x = crear(reloj, red);
  await reloj.avanzar(1000);
  assert.equal(x.eventos[0][0], 'meta');
  assert.equal(red.llamadas.filter((l) => l.host === 'api.binance.com').length, 0, 'sin la vista Cripto no se pide nada');
  x.con.visible(true);
  await reloj.avanzar(30000);
  const precio = red.llamadas.filter((l) => l.ruta === '/api/v3/ticker/price').map((l) => l.t);
  const huecos = precio.slice(1).map((t, i) => t - precio[i]);
  assert.ok(precio.length >= 9 && huecos.every((h) => Math.abs(h - 3) < 0.1), `precio: ${huecos.join(', ')}`);
  const p = x.eventos.filter((e) => e[0] === 'precios').at(-1)[1];
  assert.equal(Object.keys(p.m).length, 14);
  assert.equal(p.m.BTC[2], 'bin');
  x.ritmo('reposo');
  const n0 = red.llamadas.filter((l) => l.ruta === '/api/v3/ticker/price').length;
  await reloj.avanzar(61000);
  const enReposo = red.llamadas.filter((l) => l.ruta === '/api/v3/ticker/price').length - n0;
  assert.ok(enReposo >= 2 && enReposo <= 3, `en reposo: ${enReposo} en 61 s`);
  x.ritmo('pausa');
  const n1 = red.llamadas.length;
  await reloj.avanzar(120000);
  assert.equal(red.llamadas.length, n1, 'en pausa, nada');
  x.ritmo('activo');
  x.ocultar(true);
  await reloj.avanzar(60000);
  assert.equal(red.llamadas.length, n1, 'oculta, nada');
  x.con.cerrar();
});

test('cripto: el lapso elegido de las 14 cada 20 s (≤ 1 h) o 60 s (≥ 4 h); F6 con el closeTime; la ficha, los 10 lapsos', async (t) => {
  const reloj = new Reloj();
  const red = binanceFalso(reloj);
  const x = crear(reloj, red);
  x.con.visible(true);
  x.con.lapso('m30');
  await reloj.avanzar(61000);
  const ventanas = red.llamadas.filter((l) => l.ruta === '/api/v3/ticker');
  assert.ok(ventanas.length >= 3 && ventanas.length <= 4, `ventanas en 61 s: ${ventanas.length}`);
  assert.ok(ventanas.every((l) => l.url.endsWith('&windowSize=30m')));
  const v = x.eventos.filter((e) => e[0] === 'ventanas').at(-1)[1];
  assert.equal(Object.keys(v.m).length, 14);
  assert.deepEqual([v.m.BTC.m30.p, v.m.BTC.m30.vol, v.m.BTC.m30.ops, v.m.BTC.m30.f], [-0.06, 16174493.45, 54619, 'bin']);
  const f6 = x.c.medir();
  t.diagnostic(`F6: p50 ${f6.p50} s, p90 ${f6.p90} s (${f6.n} tickers)`);
  assert.ok(f6.n >= 42 && f6.p90 <= 5);
  x.con.lapso('h24');
  await reloj.avanzar(130000);
  const largas = red.llamadas.filter((l) => l.ruta === '/api/v3/ticker' && l.url.endsWith('windowSize=1d')).map((l) => l.t);
  assert.ok(largas.length >= 2 && largas.length <= 3 && largas[1] - largas[0] >= 59.5, 'h24 usa windowSize=1d cada 60 s');
  x.con.ficha('ETH');
  await reloj.avanzar(10000);
  const ficha = red.llamadas.filter((l) => l.url.includes('symbol=ETHUSDT&windowSize='));
  assert.equal(ficha.length, 10);
  assert.deepEqual(ficha.map((l) => new URL(l.url).searchParams.get('windowSize')), Object.values(VENTANAS_BINANCE));
  const w = x.eventos.filter((e) => e[0] === 'ventanas').at(-1)[1].m.ETH;
  assert.equal(Object.keys(w).length, 10);
  x.con.cerrar();
});

test('cripto: un 429 pausa según Retry-After sin insistir (ni con data-api); mientras, el precio sale de /api/grandes', async () => {
  const reloj = new Reloj();
  let st = 200;
  const red = binanceFalso(reloj, { estado: () => st });
  const x = crear(reloj, red);
  x.con.visible(true);
  await reloj.avanzar(4000);
  st = 429;
  await reloj.avanzar(3500);
  const tras429 = red.llamadas.filter((l) => l.host.includes('binance')).length;
  assert.equal(red.llamadas.filter((l) => l.host === 'data-api.binance.vision').length, 0, 'tras un 429 no se insiste con el otro host');
  assert.ok(JSON.parse(x.local.getItem('radar2.binance')).pausa_hasta > reloj.s);
  await reloj.avanzar(25000);
  assert.equal(red.llamadas.filter((l) => l.host.includes('binance')).length, tras429, 'en pausa no se llama a Binance');
  const radar = x.eventos.filter((e) => e[0] === 'precios').at(-1)[1];
  assert.equal(radar.m.BTC[2], 'radar');
  st = 200;
  await reloj.avanzar(15000);
  assert.ok(red.llamadas.filter((l) => l.host === 'api.binance.com').length > tras429, 'tras la pausa vuelve');
  x.con.cerrar();
});

test('cripto: si api.binance.com no responde, data-api.binance.vision (solo con P0-4); si no, /api/grandes', async () => {
  const reloj = new Reloj();
  const red = binanceFalso(reloj, { estado: () => 'red' });
  const x = crear(reloj, red);
  x.con.visible(true);
  await reloj.avanzar(4000);
  assert.ok(red.llamadas.some((l) => l.host === 'data-api.binance.vision'));
  assert.equal(x.eventos.filter((e) => e[0] === 'precios').at(-1)[1].m.SOL[2], 'bin');
  x.con.cerrar();
  const red2 = binanceFalso(reloj, { estado: () => 451 });
  const y = crear(reloj, red2, { binance_data_cors: false, binance_ventanas: true });
  y.con.visible(true);
  await reloj.avanzar(4000);
  assert.equal(red2.llamadas.filter((l) => l.host === 'data-api.binance.vision').length, 0);
  assert.equal(y.eventos.filter((e) => e[0] === 'precios').at(-1)[1].m.SOL[2], 'radar');
  y.con.cerrar();
});

test('cripto: velas de 1 min × 60 y de 15 min × 672 con el volumen en USDT; Planificador por prioridad', async () => {
  const reloj = new Reloj();
  const red = binanceFalso(reloj);
  const x = crear(reloj, red);
  const p1 = x.con.velas('BTC', '1m');
  const p15 = x.con.velas('PEPE', '15m');
  await reloj.avanzar(100);
  const [v1, v15] = await Promise.all([p1, p15]);
  assert.equal(v1.puntos.length, 60);
  assert.equal(v15.puntos.length, 672);
  assert.deepEqual(v1.puntos[0].slice(1), [1, 1.2, 0.9, 1.1, 11.5]);
  assert.ok(v1.puntos[1][0] - v1.puntos[0][0] === 60);
  assert.deepEqual(puntosKlines([['x'], [1000, '1', '1', '1', '0', '1', 2, '1']]), []);
  const plan = new Planificador({ ahoraMs: reloj.ahoraMs, setTimeout: reloj.setTimeout, clearTimeout: reloj.clearTimeout });
  const orden = [];
  const t = reloj.ahoraMs() + 1000;
  plan.poner('b', t, () => orden.push('b'), 2);
  plan.poner('a', t, () => orden.push('a'), 1);
  plan.poner('c', t + 1, () => orden.push('c'), 0);
  plan.antes('a', 5000, () => orden.push('no'), 1);             // ya está antes: no se mueve
  await reloj.avanzar(2000);
  assert.deepEqual(orden, ['a', 'b', 'c']);
  x.con.cerrar();
});
