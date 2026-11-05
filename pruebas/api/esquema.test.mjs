// P4 (§11.5 de spec-radar-pro.md): /api/estado en modo fixtures cumple el esquema de la v2
// (pruebas/datos/ejemplos/esquema.json, las reglas E1–E8 que aplican en la nube) y pruebas/api/esquema-pro.json
// (R1–R8); el ent no lleva campos de más. Además, una moneda que falla no tumba a las demás (aislamiento, B3/M1).
// Uso: node --test pruebas/api/esquema.test.mjs (sin red: RADAR_FUENTE=fixtures).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';

process.env.RADAR_FUENTE = 'fixtures';
delete process.env.JUP_API_KEY;

const leerJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const V2 = leerJson('../datos/ejemplos/esquema.json');
const PRO = leerJson('./esquema-pro.json');

const { default: radar } = await import('../../api/radar.js');
const { fijarSalida } = await import('../../lib/registro.js');
const { fijarFixture, limpiarFixtures, tokensFixture } = await import('../../lib/fixtures.js');
const { reiniciarMemo } = await import('../../lib/memo.js');
const { reiniciarEstado } = await import('../../lib/estado.js');
const { armarCandidato } = await import('../../lib/universo.js');
const { CLAVES_ENT } = await import('../../web/nucleo/ent.js');
const { crearVivo } = await import('../../web/nucleo/precio.js');

// ------------------------------------------------------------------ comprobación de tipos
function tipoOk(v, tipo) {
  const nulo = tipo.endsWith('?');
  const t = nulo ? tipo.slice(0, -1) : tipo;
  if (v === null) return nulo;
  switch (t) {
    case 'num': return typeof v === 'number' && Number.isFinite(v);
    case 'int': return Number.isInteger(v);
    case 'str': return typeof v === 'string';
    case 'bool': return typeof v === 'boolean';
    case 'obj': return typeof v === 'object' && !Array.isArray(v);
    case 'lista': return Array.isArray(v);
    case 'lista_str': return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'lista_num': return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));
    default: throw new Error(`tipo desconocido ${tipo}`);
  }
}

/** Errores de `obj` contra un mapa campo → tipo (con «estricto» no admite campos de más; con «orden», en ese orden). */
export function errores(obj, mapa, ruta, { estricto = false, orden = false } = {}) {
  const e = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [`${ruta}: no es un objeto`];
  for (const [k, tipo] of Object.entries(mapa)) {
    if (!(k in obj)) e.push(`${ruta}.${k}: falta`);
    else if (!tipoOk(obj[k], tipo)) e.push(`${ruta}.${k}: ${JSON.stringify(obj[k])?.slice(0, 60)} no es ${tipo}`);
  }
  if (estricto) for (const k of Object.keys(obj)) if (!(k in mapa)) e.push(`${ruta}.${k}: campo de más`);
  if (orden && Object.keys(obj).join(',') !== Object.keys(mapa).join(',')) e.push(`${ruta}: campos fuera de orden`);
  return e;
}

const enumera = (lista, v) => lista.includes(v);

async function pedirEstado() {
  const r = await radar.fetch(new Request('http://localhost/api/radar?ruta=estado'));
  assert.equal(r.status, 200);
  return r.json();
}

describe('P4 · /api/estado en fixtures', () => {
  let estado;
  before(async () => {
    fijarSalida(() => {});
    estado = await pedirEstado();
  });

  test('E1: la raíz, sol_usd, fuentes_vivo, fuentes y radar_gta cumplen su mapa', () => {
    const e = [...errores(estado, V2.estado, 'estado'), ...errores(estado.sol_usd, V2.sol_usd, 'sol_usd'),
      ...errores(estado.fuentes_vivo, V2.fuentes_vivo, 'fuentes_vivo')];
    for (const [i, f] of estado.fuentes.entries()) e.push(...errores(f, V2.fuente, `fuentes[${i}]`));
    for (const [i, r] of estado.radar_gta.entries()) e.push(...errores(r, V2.radar_gta, `radar_gta[${i}]`));
    assert.deepEqual(e, []);
  });

  test('E1: cada candidato, su ent (estricto, con hist y venta) y sus enumeraciones', () => {
    const e = [];
    const en = V2.enumeraciones;
    for (const [i, c] of estado.candidatos.entries()) {
      const r = `candidatos[${i}]`;
      e.push(...errores(c, V2.candidato, r));
      e.push(...errores(c.ent, V2.ent, `${r}.ent`, { estricto: true }));
      e.push(...errores(c.ent?.hist, V2.hist, `${r}.ent.hist`, { estricto: true }));
      e.push(...errores(c.ent?.venta, V2.venta, `${r}.ent.venta`, { estricto: true }));
      if (c.spark !== null) e.push(...errores(c.spark, V2.spark, `${r}.spark`, { estricto: true }));
      if (!enumera(en['candidato.nivel'], c.nivel)) e.push(`${r}.nivel ${c.nivel}`);
      if (!enumera(en['candidato.senal'], c.senal)) e.push(`${r}.senal ${c.senal}`);
      if (!enumera(en['ent.fase'], c.ent.fase)) e.push(`${r}.ent.fase ${c.ent.fase}`);
      if (!enumera(en['ent.organico'], c.ent.organico)) e.push(`${r}.ent.organico ${c.ent.organico}`);
      if (!enumera(en['ent.sigma_fuente'], c.ent.sigma_fuente)) e.push(`${r}.ent.sigma_fuente`);
      if (!enumera(en['ent.honeypot'], c.ent.honeypot)) e.push(`${r}.ent.honeypot`);
      if (!enumera(en['venta.app'], c.ent.venta.app)) e.push(`${r}.ent.venta.app`);
    }
    assert.deepEqual(e, []);
  });

  test('el ent lleva exactamente las 44 claves de CLAVES_ENT, en orden (sin campos extra: redes y w van fuera)', () => {
    for (const c of estado.candidatos) assert.deepEqual(Object.keys(c.ent), [...CLAVES_ENT]);
  });

  test('E2: toda hora es ≤ publicado y generado ≤ publicado', () => {
    const p = estado.publicado;
    assert.ok(estado.generado <= p);
    const horas = [estado.sol_usd.t, estado.fuentes_vivo.ahora, ...estado.fuentes.map((f) => f.ultimo)];
    for (const c of estado.candidatos) horas.push(c.ent.t_precio, c.ent.t_act, c.ent.t_shield, c.ent.venta.t);
    for (const h of horas) if (h !== null) assert.ok(h <= p, `${h} > publicado ${p}`);
  });

  test('E3 (spark null en la nube) y E4: ent.contrato es el del candidato y cot es null', () => {
    for (const c of estado.candidatos) {
      assert.equal(c.spark, null);
      assert.equal(c.ent.contrato, c.contrato);
      assert.equal(c.ent.cot, null);
    }
  });

  test('E6: radar_gta trae al menos una moneda; E7 y E8: seguidas vacía y contratos sin repetir', () => {
    assert.ok(estado.radar_gta.length >= 1);
    assert.deepEqual(estado.seguidas, []);
    const contratos = estado.candidatos.map((c) => c.contrato);
    assert.equal(new Set(contratos).size, contratos.length);
  });

  test('R1: campos nuevos de la raíz y valores fijos de la nube', () => {
    assert.deepEqual(errores(estado, PRO.estado_pro, 'estado'), []);
    assert.deepEqual(errores(estado.pc, PRO.pc, 'pc', { estricto: true }), []);
    assert.deepEqual(errores(estado.x, PRO.x_nube, 'x', { estricto: true }), []);
    assert.equal(estado.v, 2);
    assert.equal(estado.pro, 1);
    assert.equal(estado.publico, true);
    assert.equal(estado.origen, 'nube');
    assert.deepEqual(estado.pc, { en_linea: false });
    for (const k of ['seguidas', 'seguidas_meta', 'posiciones', 'alertas']) assert.deepEqual(estado[k], [], k);
    assert.deepEqual(estado.x.monedas, []);
    assert.equal(estado.sse_activas, 0);
    assert.ok(estado.candidatos.length > 0 && estado.candidatos.length <= 80);
  });

  test('R2–R4: redes y w de cada candidato (lapsos de la nube, bloques estrictos y en orden, motivo si falta p)', () => {
    const e = [];
    const en = PRO.enumeraciones;
    for (const [i, c] of estado.candidatos.entries()) {
      const r = `candidatos[${i}]`;
      e.push(...errores(c, PRO.candidato_pro, r));
      for (const [l, b] of Object.entries(c.w)) {
        if (!en['lapso.clave_nube'].includes(l)) e.push(`${r}.w.${l}: lapso que la nube no conoce`);
        e.push(...errores(b, PRO.lapso, `${r}.w.${l}`, { estricto: true, orden: true }));
        for (const [campo, lista] of [['f', 'lapso.f'], ['a', 'lapso.a'], ['pc_base', 'lapso.pc_base'], ['motivo', 'lapso.motivo']]) {
          if (!en[lista].includes(b[campo])) e.push(`${r}.w.${l}.${campo} = ${b[campo]}`);
        }
        for (const x of b.aprox) if (!en['lapso.aprox[]'].includes(x)) e.push(`${r}.w.${l}.aprox ${x}`);
        if (b.p === null && b.motivo === null) e.push(`${r}.w.${l}: sin p ni motivo`);
        if (b.faltan !== null && b.motivo !== 'calentando') e.push(`${r}.w.${l}: faltan sin «calentando»`);
      }
    }
    assert.deepEqual(e, []);
    // Jupiter da m5, h1, h6 y h24 en casi todas; GT da m15 y m30 a las monedas de sus listas.
    const conM5 = estado.candidatos.filter((c) => c.w.m5).length;
    assert.ok(conM5 >= estado.candidatos.length * 0.9, `m5 en ${conM5}`);
    assert.ok(estado.candidatos.some((c) => c.w.m15 && c.w.m15.f === 'gt'), 'm15 de GT en alguna');
  });

  test('R5 y R6: redes normalizadas, con sus límites y avisos coherentes', () => {
    const e = [];
    const en = PRO.enumeraciones;
    for (const c of estado.candidatos) {
      const r = c.redes;
      const n = c.simbolo;
      e.push(...errores(r, PRO.redes, `${n}.redes`, { estricto: true }));
      if (r.x) {
        e.push(...errores(r.x, PRO.redes_x, `${n}.redes.x`, { estricto: true }));
        if (!r.x.url.startsWith('https://x.com/')) e.push(`${n}: x.url ${r.x.url}`);
        if (!en['redes_x.tipo'].includes(r.x.tipo) || !en['redes_x.fuente'].includes(r.x.fuente)) e.push(`${n}: x.tipo/fuente`);
      }
      if (r.x_otras.length > 3 || r.web.length > 2 || r.telegram.length > 2) e.push(`${n}: demasiados enlaces`);
      for (const o of r.x_otras) {
        e.push(...errores(o, PRO.redes_x, `${n}.x_otras`, { estricto: true }));
        if (!o.url.startsWith('https://x.com/')) e.push(`${n}: x_otras ${o.url}`);
      }
      for (const w of r.web) {
        e.push(...errores(w, PRO.redes_web, `${n}.web`, { estricto: true }));
        if (!w.url.startsWith('https://') || new URL(w.url).hostname !== w.dominio) e.push(`${n}: web ${w.url}`);
      }
      for (const t of r.telegram) {
        e.push(...errores(t, PRO.redes_telegram, `${n}.telegram`, { estricto: true }));
        if (!t.url.startsWith('https://t.me/')) e.push(`${n}: telegram ${t.url}`);
      }
      if (r.buscar_x !== `https://x.com/search?q=${c.contrato}&f=live`) e.push(`${n}: buscar_x`);
      if (r.buscar_cashtag !== null && !r.buscar_cashtag.startsWith('https://x.com/search?q=%24')) e.push(`${n}: buscar_cashtag`);
      for (const a of r.avisos) if (!en['redes.avisos[]'].includes(a)) e.push(`${n}: aviso ${a}`);
      if (r.avisos.includes('sin_x') !== (r.x === null)) e.push(`${n}: sin_x no cuadra`);
      if (r.avisos.includes('tuit') !== (r.x !== null && r.x.tipo === 'tuit')) e.push(`${n}: tuit no cuadra`);
    }
    assert.deepEqual(e, []);
    const gta6 = estado.candidatos.find((c) => c.contrato === 'EaxAUcXxNnVwcqm2BBocbows7D1XVY2Q63V38NEypump');
    assert.ok(gta6, 'GTA6 está en el universo de los fixtures');
    assert.equal(gta6.redes.x.url, 'https://x.com/GTA_6_Sol');
    assert.equal(gta6.redes.x.fuente, 'dex');
    assert.ok(gta6.redes.avisos.includes('distintas'));
  });

  test('R7 y R8: horas de los lapsos ≤ publicado e iconos solo de /api/logo', () => {
    for (const c of estado.candidatos) {
      for (const b of Object.values(c.w)) {
        if (b.t !== null) assert.ok(b.t <= estado.publicado);
        if (b.desde !== null) assert.ok(b.desde <= estado.publicado);
      }
      assert.ok(c.icono === '' || c.icono.startsWith('/api/logo?'), c.icono);
    }
  });

  test('sin xStocks: ninguna moneda con «stock» en los tags de Jupiter entra en el universo', () => {
    const tokens = tokensFixture();
    for (const c of estado.candidatos) {
      const tags = tokens.get(c.contrato)?.tags || [];
      assert.ok(!tags.some((x) => /stock/i.test(x)), `${c.simbolo} es un xStock`);
    }
  });

  test('decision: la de lib/decision.json (sin el bloque de avisos del PC)', () => {
    const decision = leerJson('../../lib/decision.json');
    assert.deepEqual(estado.decision, decision);
  });
});

describe('aislamiento por moneda (B3/M1)', () => {
  after(() => {
    limpiarFixtures();
    reiniciarMemo();
    reiniciarEstado();
  });

  test('armarCandidato: si la base, el token o el par lanzan, esa moneda sale con lo que se pudo y no lanza', () => {
    const lanza = new Proxy({}, { get() { throw new Error('dato envenenado'); }, has() { throw new Error('dato envenenado'); } });
    const mint = 'EaxAUcXxNnVwcqm2BBocbows7D1XVY2Q63V38NEypump';
    const c = armarCandidato({ contrato: mint, simbolo: 'X', precio: 1 }, { vivo: crearVivo(), ahoraEnt: 1e9, token: lanza, par: lanza,
      gtPool: { atributos: lanza, t: 1 } });
    assert.equal(c.contrato, mint);
    assert.equal(c.ent.contrato, mint);
    assert.equal(c.ent.precio, null);
    assert.equal(typeof c.w, 'object');
    const raro = armarCandidato(lanza, { vivo: crearVivo(), ahoraEnt: 1e9 });
    assert.equal(typeof raro, 'object');
    assert.equal(raro.puntuacion, 0);
  });

  test('/api/estado: un token de search con datos rotos no tumba a las demás monedas', async () => {
    reiniciarMemo();
    reiniciarEstado();
    const sano = await pedirEstado();
    reiniciarMemo();
    reiniciarEstado();
    const victima = sano.candidatos[3].contrato;
    fijarFixture((url) => url.includes('/tokens/v2/search?query='), (url) => {
      const ids = new URL(url).searchParams.get('query').split(',');
      const tokens = [...tokensFixture().values()].filter((t) => ids.includes(t.id)).map((t) => structuredClone(t));
      const i = tokens.findIndex((t) => t.id === victima);
      if (i >= 0) tokens[i] = { id: victima, symbol: { raro: true }, usdPrice: 'nada', stats5m: 7, stats1h: [1, 2], audit: 'x', createdAt: {},
        priceBlockId: 'b', twitter: 12345, firstPool: 5 };
      return { status: 200, json: tokens, headers: {} };
    });
    const roto = await pedirEstado();
    assert.equal(roto.candidatos.length, sano.candidatos.length);
    const v = roto.candidatos.find((c) => c.contrato === victima);
    assert.ok(v && v.ent && typeof v.w === 'object');
    for (const c of roto.candidatos.filter((x) => x.contrato !== victima)) {
      assert.deepEqual(errores(c.ent, V2.ent, c.simbolo, { estricto: true }), []);
      assert.notEqual(c.ent.precio, null);
    }
  });
});
