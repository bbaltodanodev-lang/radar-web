// Copias de Radar Pro que salen del monitor (spec-radar-pro.md, §1.6 regla 2 y §11.3 T1, pasos 1 y 9).
//
//   node scripts/sincronizar.mjs              copia monitor/web/v2/modelo.js → web/modelo.js (byte a byte),
//                                             monitor/web/v3/lapsos.js → web/lapsos.js y su foto de prueba
//                                             (monitor/pruebas/datos/estado-lapsos.json → pruebas/datos/lapsos/;
//                                             spec-lapsos-dinero.md §7, T3), los fixtures y ejemplos de la v2 →
//                                             pruebas/datos/, y los fixtures de la
//                                             investigación (monitor/diseno/fixtures-pro/*.body) → pruebas/datos/
//                                             fixtures-pro/ con los nombres de la tabla de T1 (paso 9)
//   node scripts/sincronizar.mjs --decision   escribe lib/decision.json con el bloque «decision» de
//                                             monitor/config.json y nada más; si no hay bloque, no escribe nada
//   node scripts/sincronizar.mjs --verificar  compara los hashes de las copias con los originales y sale con 1 si
//                                             alguno falta o difiere (P32); también avisa si lib/decision.json
//                                             ya no coincide con config.json (solo aviso)
//
// Opciones (para las pruebas): --monitor <carpeta> (por defecto ../monitor, junto a radar-web) y --raiz <carpeta>
// (por defecto, radar-web).
//
// Reglas: del monitor solo se lee, nunca se escribe. De config.json solo se usa el bloque «decision»: los demás
// bloques no se copian, no se imprimen y no se guardan en ningún sitio. Si config.json no es un JSON válido, el
// mensaje de error no repite nada de su contenido. Una copia solo se escribe si cambió.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));

// Fixtures de Radar Pro: nombre en pruebas/datos/fixtures-pro/ ← archivo de la investigación del 4-11-2026.
export const FIXTURES_PRO = Object.freeze([
  ['jup_toptrending_1h.json', '01_jup_trending.body'],
  ['jup_search_redes.json', '02_jup_search.body'],
  ['jup_price_a.json', '03_jup_price.body'],
  ['jup_price_b.json', '13_jup_price2.body'],
  ['dex_tokens_redes.json', '04_dex_tokens.body'],
  ['gt_429.json', '05_gt_pool.body'],
  ['gt_pool.json', '05b_gt_pool.body'],
  ['gt_ohlcv_min1.json', '06_gt_ohlcv_min1.body'],
  ['gt_trades.json', '07b_gt_trades_trend.body'],
  ['gt_info_gta6.json', '08b_gt_info_gta6.body'],
  ['gt_info_trend.json', '09_gt_info_trend.body'],
  ['cg_bitcoin.json', '10_cg_bitcoin.body'],
  ['bn_24hr.json', '11_bn_24hr.body'],
  ['bn_ventana_30m.json', '12_bn_rolling30m.body'],
]);
export const EJEMPLOS = Object.freeze(['estado-v2.json', 'vivo.txt', 'esquema.json']);

function opciones(argv) {
  const o = { decision: false, verificar: false, monitor: null, raiz: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--decision') o.decision = true;
    else if (a === '--verificar') o.verificar = true;
    else if (a === '--monitor' && i + 1 < argv.length) o.monitor = argv[++i];
    else if (a === '--raiz' && i + 1 < argv.length) o.raiz = argv[++i];
    else throw new Error(`opción desconocida: ${a}`);
  }
  if (o.decision && o.verificar) throw new Error('usa --decision o --verificar, no las dos');
  o.raiz = resolve(o.raiz || join(AQUI, '..'));
  o.monitor = resolve(o.monitor || join(o.raiz, '..', 'monitor'));
  return o;
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function leerSiExiste(ruta) {
  try {
    return await readFile(ruta);
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

async function listar(carpeta) {
  try {
    const nombres = await readdir(carpeta, { withFileTypes: true });
    return nombres.filter((d) => d.isFile()).map((d) => d.name).sort();
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

/** Pares [origen, destino] (rutas absolutas) de todo lo que se copia, y lo que falta en el monitor. */
export async function planDeCopias(raiz, monitor) {
  const pares = [], faltan = [];
  pares.push([join(monitor, 'web', 'v2', 'modelo.js'), join(raiz, 'web', 'modelo.js')]);
  // Los 10 lapsos de «¿Cuánto habría ganado?» (spec-lapsos-dinero.md §4.2): el mismo módulo byte a byte, y la foto
  // de 80 monedas de sus pruebas (solo {sol_usd, candidatos: [{simbolo, ent}]}).
  pares.push([join(monitor, 'web', 'v3', 'lapsos.js'), join(raiz, 'web', 'lapsos.js')]);
  pares.push([join(monitor, 'pruebas', 'datos', 'estado-lapsos.json'), join(raiz, 'pruebas', 'datos', 'lapsos', 'estado-lapsos.json')]);
  const fixtures = await listar(join(monitor, 'diseno', 'fixtures'));
  if (fixtures === null || fixtures.length === 0) faltan.push('diseno/fixtures/');
  for (const n of fixtures || []) {
    pares.push([join(monitor, 'diseno', 'fixtures', n), join(raiz, 'pruebas', 'datos', 'fixtures', n)]);
  }
  for (const n of EJEMPLOS) {
    pares.push([join(monitor, 'diseno', 'ejemplos', n), join(raiz, 'pruebas', 'datos', 'ejemplos', n)]);
  }
  for (const [destino, origen] of FIXTURES_PRO) {
    let fuente = join(monitor, 'diseno', 'fixtures-pro', origen);
    if ((await leerSiExiste(fuente)) === null) {
      const p0 = join(raiz, 'pruebas', 'p0-fixtures', destino);   // P0-9 (T0), solo si faltaba en fixtures-pro
      if ((await leerSiExiste(p0)) !== null) fuente = p0;
    }
    pares.push([fuente, join(raiz, 'pruebas', 'datos', 'fixtures-pro', destino)]);
  }
  return { pares, faltan };
}

export async function copiar(raiz, monitor, salida = console) {
  const { pares, faltan } = await planDeCopias(raiz, monitor);
  let copiados = 0, iguales = 0;
  for (const [origen, destino] of pares) {
    const bytes = await leerSiExiste(origen);
    if (bytes === null) {
      faltan.push(origen);
      continue;
    }
    const actual = await leerSiExiste(destino);
    if (actual !== null && actual.equals(bytes)) {
      iguales++;
      continue;
    }
    await mkdir(dirname(destino), { recursive: true });
    await writeFile(destino, bytes);
    copiados++;
  }
  salida.log(`sincronizar: ${copiados} copiados, ${iguales} sin cambios.`);
  for (const f of faltan) salida.error(`sincronizar: falta en el monitor: ${f}`);
  return faltan.length === 0 ? 0 : 1;
}

/** El bloque «decision» de config.json, o undefined si no existe. Lanza un Error sin el contenido del archivo. */
export async function leerDecision(monitor) {
  const bytes = await leerSiExiste(join(monitor, 'config.json'));
  if (bytes === null) throw new Error('no encuentro config.json en el monitor');
  let datos;
  try {
    datos = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('config.json no es un JSON válido');   // sin e.message: Node cita un trozo del archivo
  }
  if (typeof datos !== 'object' || datos === null || Array.isArray(datos)) {
    throw new Error('config.json no es un objeto JSON');
  }
  if (!Object.prototype.hasOwnProperty.call(datos, 'decision')) return undefined;
  const decision = datos.decision;
  datos = null;                                                // el resto de bloques no se usa
  if (typeof decision !== 'object' || decision === null || Array.isArray(decision)) {
    throw new Error('el bloque «decision» de config.json no es un objeto');
  }
  return decision;
}

const textoDecision = (decision) => JSON.stringify(decision, null, 2) + '\n';

export async function escribirDecision(raiz, monitor, salida = console) {
  let decision;
  try {
    decision = await leerDecision(monitor);
  } catch (e) {
    salida.error(`sincronizar --decision: ${e.message}`);
    return 1;
  }
  if (decision === undefined) {
    salida.log('sincronizar --decision: config.json no tiene bloque «decision»; no escribo nada.');
    return 0;
  }
  const destino = join(raiz, 'lib', 'decision.json');
  const texto = textoDecision(decision);
  const actual = await leerSiExiste(destino);
  if (actual !== null && actual.toString('utf8') === texto) {
    salida.log('sincronizar --decision: lib/decision.json ya estaba al día.');
    return 0;
  }
  await mkdir(dirname(destino), { recursive: true });
  await writeFile(destino, texto, 'utf8');
  salida.log(`sincronizar --decision: escribí lib/decision.json (${Object.keys(decision).length} claves).`);
  return 0;
}

export async function verificar(raiz, monitor, salida = console) {
  const { pares, faltan } = await planDeCopias(raiz, monitor);
  const distintos = [];
  let bien = 0;
  for (const [origen, destino] of pares) {
    const a = await leerSiExiste(origen), b = await leerSiExiste(destino);
    if (a === null) faltan.push(origen);
    else if (b === null) distintos.push(`${destino} (no existe)`);
    else if (hash(a) !== hash(b)) distintos.push(destino);
    else bien++;
  }
  for (const f of faltan) salida.error(`sincronizar --verificar: falta en el monitor: ${f}`);
  for (const d of distintos) salida.error(`sincronizar --verificar: difiere del original: ${d}`);
  // lib/decision.json (opcional): solo un aviso, porque la nube puede quedarse a propósito con otra decisión.
  const copia = await leerSiExiste(join(raiz, 'lib', 'decision.json'));
  if (copia !== null) {
    try {
      const decision = await leerDecision(monitor);
      if (decision === undefined || textoDecision(decision) !== copia.toString('utf8')) {
        salida.log('sincronizar --verificar: aviso: lib/decision.json no coincide con config.json (usa --decision).');
      }
    } catch (e) {
      salida.log(`sincronizar --verificar: aviso: no pude comparar lib/decision.json (${e.message}).`);
    }
  }
  const ok = faltan.length === 0 && distintos.length === 0;
  salida.log(`sincronizar --verificar: ${bien} iguales${ok ? '; todo coincide.' : `, ${distintos.length} distintos.`}`);
  return ok ? 0 : 1;
}

export async function principal(argv = process.argv.slice(2), salida = console) {
  let o;
  try {
    o = opciones(argv);
  } catch (e) {
    salida.error(`sincronizar: ${e.message}`);
    return 2;
  }
  if (o.verificar) return verificar(o.raiz, o.monitor, salida);
  if (o.decision) return escribirDecision(o.raiz, o.monitor, salida);
  return copiar(o.raiz, o.monitor, salida);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exitCode = await principal();
}
