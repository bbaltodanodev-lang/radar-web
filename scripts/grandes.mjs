// Metadatos de las grandes (§3.7 y §4.7 de spec-radar-pro.md) → lib/grandes.json.
//
// Pide a CoinGecko coins/<id> (sin mercado, tickers, comunidad ni desarrollo) de las 14 monedas, una cada 3 s (desde
// que termina una hasta que empieza la siguiente), sin reintentos; ante un 429 para y no pide más. De cada una toma:
// - links.twitter_screen_name, normalizado con normalizarX de web/nucleo/redes.js (sin el descarte de cuentas
//   genéricas: @solana es la cuenta de SOL), con x_verificado: false. La revisa el dueño (F0-7) y pone true a mano;
// - links.homepage[0], solo si es https (normalizarWeb);
// - image.small, solo si es https (el icono va por /api/logo, D17).
// BTC va siempre sin X (Bitcoin no tiene cuenta oficial; la interfaz usa la búsqueda $BTC), con la nota de lo que
// lista CoinGecko.
//
// Se ejecuta a mano, una vez (no en CI ni en el build): node scripts/grandes.mjs
// Opciones: --salida <archivo> (por defecto lib/grandes.json), --espera-ms <ms> (3000), --fixtures (sin red: solo
// responde bitcoin, de pruebas/datos/fixtures-pro/cg_bitcoin.json) y --faltan (solo pide las que en el archivo
// actual dicen «sin datos de CoinGecko»; las demás no se tocan).
// Lo que el dueño ya revisó (x_verificado: true con la misma cuenta) se conserva.
// Imprime la lista {id, x, web} para que el dueño la revise.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizarWeb, normalizarX } from '../web/nucleo/redes.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RadarWeb/1.0';

// [id, nombre, par de Binance, id de CoinGecko] (§3.7).
export const GRANDES = Object.freeze([
  ['BTC', 'Bitcoin', 'BTCUSDT', 'bitcoin'],
  ['ETH', 'Ethereum', 'ETHUSDT', 'ethereum'],
  ['SOL', 'Solana', 'SOLUSDT', 'solana'],
  ['BNB', 'BNB', 'BNBUSDT', 'binancecoin'],
  ['XRP', 'XRP', 'XRPUSDT', 'ripple'],
  ['DOGE', 'Dogecoin', 'DOGEUSDT', 'dogecoin'],
  ['ADA', 'Cardano', 'ADAUSDT', 'cardano'],
  ['TRX', 'TRON', 'TRXUSDT', 'tron'],
  ['LINK', 'Chainlink', 'LINKUSDT', 'chainlink'],
  ['AVAX', 'Avalanche', 'AVAXUSDT', 'avalanche-2'],
  ['SHIB', 'Shiba Inu', 'SHIBUSDT', 'shiba-inu'],
  ['PEPE', 'Pepe', 'PEPEUSDT', 'pepe'],
  ['BONK', 'Bonk', 'BONKUSDT', 'bonk'],
  ['WIF', 'dogwifhat', 'WIFUSDT', 'dogwifcoin'],
]);

export const urlCoingecko = (id) => `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}?localization=false`
  + '&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false';

/** Una grande para lib/grandes.json a partir de la respuesta de CoinGecko (null si no la hubo). */
export function armarGrande([id, nombre, binance, coingecko], datos, motivo = null) {
  const links = datos && typeof datos.links === 'object' && datos.links ? datos.links : {};
  const usuario = typeof links.twitter_screen_name === 'string' ? links.twitter_screen_name.trim() : '';
  const x = usuario ? normalizarX(usuario) : null;
  const inicio = Array.isArray(links.homepage) ? links.homepage.find((h) => typeof h === 'string' && h.trim() !== '') : null;
  const web = inicio ? normalizarWeb(inicio.trim()) : null;
  const imagen = typeof datos?.image?.small === 'string' && datos.image.small.startsWith('https://') ? datos.image.small : null;
  const base = { id, nombre, binance, coingecko, icono: imagen };
  if (id === 'BTC') {
    return { ...base, x: null, x_verificado: false,
      x_nota: `Bitcoin no tiene cuenta oficial; CoinGecko lista «${usuario || 'ninguna'}». Se usa la búsqueda $BTC.`,
      web: web ? web.url : null };
  }
  let nota = null;
  if (!datos) nota = `sin datos de CoinGecko${motivo ? ` (${motivo})` : ''}`;
  else if (!x) nota = usuario ? `CoinGecko lista «${usuario}», que no es una cuenta de X válida` : 'CoinGecko no lista ninguna cuenta de X';
  return { ...base, x: x ? x.url : null, x_verificado: false, x_nota: nota, web: web ? web.url : null };
}

/** GET a CoinGecko con fetch, sin reintentos → {status, json}. */
async function pedirReal(url) {
  const r = await fetch(url, { headers: { 'User-Agent': AGENTE, Accept: 'application/json' }, signal: AbortSignal.timeout(10000),
    redirect: 'error' });
  let json = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status, json };
}

function opciones(argv) {
  const o = { salida: path.join(RAIZ, 'lib', 'grandes.json'), espera_ms: 3000, fixtures: false, faltan: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--salida') o.salida = path.resolve(argv[++i]);
    else if (argv[i] === '--espera-ms') o.espera_ms = Number(argv[++i]);
    else if (argv[i] === '--fixtures') o.fixtures = true;
    else if (argv[i] === '--faltan') o.faltan = true;
    else throw new Error(`opción desconocida: ${argv[i]}`);
  }
  if (!Number.isFinite(o.espera_ms) || o.espera_ms < 0) throw new Error('--espera-ms no válido');
  return o;
}

const sinDatos = (m) => !m || (typeof m.x_nota === 'string' && m.x_nota.startsWith('sin datos de CoinGecko'));

/** Pide las 14 (o hasta el primer 429), escribe el archivo y devuelve {monedas, peticiones, parado}. */
export async function principal(argv = [], { pedir = null, dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
  escribir = (archivo, texto) => writeFile(archivo, texto), leer = (archivo) => readFile(archivo, 'utf8'),
  ahora = () => new Date(), salida = console.log } = {}) {
  const o = opciones(argv);
  let pedirFn = pedir || pedirReal;
  if (!pedir && o.fixtures) {
    const { responderFixture } = await import('../lib/fixtures.js');
    pedirFn = async (url) => responderFixture(url);
  }
  let previas = new Map();
  try {
    const actual = JSON.parse(await leer(o.salida));
    previas = new Map((Array.isArray(actual?.monedas) ? actual.monedas : []).map((m) => [m.id, m]));
  } catch {
    // sin archivo previo
  }
  const monedas = [];
  let peticiones = 0, parado = null;
  for (const g of GRANDES) {
    const previa = previas.get(g[0]);
    if (o.faltan && previa && !sinDatos(previa)) {
      monedas.push(previa);
      continue;
    }
    if (parado) {
      monedas.push(o.faltan && previa ? previa : armarGrande(g, null, parado));
      continue;
    }
    if (peticiones > 0) await dormir(o.espera_ms);
    let r;
    try {
      peticiones++;
      r = await pedirFn(urlCoingecko(g[3]));
    } catch (e) {
      monedas.push(armarGrande(g, null, e && e.name === 'TimeoutError' ? 'no respondió a tiempo' : 'sin conexión'));
      continue;
    }
    if (r.status === 429) {
      parado = 'CoinGecko respondió 429; no se pidió más';
      monedas.push(armarGrande(g, null, parado));
      continue;
    }
    const nueva = r.status === 200 && r.json && typeof r.json === 'object' ? armarGrande(g, r.json) : armarGrande(g, null, `respondió ${r.status}`);
    // Lo revisado por el dueño se conserva si la cuenta no cambió.
    if (previa && previa.x_verificado === true && previa.x && previa.x === nueva.x) nueva.x_verificado = true;
    monedas.push(nueva);
  }
  const datos = {
    v: 1,
    actualizado: ahora().toISOString().slice(0, 10),
    fuente: 'CoinGecko coins/<id> (scripts/grandes.mjs). x_verificado lo pone a mano el dueño tras revisar cada cuenta (F0-7).',
    monedas,
  };
  await escribir(o.salida, `${JSON.stringify(datos, null, 2)}\n`);
  salida(`grandes: ${peticiones} peticiones a CoinGecko${parado ? ` (${parado})` : ''}; escrito ${path.relative(RAIZ, o.salida) || o.salida}`);
  for (const m of monedas) salida(`  ${m.id.padEnd(5)} x: ${m.x || '—'}  web: ${m.web || '—'}${m.x_nota ? `  (${m.x_nota})` : ''}`);
  return { monedas, peticiones, parado };
}

function esPrincipal() {
  if (!process.argv[1]) return false;
  const yo = fileURLToPath(import.meta.url);
  const llamado = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? yo.toLowerCase() === llamado.toLowerCase() : yo === llamado;
}

if (esPrincipal()) {
  principal(process.argv.slice(2)).catch((e) => {
    console.error(`grandes: ${e.message}`);
    process.exit(1);
  });
}
