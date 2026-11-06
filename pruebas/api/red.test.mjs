// Pruebas de la base de la API (§5.5, §8.4 y §2.2 de spec-radar-pro.md): pedir() (lista blanca, 429, reintento,
// cabeceras, clave de Jupiter), los limitadores (ventana, reserva por prioridad, cola, separación), el memo (promesa
// compartida, vida, copia ante un error y espera) y las respuestas (gzip, ETag, errores y caché corta).
// Todo con un fetch falso y un reloj simulado: no sale nada a la red.
// Uso: node --test pruebas/api/red.test.mjs
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'red';
delete process.env.JUP_API_KEY;

const { pedir, configurarRed, ErrorFuente, baseJupiter, fuenteDe, bloqueError } = await import('../../lib/red.js');
const { ErrorLimite, Limitador, limitador, reiniciarLimites } = await import('../../lib/limites.js');
const { memo, leerMemo, ponerMemo, reiniciarMemo, clavesMemo, MAXIMO_CLAVES } = await import('../../lib/memo.js');
const { json, error, cdnCorto, metodo, CDN } = await import('../../lib/respuesta.js');
const { fijarReloj } = await import('../../lib/reloj.js');
const { reiniciarRegistro, resumenFuente } = await import('../../lib/registro.js');

let T = 1793750000;
let temporizadores = [];
let pedidas = [];
let respuesta = () => new Response('{}', { status: 200 });

function relojSimulado() {
  T = 1793750000;
  temporizadores = [];
  fijarReloj({ ahora: () => T, dormir: (ms) => new Promise((r) => temporizadores.push({ t: T + ms / 1000, r })) });
}
async function avanzar(segundos) {
  const fin = T + segundos;
  for (;;) {
    await new Promise((r) => setImmediate(r));
    temporizadores.sort((a, b) => a.t - b.t);
    if (!temporizadores.length || temporizadores[0].t > fin) break;
    const x = temporizadores.shift();
    T = x.t;
    x.r();
  }
  T = fin;
  await new Promise((r) => setImmediate(r));
}

beforeEach(() => {
  relojSimulado();
  reiniciarLimites();
  reiniciarMemo();
  reiniciarRegistro();
  pedidas = [];
  respuesta = () => new Response('{}', { status: 200 });
  configurarRed({ fetch: async (url, opciones) => {
    pedidas.push({ url, opciones });
    return respuesta(url, opciones);
  } });
});
afterEach(() => {
  configurarRed();
  fijarReloj();
  delete process.env.JUP_API_KEY;
  process.env.RADAR_FUENTE = 'red';
});

describe('pedir()', () => {
  test('lista blanca: solo https a los hosts de §8.4; lo demás es un error de programación y no sale', async () => {
    for (const u of ['https://ejemplo.com/x', 'http://lite-api.jup.ag/price/v3', 'https://pump.fun/x', 'https://x.com/a', 'nada']) {
      await assert.rejects(pedir(u), /host no permitido/, u);
    }
    assert.equal(pedidas.length, 0);
    assert.equal(fuenteDe('https://api.geckoterminal.com/api/v2'), 'gt');
    assert.equal(fuenteDe('https://data-api.binance.vision/api/v3/x'), 'bin');
    assert.equal(fuenteDe('https://fapi.binance.com/fapi/v1/x'), 'binf');
  });

  test('respuesta buena: {status, json, headers, t1, age} con User-Agent y Accept, y Age de la cabecera', async () => {
    respuesta = () => new Response('{"a":1}', { status: 200, headers: { Age: '4' } });
    const r = await pedir('https://lite-api.jup.ag/price/v3?ids=a');
    assert.deepEqual(r.json, { a: 1 });
    assert.equal(r.age, 4);
    assert.equal(r.t1, T);
    const h = pedidas[0].opciones.headers;
    assert.match(h['User-Agent'], /RadarWeb/);
    assert.equal(h.Accept, 'application/json');
    assert.equal(h['x-api-key'], undefined);
    assert.equal(pedidas[0].opciones.redirect, 'error');
  });

  test('429 de Jupiter: ErrorLimite con la pausa de x-ratelimit-reset (1–15 s) y nadie más llama durante la pausa', async () => {
    respuesta = () => new Response('{}', { status: 429, headers: { 'x-ratelimit-reset': String(T + 6), 'x-ratelimit-remaining': '0' } });
    await assert.rejects(pedir('https://lite-api.jup.ag/price/v3?ids=a'), (e) => e instanceof ErrorLimite && e.reintento_s === 7);
    assert.equal(pedidas.length, 1, 'nunca se reintenta un 429');
    respuesta = () => new Response('{}', { status: 200 });
    await assert.rejects(pedir('https://lite-api.jup.ag/price/v3?ids=b'), ErrorLimite);
    assert.equal(pedidas.length, 1, 'en pausa no sale nada');
    await avanzar(7);
    await pedir('https://lite-api.jup.ag/price/v3?ids=b');
    assert.equal(pedidas.length, 2);
    assert.equal(resumenFuente('jup').r429_10min, 1);
  });

  test('429 sin cabeceras: Jupiter 10 s, GeckoTerminal y DexScreener 60 s; 418 de Binance: Retry-After', async () => {
    respuesta = () => new Response('{}', { status: 429 });
    await assert.rejects(pedir('https://lite-api.jup.ag/x'), (e) => e.reintento_s === 10);
    await assert.rejects(pedir('https://api.geckoterminal.com/api/v2/x'), (e) => e.reintento_s === 60 && e.fuente === 'gt');
    await assert.rejects(pedir('https://api.dexscreener.com/x'), (e) => e.reintento_s === 60);
    respuesta = () => new Response('{}', { status: 418, headers: { 'Retry-After': '300' } });
    await assert.rejects(pedir('https://api.binance.com/api/v3/x'), (e) => e.reintento_s === 300);
    assert.equal(limitador('bin').resumen(T).pausa_s, 300);
    assert.equal(limitador('binf').resumen(T).pausa_s, 300, 'futuros comparte el limitador de Binance');
  });

  test('5xx: un reintento si queda presupuesto; luego ErrorFuente. 4xx: sin reintento', async () => {
    respuesta = () => new Response('{}', { status: 502 });
    const p = assert.rejects(pedir('https://api.dexscreener.com/a', { prioridad: 0 }), (e) => e instanceof ErrorFuente && e.status === 502);
    await avanzar(1);
    await p;
    assert.equal(pedidas.length, 2);
    pedidas = [];
    respuesta = () => new Response('{}', { status: 404 });
    await assert.rejects(pedir('https://api.dexscreener.com/b', { prioridad: 0 }), (e) => e instanceof ErrorFuente && e.status === 404);
    assert.equal(pedidas.length, 1);
    pedidas = [];
    respuesta = () => new Response('{}', { status: 500 });
    await assert.rejects(pedir('https://api.dexscreener.com/c', { prioridad: 0, presupuesto: { hasta: T + 0.5 } }), ErrorFuente);
    assert.equal(pedidas.length, 1, 'sin presupuesto no hay reintento');
  });

  test('un presupuesto a medio gastar (resto con decimales) llama una vez, con un tiempo límite entero (N1)', async () => {
    // AbortSignal.timeout(3356.7) lanza RangeError en Node 24: la llamada no salía y se anotaba «sin conexión».
    const pedido = [];
    const timeoutReal = AbortSignal.timeout;
    AbortSignal.timeout = (ms) => {
      pedido.push(ms);
      return timeoutReal.call(AbortSignal, ms);
    };
    try {
      respuesta = () => new Response('{"a":1}', { status: 200 });
      const r = await pedir('https://lite-api.jup.ag/price/v3?ids=a', { presupuesto: { hasta: T + 3.4567 } });
      assert.deepEqual(r.json, { a: 1 });
      assert.equal(pedidas.length, 1);
      assert.deepEqual(pedido, [3356]);
      const gt = await pedir('https://api.geckoterminal.com/api/v2/x', { presupuesto: { hasta: T + 0.71234 } });
      assert.equal(gt.status, 200);
      assert.equal(pedidas.length, 2);
      assert.ok(pedido.every(Number.isInteger), pedido.join(', '));
      assert.equal(resumenFuente('jup').fallos, 0);
    } finally {
      AbortSignal.timeout = timeoutReal;
    }
  });

  test('sin presupuesto no se llama (ErrorPresupuesto); JSON roto → ErrorFuente', async () => {
    await assert.rejects(pedir('https://api.dexscreener.com/a', { presupuesto: { hasta: T + 0.1 } }), (e) => e.pendiente === true);
    assert.equal(pedidas.length, 0);
    respuesta = () => new Response('<html>', { status: 200 });
    await assert.rejects(pedir('https://api.dexscreener.com/b'), /no es JSON/);
  });

  test('JUP_API_KEY: base api.jup.ag, x-api-key solo ahí y limitador de 9 cada 10 s', async () => {
    assert.equal(baseJupiter(), 'https://lite-api.jup.ag');
    process.env.JUP_API_KEY = 'clave-de-prueba';
    reiniciarLimites();
    assert.equal(baseJupiter(), 'https://api.jup.ag');
    await pedir('https://api.jup.ag/price/v3?ids=a');
    assert.equal(pedidas[0].opciones.headers['x-api-key'], 'clave-de-prueba');
    await pedir('https://lite-api.jup.ag/price/v3?ids=a');
    assert.equal(pedidas[1].opciones.headers['x-api-key'], undefined);
    assert.equal(limitador('jup').maximo, 9);
  });

  test('RADAR_FUENTE=fixtures: responde de los fixtures y no llama a fetch', async () => {
    process.env.RADAR_FUENTE = 'fixtures';
    const r = await pedir('https://lite-api.jup.ag/tokens/v2/toptrending/1h?limit=5');
    assert.equal(r.json.length, 5);
    assert.equal(pedidas.length, 0);
  });

  test('bloqueError: textos de §2.6 de la v2', () => {
    assert.deepEqual(bloqueError(new ErrorLimite('gt', 40)), { causa: 'límite de GeckoTerminal', reintento_s: 40 });
    assert.deepEqual(bloqueError(new Error('x')), { causa: 'sin datos', reintento_s: 30 });
  });
});

describe('limitadores', () => {
  test('Jupiter sin clave: 4 cada 10 s; la 5.ª sale con ErrorLimite y el tiempo que falta', async () => {
    const lim = limitador('jup');
    for (let i = 0; i < 4; i++) await lim.pedir(0, 0);
    await assert.rejects(lim.pedir(0, 0), (e) => e instanceof ErrorLimite && e.reintento_s === 10);
    T += 10;
    await lim.pedir(0, 0);
  });

  test('reserva por prioridad: P5 deja 2 huecos y P3 deja 1 (el precio y search del universo no se quedan sin hueco)', async () => {
    const lim = limitador('jup');
    await lim.pedir(5, 0);
    await lim.pedir(5, 0);
    await assert.rejects(lim.pedir(5, 0), ErrorLimite);
    await lim.pedir(3, 0);
    await assert.rejects(lim.pedir(3, 0), ErrorLimite);
    await lim.pedir(0, 0);
    await assert.rejects(lim.pedir(0, 0), ErrorLimite);
  });

  test('cola: al liberarse un hueco pasa primero la de más prioridad; quien no llega a tiempo sale ya', async () => {
    const lim = new Limitador({ fuente: 'x', maximo: 1, ventana_s: 10 });
    await lim.pedir(0, 0);
    const orden = [];
    const baja = lim.pedir(4, 20000).then(() => orden.push('baja'));
    const alta = lim.pedir(0, 20000).then(() => orden.push('alta'));
    const corta = lim.pedir(2, 500);
    await assert.rejects(corta, ErrorLimite);
    await avanzar(10);
    await alta;
    assert.deepEqual(orden, ['alta']);
    await avanzar(10);
    await baja;
    assert.deepEqual(orden, ['alta', 'baja']);
  });

  test('GeckoTerminal: 4 s entre llamadas y 6 por minuto', async () => {
    const lim = limitador('gt');
    await lim.pedir(0, 0);
    await assert.rejects(lim.pedir(0, 1000), (e) => e.reintento_s === 4);
    const p = lim.pedir(0, 5000);
    await avanzar(4);
    await p;
    for (let i = 0; i < 4; i++) {
      T += 4;
      await lim.pedir(0, 0);
    }
    T += 4;
    await assert.rejects(lim.pedir(0, 0), ErrorLimite, '6 en el último minuto');
  });

  test('cupo agotado según la fuente (x-ratelimit-remaining = 0): espera al reset', async () => {
    const lim = limitador('jup');
    lim.observar(0, T + 3);
    await assert.rejects(lim.pedir(0, 1000), (e) => e.reintento_s === 4);
  });
});

describe('memo', () => {
  test('promesa compartida, vida y aciertos', async () => {
    let n = 0;
    const pedirUno = async () => {
      n++;
      return n;
    };
    const [a, b] = await Promise.all([memo('k', 10, pedirUno), memo('k', 10, pedirUno)]);
    assert.deepEqual([a, b, n], [1, 1, 1]);
    T += 9;
    assert.equal(await memo('k', 10, pedirUno), 1);
    T += 2;
    assert.equal(await memo('k', 10, pedirUno), 2);
  });

  test('ante un error: la copia buena (≤ viejo_s) y espera antes de volver a pedir (la del error o 60 s)', async () => {
    let n = 0;
    await memo('k', 5, async () => 'bueno');
    T += 6;
    const falla = async () => {
      n++;
      throw new ErrorLimite('jup', 7);
    };
    assert.equal(await memo('k', 5, falla), 'bueno');
    assert.equal(await memo('k', 5, falla), 'bueno');
    assert.equal(n, 1, 'espera 7 s antes de volver a pedir');
    T += 8;
    await memo('k', 5, falla);
    assert.equal(n, 2);
    T += 200;
    await assert.rejects(memo('k', 5, falla, { viejo_s: 120 }), ErrorLimite, 'la copia es demasiado vieja');
    let m = 0;
    await assert.rejects(memo('j', 5, async () => {
      m++;
      throw new Error('red');
    }));
    T += 30;
    await assert.rejects(memo('j', 5, async () => { m++; }));
    assert.equal(m, 1, 'sin copia: espera 60 s');
  });

  test('leerMemo, ponerMemo y el tope de 500 claves', () => {
    ponerMemo('s', { t: 1 }, 1800, T - 100);
    assert.deepEqual(leerMemo('s', 1800).valor, { t: 1 });
    assert.equal(leerMemo('s', 50), null);
    for (let i = 0; i < MAXIMO_CLAVES + 50; i++) ponerMemo(`x${i}`, i, 60);
    assert.ok(clavesMemo() <= MAXIMO_CLAVES);
    assert.equal(leerMemo(`x${MAXIMO_CLAVES + 49}`).valor, MAXIMO_CLAVES + 49);
  });

  test('lleno: se van primero las caducadas; una ráfaga de claves de 5 s no echa el Shield (N5)', async () => {
    for (let i = 0; i < 80; i++) ponerMemo(`shield:m${i}`, { t: T, graves: [], info: [] }, 1800);
    // 10 claves nuevas por segundo durante 2 min, cada una de 5 s (como listas de /api/precios distintas).
    for (let s = 0; s < 120; s++) {
      for (let i = 0; i < 10; i++) await memo(`jup:precios:${s}-${i}`, 5, async () => ({ datos: {} }));
      T += 1;
    }
    assert.ok(clavesMemo() <= MAXIMO_CLAVES);
    for (let i = 0; i < 80; i++) assert.ok(leerMemo(`shield:m${i}`, 1800), `shield:m${i}`);
    assert.ok(leerMemo('jup:precios:119-9'), 'la última clave sigue');
  });
});

describe('respuestas', () => {
  test('cdnCorto: max-age = min(reintento_s, 10), al menos 1', () => {
    assert.equal(cdnCorto(40), 'max-age=10');
    assert.equal(cdnCorto(3), 'max-age=3');
    assert.equal(cdnCorto(0), 'max-age=10');
    assert.equal(cdnCorto(0.2), 'max-age=1');
  });

  test('json: saneado (NaN e Infinity → null), gzip y 304 también con W/ y listas', async () => {
    const pet = new Request('http://x/', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': 'W/"a", "r-1"' } });
    const r304 = json({ a: NaN }, { request: pet, etag: '"r-1"', cdn: CDN.estado });
    assert.equal(r304.status, 304);
    assert.equal(r304.headers.get('vercel-cdn-cache-control'), CDN.estado);
    const r = json({ a: NaN, b: [Infinity, 1] }, { request: new Request('http://x/', { headers: { 'Accept-Encoding': 'gzip' } }) });
    assert.equal(r.headers.get('content-encoding'), 'gzip');
    assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString()), { a: null, b: [null, 1] });
  });

  test('error: 404 cacheado 60 s; 503 con Retry-After y no-store; 405 con Allow', async () => {
    const r404 = error(404, 'no encontrada');
    assert.equal(r404.headers.get('vercel-cdn-cache-control'), 'max-age=60');
    assert.deepEqual(await r404.json(), { error: 'no encontrada' });
    const r503 = error(503, 'sin datos, reintenta en 20 s', { retry: 20 });
    assert.equal(r503.headers.get('retry-after'), '20');
    assert.equal(r503.headers.get('cache-control'), 'no-store');
    assert.equal(r503.headers.get('vercel-cdn-cache-control'), null);
    const r405 = metodo(new Request('http://x/', { method: 'DELETE' }));
    assert.equal(r405.status, 405);
    assert.equal(r405.headers.get('allow'), 'GET, HEAD');
    assert.equal(metodo(new Request('http://x/')), null);
  });
});
