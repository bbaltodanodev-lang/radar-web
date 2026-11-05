// P1 · Redes (spec-radar-pro.md, §4 y casos de §4.8): normalización de X, Telegram y web, cashtag, el objeto
// `redes` con la prioridad DexScreener → Jupiter → GeckoTerminal y los avisos.
//
//   node --test pruebas/nucleo/redes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buscarCashtag, buscarX, cashtag, construirRedes, esGenerica, marcarRepetidos, normalizarTelegram, normalizarWeb,
  normalizarX,
} from '../../web/nucleo/redes.js';

const leer = (r) => JSON.parse(readFileSync(new URL(`../datos/${r}`, import.meta.url), 'utf8'));
const GTA6 = 'EaxAUcXxNnVwcqm2BBocbows7D1XVY2Q63V38NEypump';
const perfil = (u) => ({ url: `https://x.com/${u}`, tipo: 'perfil', usuario: u });

test('§4.8: X (perfiles, tuits, comunidad y lo que no vale)', () => {
  assert.deepEqual(normalizarX('https://x.com/GTA_6_Sol'), perfil('GTA_6_Sol'));
  assert.deepEqual(normalizarX('https://twitter.com/GTA_6_Sol/'), perfil('GTA_6_Sol'));
  assert.deepEqual(normalizarX('GTA_6_COIN'), perfil('GTA_6_COIN'));
  assert.deepEqual(normalizarX('@GTA_6_COIN'), perfil('GTA_6_COIN'));
  const tuit = { url: 'https://x.com/DaliGambol/status/2099222909688434881', tipo: 'tuit', usuario: 'DaliGambol' };
  assert.deepEqual(normalizarX('https://x.com/DaliGambol/status/2099222909688434881'), tuit);
  assert.deepEqual(normalizarX('DaliGambol/status/2099222909688434881'), tuit);
  assert.deepEqual(normalizarX('https://x.com/i/communities/1234567890'),
    { url: 'https://x.com/i/communities/1234567890', tipo: 'comunidad', usuario: null });
  assert.deepEqual(normalizarX('https://x.com/SKupeal1973/status/2117728954882678804?s=20'),
    { url: 'https://x.com/SKupeal1973/status/2117728954882678804', tipo: 'tuit', usuario: 'SKupeal1973' });
  assert.equal(normalizarX('https://x.com/search?q=abc'), null);
  assert.equal(normalizarX('https://x.com.evil.example/abc'), null);
  assert.equal(normalizarX('javascript:alert(1)'), null);
});

test('X: más casos (hosts, esquemas, rutas, reservados y límites)', () => {
  for (const host of ['www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'X.COM']) {
    assert.deepEqual(normalizarX(`https://${host}/gatocoin`), perfil('gatocoin'), host);
  }
  assert.deepEqual(normalizarX('http://x.com/gatocoin'), perfil('gatocoin'));          // se reconstruye en https
  assert.deepEqual(normalizarX('  https://x.com/gatocoin#arriba '), perfil('gatocoin'));
  assert.deepEqual(normalizarX('x.com/gatocoin'), perfil('gatocoin'));                 // sin esquema
  assert.deepEqual(normalizarX('https://usuario:clave@x.com/gatocoin'), perfil('gatocoin'));
  assert.deepEqual(normalizarX('https://x.com/gato\x00coin'), perfil('gatocoin'));      // controles fuera
  assert.deepEqual(normalizarX('https://x.com/abc/status/123/photo/1'),
    { url: 'https://x.com/abc/status/123', tipo: 'tuit', usuario: 'abc' });
  assert.deepEqual(normalizarX('https://x.com/i/status/123'), { url: 'https://x.com/i/status/123', tipo: 'tuit', usuario: null });
  for (const r of ['home', 'Search', 'explore', 'i', 'intent', 'share', 'hashtag', 'settings', 'messages', 'notifications',
    'login', 'signup', 'tos', 'privacy', 'compose']) {
    assert.equal(normalizarX(`https://x.com/${r}`), null, r);
  }
  assert.equal(normalizarX('https://x.com/abcdefghijklmnop'), null);                    // 16 caracteres
  assert.equal(normalizarX('https://x.com/con-guion'), null);
  assert.equal(normalizarX('https://x.com/abc/status/12345678901234567890123456'), null);   // id de 26 cifras
  assert.equal(normalizarX('https://x.com/abc/likes'), null);
  assert.equal(normalizarX('https://x.com/'), null);
  assert.equal(normalizarX('ftp://x.com/abc'), null);
  assert.equal(normalizarX('https://evil.example/x.com/abc'), null);
  assert.equal(normalizarX('https://x.com:abc/abc'), null);
  for (const raro of [null, undefined, 5, {}, [], '', '   ', '@', 'a b', 'ünïcode']) assert.equal(normalizarX(raro), null);
});

test('Telegram y web', () => {
  assert.equal(normalizarTelegram('https://t.me/gta6coinsolanaCTO'), 'https://t.me/gta6coinsolanaCTO');
  assert.equal(normalizarTelegram('https://telegram.me/gta6coinsolana'), 'https://t.me/gta6coinsolana');
  assert.equal(normalizarTelegram('gta6coinsolana'), 'https://t.me/gta6coinsolana');   // telegram_handle de GT
  assert.equal(normalizarTelegram('@gta6coinsolana'), 'https://t.me/gta6coinsolana');
  assert.equal(normalizarTelegram('t.me/gta6coinsolana'), 'https://t.me/gta6coinsolana');
  assert.equal(normalizarTelegram('https://t.me/+AbC_d-1'), 'https://t.me/+AbC_d-1');
  assert.equal(normalizarTelegram('https://t.me/joinchat/AbC_d-1'), 'https://t.me/joinchat/AbC_d-1');
  assert.equal(normalizarTelegram('https://t.me/abc'), null);                          // < 4 caracteres
  assert.equal(normalizarTelegram('https://t.me.evil.example/abcdef'), null);
  assert.equal(normalizarTelegram('https://t.me/a/b'), null);
  assert.equal(normalizarTelegram(null), null);

  assert.deepEqual(normalizarWeb('https://gta6coin.net/'), { url: 'https://gta6coin.net/', dominio: 'gta6coin.net' });
  assert.deepEqual(normalizarWeb('https://www.gta6sol.com'), { url: 'https://www.gta6sol.com/', dominio: 'www.gta6sol.com' });
  assert.equal(normalizarWeb('http://gta6coin.net'), null);                            // §4.8: solo https
  for (const mala of ['https://127.0.0.1/', 'https://0x7f.1/', 'https://[::1]/', 'https://localhost/', 'https://a.localhost/',
    'https://pump.fun/coin/x', 'https://www.pump.fun/', 'https://fomo.family/', 'https://dexscreener.com/solana/x',
    'https://www.geckoterminal.com/', 'https://jup.ag/', 'https://x.com/abc', 'https://twitter.com/abc', 'https://t.me/abcdef',
    'https://usuario:clave@ejemplo.com/', 'https://sinpunto/', `https://ejemplo.com/${'a'.repeat(200)}`, 'javascript:alert(1)',
    'nada', 5, null]) {
    assert.equal(normalizarWeb(mala), null, String(mala));
  }
  assert.equal(normalizarWeb('https://xn--80ak6aa92e.com/').dominio, 'xn--80ak6aa92e.com');  // el dominio real, visible
});

test('§4.8: cashtag y búsquedas', () => {
  assert.equal(cashtag('GTA 6 Coin'), 'GTA6Coin');
  assert.equal(cashtag('$WIF'), 'WIF');
  assert.equal(cashtag('9GAG'), null);
  assert.equal(cashtag('ABCDEFGHIJKLMNOPQRST'), 'ABCDEFGHIJKLMNO');
  assert.equal(cashtag('🙂'), null);
  assert.equal(cashtag(null), null);
  assert.equal(buscarX(GTA6), `https://x.com/search?q=${GTA6}&f=live`);
  assert.equal(buscarCashtag('GTA 6 Coin'), 'https://x.com/search?q=%24GTA6Coin&f=live');
  assert.equal(buscarCashtag('9GAG'), null);
  assert.ok(esGenerica('PumpFun') && esGenerica('jupiterexchange') && !esGenerica('gatocoin'));
});

test('§4.1: las redes de GTA6 con los fixtures reales (DexScreener, Jupiter y GeckoTerminal)', () => {
  const [jup] = leer('fixtures-pro/jup_search_redes.json');
  const [dex] = leer('fixtures-pro/dex_tokens_redes.json');
  const gt = leer('fixtures-pro/gt_info_gta6.json');
  assert.deepEqual(construirRedes({ mint: GTA6, simbolo: jup.symbol, dex, jup, gt }), {
    x: { url: 'https://x.com/GTA_6_Sol', tipo: 'perfil', usuario: 'GTA_6_Sol', fuente: 'dex' },
    x_otras: [{ url: 'https://x.com/GTA_6_COIN', tipo: 'perfil', usuario: 'GTA_6_COIN', fuente: 'gt' }],
    web: [{ url: 'https://gta6coin.net/', dominio: 'gta6coin.net', fuente: 'dex' },
      { url: 'https://www.gta6sol.com/', dominio: 'www.gta6sol.com', fuente: 'jup' }],
    telegram: [{ url: 'https://t.me/gta6coinsolanaCTO', fuente: 'dex' }, { url: 'https://t.me/gta6coinsolana', fuente: 'jup' }],
    buscar_x: `https://x.com/search?q=${GTA6}&f=live`,
    buscar_cashtag: 'https://x.com/search?q=%24GTA6Coin&f=live',
    avisos: ['distintas'],
  });
  // En la lista (sin GeckoTerminal) no hay x_otras, y las dos webs y los dos Telegram siguen sin coincidir.
  const lista = construirRedes({ mint: GTA6, simbolo: jup.symbol, dex, jup });
  assert.deepEqual(lista.x_otras, []);
  assert.deepEqual(lista.avisos, ['distintas']);
});

test('§4.4: tuit, la misma cuenta en dos fuentes, genéricas, sin X y repetido', () => {
  const [, jup] = leer('fixtures-pro/jup_search_redes.json');          // twitter = un tuit de DaliGambol
  const gt = leer('fixtures-pro/gt_info_trend.json');                    // twitter_handle = el mismo tuit
  const [, dex] = leer('fixtures-pro/dex_tokens_redes.json');           // sin socials
  const r = construirRedes({ mint: jup.id, simbolo: jup.symbol, dex, jup, gt });
  assert.deepEqual(r.x, { url: 'https://x.com/DaliGambol/status/2099222909688434881', tipo: 'tuit', usuario: 'DaliGambol', fuente: 'jup' });
  assert.deepEqual(r.x_otras, []);                                       // la de GT es la misma URL
  assert.deepEqual(r.avisos, ['tuit']);
  assert.equal(r.buscar_cashtag, 'https://x.com/search?q=%24BTC&f=live');

  const generica = construirRedes({ mint: 'm', simbolo: 'GATO', dex: { info: { socials: [{ type: 'twitter', url: 'https://x.com/pumpfun' }] } },
    jup: { twitter: 'https://x.com/gatocoin' } });
  assert.equal(generica.x.usuario, 'gatocoin');                          // la genérica no es la principal
  assert.deepEqual(generica.avisos, ['generica']);
  const soloGenerica = construirRedes({ mint: 'm', simbolo: 'GATO', jup: { twitter: 'https://x.com/pumpfun' } });
  assert.equal(soloGenerica.x, null);
  assert.deepEqual(soloGenerica.avisos, ['generica', 'sin_x']);
  // Las grandes no descartan genéricas: @solana es la cuenta de SOL (§4.7).
  assert.equal(construirRedes({ mint: 'm', simbolo: 'SOL', jup: { twitter: 'solana' } }, { genericas: false }).x.usuario, 'solana');
  const dexPlataforma = construirRedes({ mint: 'm', simbolo: 'GATO', dex: { info: { socials: [{ platform: 'twitter', handle: 'gatocoin' }, { platform: 'telegram', handle: 'gatogrupo' }] } } });
  assert.deepEqual(dexPlataforma.x, { ...perfil('gatocoin'), fuente: 'dex' });
  assert.deepEqual(dexPlataforma.telegram, [{ url: 'https://t.me/gatogrupo', fuente: 'dex' }]);

  const vacia = construirRedes({ mint: 'm', simbolo: '9GAG' });
  assert.deepEqual(vacia, { x: null, x_otras: [], web: [], telegram: [], buscar_x: 'https://x.com/search?q=m&f=live', buscar_cashtag: null, avisos: ['sin_x'] });

  const u = [construirRedes({ mint: 'a', jup: { twitter: '@Gato' } }), construirRedes({ mint: 'b', jup: { twitter: 'https://x.com/gato' } }),
    construirRedes({ mint: 'c', jup: { twitter: 'otro' } })];
  assert.equal(marcarRepetidos(u), 2);
  assert.deepEqual(u.map((r) => r.avisos), [['repetido'], ['repetido'], []]);
  assert.equal(marcarRepetidos(u), 0);                                   // no se repite el aviso
  assert.equal(marcarRepetidos(null), 0);
});

test('límites: x_otras ≤ 3, web ≤ 2, Telegram ≤ 2, sin duplicados (sin distinguir mayúsculas)', () => {
  const socials = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'UNO'].map((u) => ({ type: 'x', url: `https://x.com/${u}` }));
  const r = construirRedes({ mint: 'm', dex: { info: { socials, websites: [{ url: 'https://a.com' }, { url: 'https://A.com/' }, { url: 'https://b.com' }, { url: 'https://c.com' }] } },
    jup: { telegram: 'https://t.me/grupo1', website: 'https://d.com' }, gt: { attributes: { telegram_handle: 'grupo2', websites: ['https://e.com'] } } });
  assert.equal(r.x.usuario, 'uno');
  assert.deepEqual(r.x_otras.map((x) => x.usuario), ['dos', 'tres', 'cuatro']);
  assert.deepEqual(r.web.map((w) => w.dominio), ['a.com', 'b.com']);
  assert.deepEqual(r.telegram.map((t) => t.url), ['https://t.me/grupo1', 'https://t.me/grupo2']);
  assert.deepEqual(r.avisos, ['distintas']);
});

test('ninguna función lanza con entradas raras', () => {
  const raros = [null, undefined, 0, NaN, true, '', 'x', [], {}, [null], { info: 5 }, { info: { socials: 'x', websites: {} } },
    { data: { attributes: { websites: [5, null], twitter_handle: {} } } }, Object.create(null)];
  for (const a of raros) {
    for (const f of [normalizarX, normalizarTelegram, normalizarWeb, cashtag, buscarX, buscarCashtag, esGenerica, marcarRepetidos]) {
      assert.doesNotThrow(() => f(a));
    }
    for (const b of raros) {
      assert.doesNotThrow(() => construirRedes({ mint: a, simbolo: b, dex: a, jup: b, gt: a }));
      assert.doesNotThrow(() => construirRedes(a, b));
    }
  }
});
