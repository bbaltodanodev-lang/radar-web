// scripts/grandes.mjs y lib/grandes.json (§3.7 y §4.7 de spec-radar-pro.md): la X que lista CoinGecko normalizada y
// sin revisar (x_verificado: false), BTC siempre sin X, web solo https, una llamada cada 3 s, nada de reintentos y
// parar ante un 429; lo que el dueño ya revisó se conserva. Sin red: CoinGecko falso.
// Uso: node --test pruebas/api/grandes.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { armarGrande, GRANDES, principal, urlCoingecko } from '../../scripts/grandes.mjs';

const BITCOIN = JSON.parse(readFileSync(new URL('../datos/fixtures-pro/cg_bitcoin.json', import.meta.url), 'utf8'));
const cg = (twitter, homepage = [], imagen = 'https://coin-images.coingecko.com/x/small/a.png') => ({
  links: { twitter_screen_name: twitter, homepage }, image: { small: imagen },
});

function falso(respuestas) {
  const llamadas = [], esperas = [];
  let escrito = null;
  return {
    llamadas, esperas, get escrito() { return escrito; },
    opciones: {
      pedir: async (url) => {
        llamadas.push(url);
        const id = decodeURIComponent(new URL(url).pathname.split('/').pop());
        const r = respuestas(id);
        return r instanceof Error ? Promise.reject(r) : r;
      },
      dormir: async (ms) => { esperas.push(ms); },
      escribir: async (_archivo, texto) => { escrito = JSON.parse(texto); },
      leer: async () => { throw new Error('sin archivo'); },
      ahora: () => new Date('2026-11-05T12:00:00Z'),
      salida: () => {},
    },
  };
}

describe('armarGrande', () => {
  test('BTC: sin X aunque CoinGecko liste «bitcoin», web http descartada, icono https', () => {
    const btc = armarGrande(GRANDES[0], BITCOIN);
    assert.equal(btc.x, null);
    assert.equal(btc.x_verificado, false);
    assert.match(btc.x_nota, /Bitcoin no tiene cuenta oficial; CoinGecko lista «bitcoin»/);
    assert.equal(btc.web, null, 'http://www.bitcoin.org no es https');
    assert.ok(btc.icono.startsWith('https://coin-images.coingecko.com/'));
    assert.deepEqual(Object.keys(btc), ['id', 'nombre', 'binance', 'coingecko', 'icono', 'x', 'x_verificado', 'x_nota', 'web']);
  });

  test('la X de CoinGecko normalizada a https://x.com/<usuario>, sin descartar cuentas «genéricas» (@solana)', () => {
    const sol = armarGrande(GRANDES[2], cg('solana', ['https://solana.com/']));
    assert.equal(sol.x, 'https://x.com/solana');
    assert.equal(sol.x_verificado, false);
    assert.equal(sol.web, 'https://solana.com/');
    const raro = armarGrande(GRANDES[1], cg('no válido!', ['javascript:alert(1)']));
    assert.equal(raro.x, null);
    assert.match(raro.x_nota, /no es una cuenta de X válida/);
    assert.equal(raro.web, null);
    const sinIcono = armarGrande(GRANDES[1], cg('ethereum', [], 'http://inseguro/a.png'));
    assert.equal(sinIcono.icono, null);
  });

  test('las 14 de §3.7, con su par de Binance y su id de CoinGecko', () => {
    assert.deepEqual(GRANDES.map((g) => g[0]), ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'TRX', 'LINK', 'AVAX', 'SHIB', 'PEPE', 'BONK', 'WIF']);
    for (const [id, , par] of GRANDES) assert.equal(par, `${id}USDT`);
    assert.equal(GRANDES.find((g) => g[0] === 'AVAX')[3], 'avalanche-2');
    assert.equal(urlCoingecko('bitcoin'), 'https://api.coingecko.com/api/v3/coins/bitcoin?localization=false&tickers=false'
      + '&market_data=false&community_data=false&developer_data=false&sparkline=false');
  });
});

describe('principal', () => {
  test('14 llamadas separadas 3 s, sin reintentos, y el archivo con todas en x_verificado: false', async () => {
    const f = falso((id) => ({ status: 200, json: id === 'bitcoin' ? BITCOIN : cg(id.replace(/-/g, '_')) }));
    const r = await principal([], f.opciones);
    assert.equal(f.llamadas.length, 14);
    assert.deepEqual(f.esperas, Array(13).fill(3000));
    assert.equal(r.parado, null);
    assert.equal(f.escrito.monedas.length, 14);
    assert.equal(f.escrito.actualizado, '2026-11-05');
    for (const m of f.escrito.monedas) assert.equal(m.x_verificado, false);
    assert.equal(f.escrito.monedas[0].x, null);
    assert.equal(f.escrito.monedas[1].x, 'https://x.com/ethereum');
  });

  test('ante un 429 para: no pide más y marca las que faltan «sin datos de CoinGecko»', async () => {
    const f = falso((id) => (id === 'binancecoin' ? { status: 429, json: {} } : { status: 200, json: cg('cuenta') }));
    const r = await principal([], f.opciones);
    assert.equal(f.llamadas.length, 4);
    assert.match(r.parado, /429/);
    const bnb = f.escrito.monedas.find((m) => m.id === 'BNB');
    assert.match(bnb.x_nota, /^sin datos de CoinGecko/);
    assert.equal(f.escrito.monedas.length, 14);
  });

  test('--faltan: solo pide las que no tienen datos y conserva el resto; lo revisado por el dueño se conserva', async () => {
    const previo = { monedas: [
      { id: 'BTC', nombre: 'Bitcoin', binance: 'BTCUSDT', coingecko: 'bitcoin', icono: null, x: null, x_verificado: false, x_nota: 'nota', web: null },
      { id: 'ETH', nombre: 'Ethereum', binance: 'ETHUSDT', coingecko: 'ethereum', icono: null, x: 'https://x.com/ethereum', x_verificado: true,
        x_nota: null, web: null },
      ...GRANDES.slice(2).map(([id, nombre, binance, coingecko]) => ({ id, nombre, binance, coingecko, icono: null, x: null,
        x_verificado: false, x_nota: 'sin datos de CoinGecko (CoinGecko respondió 429; no se pidió más)', web: null })),
    ] };
    const f = falso(() => ({ status: 200, json: cg('nueva') }));
    f.opciones.leer = async () => JSON.stringify(previo);
    await principal(['--faltan'], f.opciones);
    assert.equal(f.llamadas.length, 12);
    assert.ok(!f.llamadas.some((u) => u.includes('/bitcoin?') || u.includes('/ethereum?')));
    assert.equal(f.escrito.monedas[1].x_verificado, true);
    assert.equal(f.escrito.monedas[2].x, 'https://x.com/nueva');

    const g = falso((id) => ({ status: 200, json: id === 'ethereum' ? cg('ethereum') : cg('otra') }));
    g.opciones.leer = async () => JSON.stringify(previo);
    await principal([], g.opciones);
    assert.equal(g.escrito.monedas.find((m) => m.id === 'ETH').x_verificado, true, 'misma cuenta: sigue revisada');
  });

  test('lib/grandes.json: las 14, BTC sin X y ninguna marcada como revisada sin el dueño', () => {
    const datos = JSON.parse(readFileSync(new URL('../../lib/grandes.json', import.meta.url), 'utf8'));
    assert.deepEqual(datos.monedas.map((m) => m.id), GRANDES.map((g) => g[0]));
    assert.equal(datos.monedas[0].x, null);
    for (const m of datos.monedas) {
      assert.equal(m.x_verificado, false);
      if (m.x) assert.match(m.x, /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}$/);
      if (m.web) assert.ok(m.web.startsWith('https://'));
      if (m.icono) assert.ok(m.icono.startsWith('https://'));
    }
  });
});
