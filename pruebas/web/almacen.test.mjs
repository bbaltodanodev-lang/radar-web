// P9 (almacen) · Buffer en el dispositivo (§3.6 y §6.9 de spec-radar-pro.md): web/almacen.js con un localStorage y
// un IndexedDB falsos (Maps), y la siembra desde IndexedDB en web/fuente.js. Sin red.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Almacen, MAX_MINTS, loteDeCambios } from '../../web/almacen.js';
import { Anillos } from '../../web/nucleo/anillos.js';
import { Historial } from '../../web/nucleo/historial.js';
import { AlmacenamientoFalso, Reloj, T0, crearIdbFalso, crearMotor } from './simulador.test.mjs';

const B58 = ['123456789', 'ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz'].join('');
const mint = (i) => `Abm${B58[Math.floor(i / 58) % 58]}${B58[i % 58]}abcdefghijkmnopqrstuvwxyzABCDEFGH`;
const nuevo = (idb = crearIdbFalso(), local = new AlmacenamientoFalso()) =>
  new Almacen({ local, sesion: new AlmacenamientoFalso(), idb: idb.indexedDB, rango: idb.IDBKeyRange, temporizador: new Reloj() });

test('P9: en modo privado (localStorage e IndexedDB que fallan) nada lanza y todo sigue en memoria', async () => {
  const a = new Almacen({ local: new AlmacenamientoFalso(true), sesion: new AlmacenamientoFalso(true), idb: crearIdbFalso({ roto: true }).indexedDB, rango: null, temporizador: new Reloj() });
  assert.equal(a.escribirLocal('radar2.seguidas', [mint(1)]), false);
  assert.deepEqual(a.seguidas(), [mint(1)]);                  // queda en memoria
  assert.equal(a.leerSesion('radar2.cli'), null);
  assert.equal(await a.guardarSeries({ m1: [{ c: mint(1), h: 3600, m1: [[3600, 1]] }] }), 0);
  assert.deepEqual(await a.leerSeries([mint(1)], T0), { m1: {}, m15: {}, fotos: {} });
  assert.deepEqual(await a.purgarSeries(T0), { borrados: 0, mints_fuera: [] });
  // IndexedDB que nunca responde: a los 4 s se da por perdido.
  const reloj = new Reloj();
  const mudo = new Almacen({ local: new AlmacenamientoFalso(), idb: crearIdbFalso({ mudo: true }).indexedDB, rango: crearIdbFalso().IDBKeyRange, temporizador: reloj });
  const p = mudo.leerSeries([mint(1)], T0);
  await reloj.avanzar(4500);
  assert.deepEqual(await p, { m1: {}, m15: {}, fotos: {} });
});

test('P9: ★ en localStorage: como mucho 30, sin repetir y solo contratos válidos', () => {
  const local = new AlmacenamientoFalso();
  const a = nuevo(crearIdbFalso(), local);
  const lista = [mint(1), mint(1), 'no-es-contrato', ...Array.from({ length: 40 }, (_, i) => mint(10 + i))];
  a.guardarSeguidas(lista);
  const s = a.seguidas();
  assert.equal(s.length, 30);
  assert.equal(new Set(s).size, 30);
  assert.equal(s[0], mint(1));
  local.setItem('radar2.seguidas', '{roto');
  assert.deepEqual(a.seguidas().length, 30);                  // JSON roto: vale la memoria
});

test('P9: avisos como mucho 1 por clave cada 30 min (mapa compartido con app.js) y las 50 alertas más nuevas', () => {
  const local = new AlmacenamientoFalso();
  const a = nuevo(crearIdbFalso(), local);
  local.setItem('radar2.avisos', JSON.stringify({ [mint(1)]: T0 - 10 }));   // lo que escribió app.js
  assert.equal(a.puedeAvisar(`si:${mint(1)}`, T0), true);
  assert.equal(a.puedeAvisar(`si:${mint(1)}`, T0 + 600), false);
  assert.equal(a.puedeAvisar(`si:${mint(1)}`, T0 + 1801), true);
  assert.equal(JSON.parse(local.getItem('radar2.avisos'))[`si:${mint(1)}`], T0 + 1801);
  for (let i = 0; i < 60; i++) a.guardarAlerta({ id: 1000 + i, t: T0 + i, titulo: `a${i}` });
  const al = a.alertas();
  assert.equal(al.length, 50);
  assert.equal(al[0].id, 1059);
});

test('P9: guardar y leer por rango: m1 de las últimas 24 h, m15 y fotos de 12 h', async () => {
  const idb = crearIdbFalso();
  const a = nuevo(idb);
  const c = mint(1);
  const ahora = T0;
  const h = (k) => Math.floor(ahora / 3600) * 3600 - k * 3600;
  const lote = {
    m1: [{ c, h: h(0), m1: [[h(0), 1.0], [h(0) + 60, 1.1]] }, { c, h: h(30), m1: [[h(30), 0.5]] }, { c, h: h(23), m1: [[h(23) + 1800, 0.9]] }],
    m15: [{ c, m15: [[h(100), 0.2], [h(1), 0.8]], t_ult: h(1) }],
    fotos: [{ c, h: ahora - 3600, t: ahora - 3600, stats: { buyVolume: 1 } }, { c, h: ahora - 50000, t: ahora - 50000, stats: { buyVolume: 2 } }],
  };
  assert.equal(await a.guardarSeries(lote), 6);
  const r = await a.leerSeries([c, mint(2)], ahora);
  assert.deepEqual(r.m1[c], [[h(23) + 1800, 0.9], [h(0), 1.0], [h(0) + 60, 1.1]]);   // la de hace 30 h no
  assert.deepEqual(r.m15[c], [[h(100), 0.2], [h(1), 0.8]]);
  assert.deepEqual(r.fotos[c], [{ t: ahora - 3600, stats: { buyVolume: 1 } }]);
  assert.equal(r.m1[mint(2)], undefined);
});

test('P9: cada escritura por minuto solo toca los registros de la hora en curso que cambiaron', async () => {
  const idb = crearIdbFalso();
  const a = nuevo(idb);
  const hist = new Historial();
  const anillos = new Anillos();
  const activas = [mint(1), mint(2)];
  const quieta = mint(3);
  let ahora = Math.floor(T0 / 3600) * 3600 + 1800;               // a mitad de una hora
  hist.agregar(quieta, ahora - 30, 5);                           // un solo precio y nada más
  const escrituras = [];
  for (let minuto = 0; minuto < 90; minuto++) {                   // 90 min: cruza un cambio de hora
    for (let s = 0; s < 60; s += 5) {
      ahora += 5;
      for (const [i, c] of activas.entries()) hist.agregar(c, ahora, 1 + i + 0.001 * ((minuto * 12 + s / 5) % 7));
    }
    anillos.cerrar(hist, ahora);
    const antes = idb.log.length;
    await a.guardarSeries(loteDeCambios(anillos, anillos.tomarCambios(), []));
    escrituras.push({ ahora, log: idb.log.slice(antes) });
  }
  for (const { ahora: t, log } of escrituras.slice(2)) {
    const horaActual = Math.floor((t - 60) / 3600) * 3600;
    const m1 = log.filter((x) => x[1] === 'm1');
    assert.ok(m1.length <= activas.length * 2, `demasiados registros en una escritura: ${m1.length}`);
    for (const [, , clave] of m1) {
      assert.ok(activas.includes(clave[0]), 'la moneda quieta no se reescribe');
      assert.ok(clave[1] === horaActual || clave[1] === horaActual - 3600, 'solo la hora en curso (o la anterior, al cambiar de hora)');
    }
    assert.equal(new Set(log.map((x) => x[3])).size <= 1, true, 'una sola transacción por escritura');
  }
  // Cada registro de una hora tiene como mucho 60 cierres, y la hora anterior quedó completa.
  const r = await a.leerSeries(activas, ahora);
  for (const c of activas) {
    const porHora = new Map();
    for (const [t] of r.m1[c]) porHora.set(Math.floor(t / 3600), (porHora.get(Math.floor(t / 3600)) || 0) + 1);
    for (const n of porHora.values()) assert.ok(n <= 60);
  }
  // Las escrituras de m15 solo salen al cerrar cada cuarto de hora.
  const conM15 = escrituras.filter(({ log }) => log.some((x) => x[1] === 'm15')).length;
  assert.ok(conM15 >= 5 && conM15 <= 7, `escrituras con m15: ${conM15}`);
});

test('P9: tope de 200 mints: salen los de dato más viejo (salvo los vivos) y la purga de 24 h / 7 d / 12 h', async () => {
  const idb = crearIdbFalso();
  const a = nuevo(idb);
  const ahora = Math.floor(T0 / 3600) * 3600;
  const lote = { m1: [], m15: [], fotos: [] };
  for (let i = 0; i < MAX_MINTS + 10; i++) lote.m1.push({ c: mint(i), h: ahora - 3600 * Math.floor(i / 20), m1: [[ahora - 3600 * Math.floor(i / 20), 1]] });
  lote.m1.push({ c: mint(1), h: ahora - 30 * 3600, m1: [[ahora - 30 * 3600, 1]] });   // de hace 30 h: se purga
  lote.m15.push({ c: mint(500), m15: [[ahora - 8 * 86400, 1]], t_ult: ahora - 8 * 86400 });
  lote.fotos.push({ c: mint(2), h: ahora - 13 * 3600, t: ahora - 13 * 3600, stats: {} });
  await a.guardarSeries(lote);
  const vivo = mint(MAX_MINTS + 9);                                // de los más viejos, pero en el universo
  const r = await a.purgarSeries(ahora + 60, new Set([vivo]));
  assert.equal(r.mints_fuera.length, 10);
  assert.ok(!r.mints_fuera.includes(vivo));
  for (const c of r.mints_fuera) assert.ok(Number(B58.indexOf(c[4])) * 58 + B58.indexOf(c[5]) >= 189, `salió uno nuevo: ${c}`);
  const quedan = new Set([...idb.bases.get('radar').almacenes.get('m1').datos.values()].map((x) => x.k[0]));
  assert.equal(quedan.size, MAX_MINTS);
  assert.equal(idb.contar('radar', 'm15'), 0);
  assert.equal(idb.contar('radar', 'fotos'), 0);
  assert.ok(![...idb.bases.get('radar').almacenes.get('m1').datos.values()].some((x) => x.k[1] === ahora - 30 * 3600));
});

test('P9: siembra desde IndexedDB al abrir: anillos, la última hora en el Historial (σ, c_m5 y spark al momento) y fotos', async () => {
  const idb = crearIdbFalso();
  const reloj = new Reloj();
  const a = nuevo(idb);
  const c = mint(7);
  const ahora = reloj.s;
  const cierres = [];
  for (let k = 90; k >= 1; k--) cierres.push([Math.floor((ahora - k * 60) / 60) * 60, 1 + 0.01 * Math.sin(k)]);
  const porHora = new Map();
  for (const x of cierres) {
    const h = Math.floor(x[0] / 3600) * 3600;
    if (!porHora.has(h)) porHora.set(h, []);
    porHora.get(h).push(x);
  }
  await a.guardarSeries({ m1: [...porHora].map(([h, m1]) => ({ c, h, m1 })), m15: [{ c, m15: [[ahora - 86400 * 3, 0.5]], t_ult: ahora - 86400 * 3 }],
    fotos: [{ c, h: ahora - 3600, t: ahora - 3600, stats: { buyVolume: 10, sellVolume: 5, numBuys: 3, numSells: 2 } }] });
  const sim = crearMotor({ reloj, idb });
  const n = sim.motor.cargarSeries([c]);
  await reloj.avanzar(100);
  assert.ok((await n) > 0);
  assert.equal(sim.motor.anillos.serie(c, 'm1').length, 90);
  assert.equal(sim.motor.anillos.serie(c, 'm15').length, 1);
  assert.ok(sim.motor.historial.series.get(c).length >= 59);
  const t = reloj.s;
  assert.ok(sim.motor.historial.precioHace(c, 300, t) > 0, 'c_m5 al momento');
  assert.ok(sim.motor.historial.sigmaH(c, t) !== null, 'σ al momento (≥ 20 rendimientos)');
  assert.ok(sim.motor.historial.spark(c, t) !== null, 'spark al momento');
  assert.equal(sim.motor.fotos1h.get(c).length, 1);
  // Lo recién leído no se vuelve a escribir.
  const antes = idb.log.length;
  await sim.motor.guardarSeries();
  assert.equal(idb.log.length, antes);
  // Un segundo cargarSeries del mismo mint no vuelve a leer.
  assert.equal(await sim.motor.cargarSeries([c]), 0);
});
