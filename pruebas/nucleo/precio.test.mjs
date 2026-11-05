// precio.js: slot_ahora, hora_de_bloque (con el arranque), elegir_precio, la hora del precio en la nube (§2.3.1 y
// §2.5) y el reanclaje de /api/precios en el navegador (§2.5).
//
//   node --test pruebas/nucleo/precio.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SLOTS, SEG_POR_SLOT, crearVivo, deltaReanclaje, elegirPrecio, horaDeBloque, horaEnNube, observarSlot, reanclar,
  slotAhora,
} from '../../web/nucleo/precio.js';
import { poner } from '../../web/nucleo/validar.js';

const T = 1793835000;

test('slotAhora: máximo de slot + (t − t_obs)/0,4 de los últimos 10 min; como mucho 20 observaciones', () => {
  const vivo = crearVivo();
  assert.equal(slotAhora(vivo, T), null);
  observarSlot(vivo, 1000, T - 10);
  observarSlot(vivo, 1020, T - 4);                     // va 5 slots detrás de la primera
  assert.equal(slotAhora(vivo, T), 1030);
  assert.equal(slotAhora(vivo.slots, T), 1030);       // también con la lista
  assert.equal(slotAhora(vivo, T + 601), null);        // más de 10 min
  for (let i = 0; i < 30; i++) observarSlot(vivo, 2000 + i, T + i);
  assert.equal(vivo.slots.length, MAX_SLOTS);
  assert.equal(SEG_POR_SLOT, 0.4);
});

test('horaDeBloque: contra el slot real, acotada a t1; en el arranque, con el blockId más alto del lote', () => {
  const vivo = crearVivo();
  assert.equal(horaDeBloque(vivo, T, 900, 1000), T - 40);   // arranque: (1000 − 900) × 0,4
  assert.equal(horaDeBloque(vivo, T, 900), T);              // sin nada, t1
  assert.equal(horaDeBloque(vivo, T, null, 1000), T);
  observarSlot(vivo, 1000, T);
  assert.equal(horaDeBloque(vivo, T, 990, 5000), T - 4);    // con slot_ahora no se usa el respaldo
  assert.equal(horaDeBloque(vivo, T, 1010), T);             // un bloque «del futuro» se acota a t1
  assert.throws(() => horaDeBloque([], T, 1, 'x'));         // como Python: un respaldo que no es un número
});

test('elegirPrecio: price v3 si tiene ≤ precio_si; si no, el más nuevo (a igual hora j, s, d)', () => {
  const vivo = crearVivo();
  poner(vivo.precios, 'm', [2, T - 20, 'j', 5]);
  poner(vivo.jup, 'm', { precio: 3, t_precio: T - 5 });
  poner(vivo.dex, 'm', { precio: 4, t_dato: T - 1 });
  assert.deepEqual(elegirPrecio(vivo, 'm', T, 30), [2, T - 20, 'j']);
  assert.deepEqual(elegirPrecio(vivo, 'm', T, 10), [4, T - 1, 'd']);
  poner(vivo.dex, 'm', { precio: 4, t_dato: T - 5 });
  assert.deepEqual(elegirPrecio(vivo, 'm', T, 10), [3, T - 5, 's']);
  poner(vivo.precios, 'm', [2, T - 5, 'j', 5]);
  assert.deepEqual(elegirPrecio(vivo, 'm', T + 100, 10), [2, T - 5, 'j']);
  poner(vivo.precios, 'm', [0, T, 'j', 5]);
  poner(vivo.jup, 'm', { precio: 'x', t_precio: T });
  poner(vivo.dex, 'm', { precio: 4, t_dato: null });
  assert.equal(elegirPrecio(vivo, 'm', T), null);
  assert.equal(elegirPrecio(vivo, 'otra', T), null);
  poner(vivo.jup, 'r', 'texto');
  assert.throws(() => elegirPrecio(vivo, 'r', T));          // como Python (construirEnt lo atrapa)
});

test('la hora en la nube y el reanclaje de /api/precios', () => {
  // t_precio = t_resp − Age − (referencia − blockId) × 0,4, acotado a ≤ t_resp − Age
  assert.equal(horaEnNube(T, '3', 990, 1000), T - 3 - 4);
  assert.equal(horaEnNube(T, null, 1000, 1000), T);
  assert.equal(horaEnNube(T, -5, 1010, 1000), T);
  assert.equal(horaEnNube(T, 2, 990, null), T - 2);
  // el navegador ve SOL 10 slots (4 s) más nuevo de lo que calculó la nube: todo se corre +4 s, sin pasar de ahora
  const obs = [[1010, T]];
  const delta = deltaReanclaje(1000, T - 8, obs, T);
  assert.equal(delta, 4);
  assert.equal(reanclar(T - 20, delta, T), T - 16);
  assert.equal(reanclar(T - 2, delta, T), T);
  assert.equal(deltaReanclaje(1000, T - 8, [], T), 0);     // sin slot_ahora, la hora de la nube
  assert.equal(deltaReanclaje('x', T, obs, T), 0);
});
