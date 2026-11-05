// P37 (§11.5 y §2.3.1 de spec-radar-pro.md): Shield por antigüedad. Regeneraciones simuladas de /api/estado cada 15,
// 30 y 60 s durante 2 h (reloj simulado, fetch falso con los fixtures, sin red): tras 5 min las 80 monedas tienen
// Shield de menos de 1800 s y siguen así hasta el final; como mucho 1 llamada a Shield por minuto una vez cubiertas
// (1 cada 15 s mientras falte alguna); /api/moneda usa el Shield del memo sin pedir otro.
// Uso: node --test pruebas/api/shield.test.mjs
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'red';
delete process.env.JUP_API_KEY;

const { default: radar } = await import('../../api/radar.js');
const { configurarRed } = await import('../../lib/red.js');
const { fijarReloj } = await import('../../lib/reloj.js');
const { fijarSalida, reiniciarRegistro } = await import('../../lib/registro.js');
const { fetchDeFixtures } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarLimites } = await import('../../lib/limites.js');
const { reiniciarEstado, SHIELD } = await import('../../lib/estado.js');

const T0 = 1793750000;
let T = T0;
let temporizadores = [];
let llamadasShield = [];
let otras = 0;

fijarReloj({ ahora: () => T, dormir: (ms) => new Promise((r) => temporizadores.push({ t: T + ms / 1000, r })) });
configurarRed({ fetch: fetchDeFixtures({ reloj: () => T, anotar: (u) => {
  if (!u.startsWith('https://')) throw new Error(`URL rara: ${u}`);
  if (u.includes('/ultra/v1/shield')) llamadasShield.push(T);
  else otras++;
} }) });

const vuelta = () => new Promise((r) => setImmediate(r));

/** Espera una promesa con el reloj simulado: si se queda esperando a un temporizador, adelanta el reloj. */
async function correr(promesa) {
  let fin = false;
  promesa.then(() => { fin = true; }, () => { fin = true; });
  for (let guardia = 0; guardia < 10000; guardia++) {
    for (let i = 0; i < 6 && !fin; i++) await vuelta();
    if (fin) return promesa;
    if (!temporizadores.length) continue;
    temporizadores.sort((a, b) => a.t - b.t);
    const x = temporizadores.shift();
    T = Math.max(T, x.t);
    x.r();
  }
  throw new Error('la petición no terminó');
}

async function estado() {
  const r = await correr(radar.fetch(new Request('https://radar.test/api/radar?ruta=estado')));
  assert.equal(r.status, 200);
  return correr(r.json());
}

function reiniciar() {
  reiniciarMemo();
  reiniciarLimites();
  reiniciarEstado();
  reiniciarRegistro();
  temporizadores = [];
  llamadasShield = [];
  otras = 0;
  T = T0;
}

before(() => fijarSalida(() => {}));
after(() => {
  fijarReloj();
  configurarRed();
});

for (const cada of [15, 30, 60]) {
  describe(`P37 · /api/estado cada ${cada} s durante 2 h`, () => {
    const muestras = [];
    let ultimo = null;
    before(async () => {
      reiniciar();
      for (let k = 0; T0 + k * cada < T0 + 7200; k++) {
        T = Math.max(T, T0 + k * cada);
        const e = await estado();
        const cubiertas = e.candidatos.filter((c) => c.ent.t_shield !== null && e.publicado - c.ent.t_shield < SHIELD.vida_s).length;
        muestras.push({ t: T, cubiertas, total: e.candidatos.length });
        ultimo = e;
      }
    });

    test('el universo es de 80 monedas en todas las regeneraciones', () => {
      for (const m of muestras) assert.equal(m.total, 80);
    });

    test('las 80 tienen Shield de < 1800 s tras 4 llamadas, en ≤ 4 min, y desde los 5 min hasta el final', () => {
      const primera = muestras.find((m) => m.cubiertas === m.total);
      assert.ok(primera, 'nunca se cubrieron las 80');
      assert.ok(primera.t - T0 <= 240, `cubiertas a los ${primera.t - T0} s`);
      assert.ok(llamadasShield.filter((t) => t <= primera.t).length <= 4);
      for (const m of muestras.filter((x) => x.t >= T0 + 300)) assert.equal(m.cubiertas, m.total, `a los ${m.t - T0} s`);
    });

    test('Shield: 1 llamada cada 15 s al llenar y como mucho 1 por minuto después', (t) => {
      const lleno = muestras.find((m) => m.cubiertas === m.total).t;
      t.diagnostic(`cada ${cada} s: ${muestras.length} regeneraciones, 80 cubiertas a los ${lleno - T0} s, `
        + `${llamadasShield.length} llamadas a Shield en 2 h (${llamadasShield.filter((x) => x <= lleno).length} al llenar)`);
      const despues = llamadasShield.filter((t) => t > lleno);
      for (const t of despues) assert.ok(despues.filter((x) => x > t - 60 && x <= t).length <= 1, `más de 1 en el minuto de ${t - T0}`);
      for (let i = 1; i < llamadasShield.length; i++) assert.ok(llamadasShield[i] - llamadasShield[i - 1] >= 15 - 1e-9);
      // Renueva el lote más viejo cada minuto: unas 120 llamadas en 2 h (y nunca más de una cada 15 s).
      assert.ok(llamadasShield.length <= 4 + Math.ceil(7200 / 60), `${llamadasShield.length} llamadas`);
      assert.ok(llamadasShield.length >= 7200 / 60 / 2, `${llamadasShield.length} llamadas: no renueva`);
    });

    test('/api/moneda usa el Shield del memo (no pide otro)', async () => {
      const c = ultimo.candidatos[10].contrato;
      T += 11;                                  // fuera de la ventana de la última regeneración
      const antes = llamadasShield.length;
      const r = await correr(radar.fetch(new Request(`https://radar.test/api/radar?ruta=moneda&c=${c}`)));
      const ficha = await correr(r.json());
      assert.equal(r.status, 200);
      assert.equal(llamadasShield.length, antes);
      assert.ok(Array.isArray(ficha.seguridad.shield));
      assert.ok(ficha.moneda.ent.t_shield !== null);
    });
  });
}
