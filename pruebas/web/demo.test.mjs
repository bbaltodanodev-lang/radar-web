// web/demo/ (S6): el build la publica tal cual en /demo/, así que los archivos no pueden traer lo privado del PC (R1 y
// §6.5 de la v3): ni la revisión de Claude en X (la general ni la de cada moneda), ni alertas del servidor, ni
// posiciones, ni la fuente «X (revisión de Claude)». fuente.js también lo quita, pero eso no basta: cualquiera puede
// leer /demo/estado.json y /demo/vivo.txt.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { RAIZ } from './simulador.test.mjs';

const leer = (rel) => readFileSync(path.join(RAIZ, 'web', 'demo', rel), 'utf8');
const PRIVADO = /claude|revisi[oó]n de x|x\.com\/[A-Za-z0-9_]+\/status\//i;

test('demo/estado.json sin lo privado del PC: X vacío, sin revisión por moneda, alertas, posiciones ni fuente de X', () => {
  const texto = leer('estado.json');
  assert.ok(!texto.startsWith('﻿') && !texto.includes('\r'), 'UTF-8 sin BOM y LF');
  const e = JSON.parse(texto);
  assert.deepEqual(e.x, { actualizado: null, fuente: null, monedas: [], noticias: [], tendencias: [], ttwo: null });
  assert.deepEqual(e.alertas, []);
  assert.deepEqual(e.posiciones, []);
  const conX = e.candidatos.filter((c) => c.x !== null && c.x !== undefined).map((c) => c.simbolo);
  assert.deepEqual(conX, [], 'la revisión de Claude de cada moneda');
  const fuentes = e.fuentes.map((f) => f.nombre);
  assert.ok(fuentes.length >= 5 && fuentes.every((n) => !/^X\b|claude/i.test(n)), fuentes.join(', '));
  assert.deepEqual(e.fuentes_vivo.x, { edad_s: null });
  assert.equal(PRIVADO.exec(texto), null);
  // Lo demás de la demo sigue: las monedas, sus ent y el mercado.
  assert.ok(e.candidatos.length >= 20 && e.candidatos.every((c) => c.ent && c.contrato));
});

test('demo/vivo.txt sin alertas del servidor ni edad de la revisión de X', () => {
  const texto = leer('vivo.txt');
  assert.ok(!texto.startsWith('﻿') && !texto.includes('\r'), 'UTF-8 sin BOM y LF');
  assert.equal(/^event: alerta$/m.test(texto), false);
  const fuentes = texto.split('\n\n').filter((b) => b.startsWith('event: fuentes\n'));
  assert.ok(fuentes.length >= 1);
  for (const b of fuentes) {
    const datos = JSON.parse(b.split('\n').find((l) => l.startsWith('data: ')).slice(6));
    assert.deepEqual(datos.x, { edad_s: null });
  }
  assert.equal(PRIVADO.exec(texto), null);
  for (const n of ['hola', 'precios', 'actividad']) assert.match(texto, new RegExp(`^event: ${n}$`, 'm'));
});
