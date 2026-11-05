// Pruebas (§8.8 de spec-radar-pro.md). Reúne los *.test.mjs que existan y llama a node --test con la lista
// explícita de archivos. Una carpeta que todavía no existe no rompe nada.
// - npm test (node scripts/pruebas.mjs): pruebas/nucleo, api, web, ui y push.
// - npm run test:build (node scripts/pruebas.mjs build): pruebas/build (después de node scripts/build.mjs).
// - node scripts/pruebas.mjs nucleo web: solo esas carpetas.
// pruebas/paridad (necesita Python y monitor/) y pruebas/medir (necesita la red) no van aquí: se ejecutan a mano.
// Sin RADAR_FUENTE, se pone «fixtures»: ninguna prueba sale a la red.
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GRUPOS = { todas: ['nucleo', 'api', 'web', 'ui', 'push'], build: ['build'] };
const PERMITIDAS = new Set([...GRUPOS.todas, ...GRUPOS.build]);

const pedidas = process.argv.slice(2);
let carpetas;
if (!pedidas.length) carpetas = GRUPOS.todas;
else if (pedidas.length === 1 && GRUPOS[pedidas[0]]) carpetas = GRUPOS[pedidas[0]];
else carpetas = pedidas;
const raras = carpetas.filter((c) => !PERMITIDAS.has(c));
if (raras.length) {
  console.error(`pruebas: carpeta desconocida: ${raras.join(', ')} (se admiten ${[...PERMITIDAS].join(', ')})`);
  process.exit(2);
}

const archivos = [];
for (const carpeta of carpetas) {
  let nombres = [];
  try { nombres = await readdir(path.join(raiz, 'pruebas', carpeta)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const n of nombres.filter((x) => x.endsWith('.test.mjs')).sort()) archivos.push(`pruebas/${carpeta}/${n}`);
}
if (!archivos.length) {
  console.log(`pruebas: no hay *.test.mjs en pruebas/{${carpetas.join(',')}}: nada que probar.`);
  process.exit(0);
}
console.log(`pruebas: ${archivos.length} archivos (${carpetas.join(', ')})`);
const r = spawnSync(process.execPath, ['--test', ...archivos], {
  cwd: raiz,
  stdio: 'inherit',
  env: { ...process.env, RADAR_FUENTE: process.env.RADAR_FUENTE ?? 'fixtures' },
});
if (r.error) throw r.error;
process.exit(r.status ?? 1);
