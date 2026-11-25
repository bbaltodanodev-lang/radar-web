// Tope por cliente de api/radar.js (lib/porcliente.js): 120 peticiones por minuto de una IP → 429 con Retry-After,
// sin caché; otra IP sigue entrando; sin cabecera de IP (dev y pruebas) no hay tope; el minuto siguiente vuelve a
// entrar. Uso: node --test pruebas/api/porcliente.test.mjs (sin red).
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';

const { default: radar } = await import('../../api/radar.js');
const { excedido, POR_MINUTO, reiniciarPorCliente } = await import('../../lib/porcliente.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { fijarReloj } = await import('../../lib/reloj.js');
fijarSalida(() => {});

const pedir = (ip) => new Request('https://radar.test/api/radar?ruta=hora', { headers: ip ? { 'x-real-ip': ip } : {} });

beforeEach(() => reiniciarPorCliente());
after(() => fijarReloj());

test('una IP que pasa del tope recibe 429 con Retry-After y sin caché; otra IP no', async () => {
  fijarReloj({ ahora: () => 1793750010 });   // el mismo minuto durante toda la prueba
  for (let i = 0; i < POR_MINUTO; i++) assert.notEqual((await radar.fetch(pedir('203.0.113.5'))).status, 429);
  const r = await radar.fetch(pedir('203.0.113.5'));
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('vercel-cdn-cache-control'), null);
  assert.notEqual((await radar.fetch(pedir('198.51.100.7'))).status, 429);
});

test('sin cabecera de IP no hay tope', () => {
  for (let i = 0; i < POR_MINUTO * 2; i++) assert.equal(excedido(pedir(null), 5000), null);
});

test('el minuto siguiente vuelve a entrar', () => {
  for (let i = 0; i < POR_MINUTO; i++) excedido(pedir('203.0.113.9'), 600);
  assert.ok(excedido(pedir('203.0.113.9'), 659) >= 1);
  assert.equal(excedido(pedir('203.0.113.9'), 660), null);
});
