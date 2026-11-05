// VERSION y SERIE del despliegue (§7.1 de spec-radar-pro.md) para /api/salud y el registro. Las escribe
// scripts/build.mjs en dist/version.json; si la función no lo encuentra (en local sin build, o si Vercel no lo
// incluye en la función: sin verificar), van en null.
import { readFileSync } from 'node:fs';

let cache = null;

export function versionActual() {
  if (cache) return cache;
  try {
    const v = JSON.parse(readFileSync(new URL('../dist/version.json', import.meta.url), 'utf8'));
    cache = { version: typeof v.version === 'string' ? v.version : null, serie: Number.isFinite(v.serie) ? v.serie : null };
  } catch {
    cache = { version: null, serie: null };
  }
  return cache;
}
