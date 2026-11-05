// ent.js: lo que P3 (pruebas/paridad) no cubre por sí solo: el ent de la nube (sin buffer y con la hora de §2.3.1),
// la moneda quieta y el arranque del precio, el par más líquido de DexScreener, la info de GeckoTerminal, y que
// construirEnt y las funciones aplicar* nunca lanzan.
//
//   node --test pruebas/nucleo/ent.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CLAVES_ENT, aplicarDex, aplicarGtInfo, aplicarPrecios, aplicarSearch, aplicarShield, aplicarVelas, construirEnt,
  entPublicable, entVacio, epocaIso, faseDe, horaDex, limpiar, mapearShield, puntosVelas, redondearEnt, resumirGtInfo,
  resumirJupiter, resumirPar, sanearJson,
} from '../../web/nucleo/ent.js';
import { Historial } from '../../web/nucleo/historial.js';
import { SOL_MINT, crearVivo, horaEnNube, observarSlot } from '../../web/nucleo/precio.js';
import { poner } from '../../web/nucleo/validar.js';

const leer = (r) => JSON.parse(readFileSync(new URL(`../datos/${r}`, import.meta.url), 'utf8'));
const SEARCH = leer('fixtures-pro/jup_search_redes.json');
const [GTA6, TREND] = SEARCH.map((t) => t.id);
const T = 1793835100;

test('construirEnt: todas las claves de §2.3 en orden; sin datos, el ent vacío', () => {
  const vacio = construirEnt(crearVivo(), null, GTA6, T);
  assert.deepEqual(Object.keys(vacio), CLAVES_ENT);
  assert.deepEqual(vacio, entVacio(GTA6));
  assert.deepEqual(vacio.venta, { ok: null, t: null, r: null, m: null, app: null, fallos: 0, trampa: false });
  assert.deepEqual(Object.keys(entPublicable(vacio)), CLAVES_ENT);
});

test('la nube (§2.3.1): search con t1 = t_resp − Age, sin slots y sin buffer', () => {
  const vivo = crearVivo();
  const tResp = T, age = 2;
  const hechos = aplicarSearch(vivo, null, SEARCH, tResp - age);
  assert.deepEqual(hechos, [GTA6, TREND]);
  const maximo = Math.max(...SEARCH.map((t) => t.priceBlockId));
  for (const tok of SEARCH) {
    const ent = construirEnt(vivo, null, tok.id, T + 5);
    assert.equal(ent.t_precio, horaEnNube(tResp, age, tok.priceBlockId, maximo));
    assert.equal(ent.precio, tok.usdPrice);
    assert.deepEqual(ent.hist, { m5: null, h1: null, h6: null, h24: null });
    assert.equal(ent.sigma_h, null);
    assert.equal(ent.c_m5, tok.stats5m.priceChange ?? null);
    assert.equal(ent.t_act, Math.min(epocaIso(tok.updatedAt), tResp - age));
  }
  // con un Historial, search también lo alimenta (el monitor y el navegador)
  const h = new Historial();
  aplicarSearch(crearVivo(), h, SEARCH, T);
  assert.deepEqual([...h.series.keys()], [GTA6, TREND]);
  // con `mints`, solo los pedidos
  assert.deepEqual(aplicarSearch(crearVivo(), null, SEARCH, T, { mints: [TREND] }), [TREND]);
});

test('precio: arranque con el blockId más alto del lote, slot de SOL y moneda quieta (§3.5 de la v2)', () => {
  const vivo = crearVivo(), h = new Historial();
  const a = leer('fixtures-pro/jup_price_a.json');
  assert.deepEqual(aplicarPrecios(vivo, h, a, T).sort(), [GTA6, TREND].sort());
  const maximo = Math.max(...Object.values(a).map((d) => d.blockId));
  assert.equal(vivo.precios[GTA6][1], T - (maximo - a[GTA6].blockId) * 0.4);
  assert.deepEqual(vivo.slots, [[a[SOL_MINT].blockId, T]]);
  assert.deepEqual(vivo.sol, [a[SOL_MINT].usdPrice, T - (maximo - a[SOL_MINT].blockId) * 0.4, a[SOL_MINT].priceChange24h]);
  // misma respuesta 30 s después: GTA6 no cambió de blockId, pero sin ops5 < 5 no cuenta como quieta
  aplicarPrecios(vivo, h, a, T + 30);
  assert.notEqual(vivo.precios[GTA6][1], T + 30);
  // stats5m de GTA6 no trae numBuys ni numSells: ops5 es null (como _suma_ops) y tampoco es quieta
  aplicarSearch(vivo, h, SEARCH, T + 31);
  assert.equal(vivo.ents[GTA6].ops5, null);
  aplicarPrecios(vivo, h, a, T + 45);
  assert.notEqual(vivo.precios[GTA6][1], T + 45);
  // con ops5 < 5, el precio es el de ahora
  aplicarSearch(vivo, h, [{ ...SEARCH[0], stats5m: { numBuys: 1, numSells: 1 } }, SEARCH[1]], T + 50);
  assert.equal(vivo.ents[GTA6].ops5, 2);
  aplicarPrecios(vivo, h, a, T + 60);
  assert.equal(vivo.precios[GTA6][1], T + 60);
  assert.notEqual(vivo.precios[TREND][1], T + 60);                    // TREND tiene muchas operaciones
  assert.ok(h.series.get(GTA6).length >= 2);
  // un precio sin blockId o ≤ 0 no se usa
  assert.deepEqual(aplicarPrecios(crearVivo(), h, { [GTA6]: { usdPrice: 1 }, [TREND]: { usdPrice: 0, blockId: 1 } }, T), []);
});

test('DexScreener: el par con más liquidez de cada contrato y t_dato = t_resp − age − 15', () => {
  const pares = leer('fixtures/dex_tokens.json');
  const contratos = [...new Set(pares.map((p) => p.baseToken.address))].slice(0, 5);
  const otro = { ...pares[0], pairAddress: 'OtroPar', liquidity: { usd: 1 } };
  const vivo = crearVivo(), h = new Historial();
  assert.deepEqual(aplicarDex(vivo, h, [otro, ...pares], contratos, T, { age: '12' }), contratos);
  assert.equal(vivo.dex[pares[0].baseToken.address].pool, pares[0].pairAddress);
  assert.equal(vivo.dex[contratos[1]].t_dato, T - 12 - 15);
  assert.equal(horaDex(T, 'abc'), T - 15);
  assert.equal(horaDex(T, -3), T - 15);
  const r = resumirPar(pares[0], T);
  assert.equal(r.edad_horas, (T - pares[0].pairCreatedAt / 1000) / 3600);
  assert.equal(r.creado_en, pares[0].pairCreatedAt / 1000);
});

test('GeckoTerminal: info (dueños, top 10, permisos y trampa) y velas de 1 min con σ', () => {
  assert.deepEqual(resumirGtInfo(leer('fixtures-pro/gt_info_gta6.json'), T), {
    t: T, holders: 12417, top10: 23.2697, mint: 'no', freeze: 'no', honeypot: null, web: ['https://www.gta6sol.com'], twitter: 'GTA_6_COIN',
  });
  assert.deepEqual(resumirGtInfo(leer('fixtures-pro/gt_429.json'), T),
    { t: T, holders: null, top10: null, mint: null, freeze: null, honeypot: null, web: [], twitter: '' });
  const vivo = crearVivo();
  assert.equal(aplicarGtInfo(vivo, null, GTA6, leer('fixtures-pro/gt_info_gta6.json'), T), true);
  const ent = construirEnt(vivo, null, GTA6, T);
  assert.deepEqual([ent.holders, ent.top10, ent.mint_libre, ent.freeze_libre, ent.honeypot], [12417, 23.2697, true, true, null]);
  const ohlcv = leer('fixtures/gt_ohlcv.json');
  const puntos = puntosVelas(ohlcv);
  assert.equal(puntos.length, 60);
  assert.ok(puntos.every((p, i) => p.length === 5 && (i === 0 || p[0] > puntos[i - 1][0])));
  assert.equal(aplicarVelas(vivo, null, GTA6, ohlcv, 1793747700), true);
  assert.equal(construirEnt(vivo, null, GTA6, 1793747700).sigma_fuente, 'velas');
  assert.equal(aplicarVelas(vivo, null, TREND, { data: {} }, T), false);
});

test('Shield: graves y avisos en español', () => {
  const [graves, info] = mapearShield([{ type: 'HAS_FREEZE_AUTHORITY' }, { type: 'NOT_VERIFIED' }, { type: 'otro', severity: 'critical' }, { type: 'X' }]);
  assert.deepEqual(graves, ['pueden congelar tu saldo', 'aviso grave de Jupiter']);
  assert.deepEqual(info.map((i) => i.texto), ['pueden congelar tu saldo', 'sin verificar', 'aviso grave de Jupiter', 'aviso de Jupiter']);
  const vivo = crearVivo();
  aplicarShield(vivo, null, { [GTA6]: [{ type: 'NOT_SELLABLE' }] }, [GTA6, TREND], T);
  assert.deepEqual(construirEnt(vivo, null, GTA6, T).shield_graves, ['no se puede vender']);
  assert.equal(construirEnt(vivo, null, TREND, T).t_shield, T);       // revisada y limpia
});

test('utilidades de monitor_v2.py: fechas ISO, limpiar, resúmenes y redondeo', () => {
  assert.equal(epocaIso('2026-11-04T23:30:56.684791462Z'), 1793835056.684791);   // microsegundos truncados
  assert.equal(epocaIso('2025-01-29T00:42:42Z'), 1738111362);
  assert.equal(epocaIso('2026-11-04T23:30:56-06:00'), 1793856656);
  assert.equal(epocaIso('2026-02-30T00:00:00Z'), null);
  assert.equal(epocaIso(null), null);
  assert.equal(limpiar('  a\x00b ', 80), 'a b');
  assert.equal(limpiar('abcdef', 4), 'abc…');
  const j = resumirJupiter(SEARCH[0], T);
  assert.deepEqual([j.simbolo, j.contrato, j.launchpad, j.graduated_pool, j.ops5, j.mint_libre], ['GTA 6 Coin', GTA6, 'pump.fun', '9KgSWjrKCzS3EbUkvBKbgdwj8BwTdWzzqXKufDHAPS2a', null, true]);
  assert.equal(j.vol24, SEARCH[0].stats24h.buyVolume + SEARCH[0].stats24h.sellVolume);
  const e = redondearEnt({ ...entVacio('m'), precio: 0.0014222883209244507, t_precio: 1793835056.684791, c_m5: 1.005, sigma_h: 0.123456, venta: { ok: true, t: 1.25, r: 0.9604449, x: 1 } });
  assert.deepEqual([e.precio, e.t_precio, e.c_m5, e.sigma_h, e.venta], [0.00142229, 1793835056.7, 1, 0.1235, { ok: true, t: 1.2, r: 0.960445, x: 1 }]);
  assert.deepEqual(sanearJson({ a: [NaN, 1, { b: Infinity }], c: 'x' }), { a: [null, 1, { b: null }], c: 'x' });
  const ciclo = { a: 1 };
  ciclo.yo = ciclo;
  assert.deepEqual(sanearJson(ciclo), { a: 1, yo: null });
  assert.deepEqual(faseDe({ dex_id: 'pumpswap', pool: 'P' }, { graduated_pool: 'P' }), ['pumpswap', true]);
});

test('construirEnt y las funciones aplicar* nunca lanzan, con ninguna entrada', () => {
  const raros = [null, undefined, 0, NaN, -1, '', 'x', true, [], [1], {}, { a: 1 }, ['NaN', 1, 'j', 2], { dex_id: 5 }, new Map([['m', 1]]),
    Object.create(null), { precio: Infinity, t_precio: 'x' }, { graves: 5 }];
  let n = 0;
  for (const a of raros) {
    for (const b of raros) {
      const vivo = crearVivo();
      for (const mapa of ['precios', 'jup', 'dex', 'shield', 'gt_info', 'velas', 'venta', 'ents']) poner(vivo[mapa], 'm', mapa.length % 2 ? a : b);
      vivo.sol = b;
      observarSlot(vivo, a, b);
      const ent = construirEnt(vivo, null, 'm', 1793835100);
      assert.deepEqual(Object.keys(ent), CLAVES_ENT);
      assert.doesNotThrow(() => entPublicable(ent));
      assert.doesNotThrow(() => entPublicable(a));
      assert.doesNotThrow(() => {
        aplicarPrecios(vivo, null, a, b);
        aplicarSearch(vivo, new Historial(), [a, b], b, { mints: a });
        aplicarDex(vivo, null, [a, b], ['m', a], b, { age: a });
        aplicarShield(vivo, null, a, [b], b);
        aplicarGtInfo(vivo, null, 'm', a, b);
        aplicarVelas(vivo, null, 'm', a, b);
        construirEnt(a, b, 'm', a, b);
      });
      n++;
    }
  }
  assert.equal(n, raros.length ** 2);
});
