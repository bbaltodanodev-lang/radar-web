// P3 · Paridad del ent (spec-radar-pro.md, §11.3 T1 paso 10 y §11.5).
//
// Ejecuta los casos de casos_ent.json con web/nucleo/*.js y compara el resultado, campo a campo (números con
// tolerancia relativa de 1e-9; textos, booleanos y null exactos; mismas claves en el mismo orden), con la referencia
// de Python (ent_ref.py, que usa el código real de monitor/monitor_v2.py y monitor/diseno/generar_ejemplos.py).
//
//   node --test pruebas/paridad/ent.test.mjs
//
// Referencias con las que compara (todas las que haya):
// - ENT_REF=<archivo>: la salida guardada de `python -X utf8 -I -B pruebas/paridad/ent_ref.py > %TEMP%\ent_ref.json`;
// - Python ahora mismo (si hay `python` y monitor/ junto a radar-web): además comprueba que la foto del repo está al
//   día;
// - la foto del repo, pruebas/datos/paridad/ent_ref.json (sirve donde no hay monitor/, como en CI). Para rehacerla:
//   python -X utf8 -I -B pruebas/paridad/ent_ref.py --salida pruebas/datos/paridad/ent_ref.json
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as E from '../../web/nucleo/ent.js';
import { Historial, sigmaDeVelas } from '../../web/nucleo/historial.js';
import { crearVivo, observarSlot, slotAhora } from '../../web/nucleo/precio.js';
import { cifras, numero, poner, redondeo } from '../../web/nucleo/validar.js';

const ruta = (r) => fileURLToPath(new URL(r, import.meta.url));
const RAIZ = ruta('../../');
const leerJson = (r) => JSON.parse(readFileSync(r, 'utf8'));
const CASOS = leerJson(ruta('./casos_ent.json'));
const FOTO = ruta('../datos/paridad/ent_ref.json');
const leer = (nombre) => leerJson(ruta(`../datos/${nombre}`));
const SOL = 'So11111111111111111111111111111111111111112';
const PRECIO_SI_VIVO = 30;      // precio_si() de Vivo en monitor_v2.py sin config: el de los ent intermedios

// ------------------------------------------------------------------ lo mismo que ent_ref.py, en JS
function revivir(v) {
  if (typeof v === 'string' && (v === 'NaN' || v === 'Infinity' || v === '-Infinity')) return Number(v);
  if (Array.isArray(v)) return v.map(revivir);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revivir(x)]));
  return v;
}

function listaVelas(fuente, corrimiento) {
  const lista = leer(fuente)?.data?.attributes?.ohlcv_list || [];
  return lista.map((v) => (Array.isArray(v) && v.length ? [v[0] + corrimiento, ...v.slice(1)] : v));
}

/** Las respuestas de price v3 sintéticas (igual que pasadas() de ent_ref.py). */
function* pasadas(paso) {
  const fx = leer(paso.fuente);
  let estado = paso.semilla;
  const siguiente = () => (estado = (48271 * estado) % 2147483647);
  const quietas = new Set(paso.quietas);
  const precios = Object.fromEntries(paso.mints.map((m) => [m, fx[m].usdPrice]));
  let [solP, solC24] = paso.sol;
  for (let k = 0; k < paso.n; k++) {
    const t1 = paso.t0 + k * paso.cada;
    const slot = paso.slot_ref + Math.floor((t1 - paso.t_ref) / 0.4);
    const datos = {};
    solP = solP * (1 + ((siguiente() % 201) - 100) / 10000);
    datos[SOL] = { usdPrice: solP, blockId: slot - 20, priceChange24h: solC24 };
    paso.mints.forEach((m, i) => {
      if ((k + i) % 11 === 0) return;
      if (quietas.has(m)) {
        datos[m] = { usdPrice: fx[m].usdPrice, blockId: fx[m].blockId, priceChange24h: fx[m].priceChange24h ?? null };
        return;
      }
      precios[m] = precios[m] * (1 + ((siguiente() % 201) - 100) / 10000);
      datos[m] = { usdPrice: precios[m], blockId: slot - (3 + 5 * (i % 7)), priceChange24h: fx[m].priceChange24h ?? null };
    });
    yield [t1, datos];
  }
}

const tiene = (mapa, k) => Object.prototype.hasOwnProperty.call(mapa, k);

function correr(caso) {
  const vivo = crearVivo();
  const hist = new Historial();
  const op = (t) => ({ ahora: t, precioSi: PRECIO_SI_VIVO });
  for (const paso of caso.pasos) {
    switch (paso.tipo) {
      case 'slot':
        observarSlot(vivo, paso.slot, paso.t);
        break;
      case 'search': {
        const tokens = structuredClone(leer(paso.fuente));
        for (const tok of tokens) if (tok && paso.ajustes && tiene(paso.ajustes, tok.id)) Object.assign(tok, paso.ajustes[tok.id]);
        E.aplicarSearch(vivo, hist, tokens, paso.t1, { mints: paso.mints.slice(0, 100), ...op(paso.t1) });
        break;
      }
      case 'dex':
        E.aplicarDex(vivo, hist, leer(paso.fuente), paso.mints, paso.t1, { age: paso.age, ...op(paso.t1) });
        break;
      case 'precios':
        E.aplicarPrecios(vivo, hist, leer(paso.fuente), paso.t1, op(paso.t1));
        break;
      case 'pasadas':
        for (const [t1, datos] of pasadas(paso)) E.aplicarPrecios(vivo, hist, datos, t1, op(t1));
        break;
      case 'shield':
      case 'shield_avisos': {
        const avisos = paso.tipo === 'shield' ? leer(paso.fuente).warnings : revivir(paso.avisos);
        E.aplicarShield(vivo, hist, avisos, paso.mints, paso.t, op(paso.t));
        break;
      }
      case 'gt_info':
        E.aplicarGtInfo(vivo, hist, paso.mint, leer(paso.fuente), paso.t, op(paso.t));
        break;
      case 'velas':
        E.aplicarVelas(vivo, hist, paso.mint, listaVelas(paso.fuente, paso.corrimiento), paso.t, op(paso.t));
        break;
      case 'inyectar':
        poner(vivo[paso.mapa], paso.mint, revivir(structuredClone(paso.valor)));
        break;
      case 'sol':
        vivo.sol = revivir(structuredClone(paso.valor));
        break;
      default:
        throw new Error(`paso desconocido: ${paso.tipo}`);
    }
  }
  const { ahora, precio_si: precioSi } = caso;
  const final = caso.historial_final === 'vivo' ? hist : null;
  const s = { ents: {}, publicables: {}, jup: {}, dex: {}, precios: {}, shield: {}, gt_info: {}, velas: {}, historial: {} };
  for (const m of caso.mints) {
    const ent = E.construirEnt(vivo, final, m, ahora, precioSi);
    s.ents[m] = ent;
    s.publicables[m] = E.redondearEnt(ent);
    for (const clave of ['jup', 'dex', 'shield', 'gt_info']) if (tiene(vivo[clave], m)) s[clave][m] = vivo[clave][m];
    if (tiene(vivo.precios, m)) s.precios[m] = vivo.precios[m];
    if (tiene(vivo.velas, m)) {
      const v = vivo.velas[m];
      s.velas[m] = v && typeof v === 'object' && !Array.isArray(v) ? { t: v.t ?? null, n: (v.puntos || []).length, sigma_h: v.sigma_h ?? null } : v;
    }
    const serie = hist.series.get(m);
    if (serie && serie.length) {
      s.historial[m] = { n: serie.length, primero: serie[0], ultimo: serie[serie.length - 1],
        p60: hist.precioHace(m, 60, ahora), p300: hist.precioHace(m, 300, ahora), p3600: hist.precioHace(m, 3600, ahora),
        sigma: hist.sigmaH(m, ahora), spark: hist.spark(m, ahora) };
    }
  }
  s.sol = vivo.sol;
  s.slots = vivo.slots;
  s.slot_ahora = slotAhora(vivo, ahora);
  return s;
}

function funciones(f) {
  const intentar = (fn) => {
    try {
      return fn();
    } catch (e) {
      return { error: e?.name || 'Error' };
    }
  };
  const s = {
    num: f.num.map(numero),
    epoca: f.epoca.map((x) => intentar(() => E.epocaIso(x))),
    limpiar: f.limpiar.map(([t, n]) => E.limpiar(t, n)),
    fase: f.fase.map(([d, j]) => intentar(() => E.faseDe(d, j))),
    shield: f.shield.map((x) => intentar(() => E.mapearShield(x))),
  };
  const rj = f.resumir_jupiter;
  s.resumir_jupiter = rj.fuentes.flatMap((fu) => leer(fu).filter((t) => t && typeof t === 'object' && !Array.isArray(t)))
    .map((tok) => intentar(() => E.resumirJupiter(tok, rj.t)));
  const rp = f.resumir_par;
  s.resumir_par = rp.fuentes.flatMap((fu) => leer(fu)).map((par) => intentar(() => E.resumirPar(par, rp.ahora)));
  s.gt_info = f.gt_info.fuentes.map((fu) => E.resumirGtInfo(leer(fu), f.gt_info.t));
  s.velas = f.velas.map(([fuente, t]) => {
    const lista = listaVelas(fuente, 0);
    const puntos = E.puntosVelas(lista, 60);
    return { n: puntos.length, primero: puntos[0] ?? null, ultimo: puntos[puntos.length - 1] ?? null,
      sigma: sigmaDeVelas(puntos, t), sigma_todas: sigmaDeVelas(lista, t) };
  });
  s.redondeo = { cifras: f.redondeo.map((v) => cifras(v)) };
  for (const n of [1, 2, 4, 6]) s.redondeo[`r${n}`] = f.redondeo.map((v) => redondeo(v, n));
  return s;
}

/** El resultado JS pasado por JSON, como sale el de Python (sanear_json + json.dumps). */
function calcular() {
  const salida = { v: 1, casos: {}, funciones: funciones(CASOS.funciones) };
  for (const c of CASOS.casos) salida.casos[c.id] = correr(c);
  return JSON.parse(JSON.stringify(E.sanearJson(salida)));
}

// ------------------------------------------------------------------ comparación
const esObjeto = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const esError = (v) => esObjeto(v) && Object.keys(v).length === 1 && typeof v.error === 'string';

function comparar(js, py, donde, errores) {
  if (errores.length >= 40) return;
  if (esError(py) || esError(js)) {
    if (!(esError(py) && esError(js))) errores.push(`${donde}: JS ${JSON.stringify(js)} · Python ${JSON.stringify(py)}`);
    return;
  }
  if (typeof py === 'number' && typeof js === 'number') {
    const tol = 1e-9 * Math.max(Math.abs(py), Math.abs(js));
    if (!(js === py || Math.abs(js - py) <= tol)) errores.push(`${donde}: JS ${js} · Python ${py}`);
    return;
  }
  if (Array.isArray(py) && Array.isArray(js)) {
    if (js.length !== py.length) {
      errores.push(`${donde}: largo JS ${js.length} · Python ${py.length}`);
      return;
    }
    py.forEach((x, i) => comparar(js[i], x, `${donde}[${i}]`, errores));
    return;
  }
  if (esObjeto(py) && esObjeto(js)) {
    const kp = Object.keys(py), kj = Object.keys(js);
    if (kp.join('|') !== kj.join('|')) {
      errores.push(`${donde}: claves JS [${kj.join(', ')}] · Python [${kp.join(', ')}]`);
      return;
    }
    for (const k of kp) comparar(js[k], py[k], `${donde}.${k}`, errores);
    return;
  }
  if (js !== py) errores.push(`${donde}: JS ${JSON.stringify(js)} · Python ${JSON.stringify(py)}`);
}

function diferencias(js, ref) {
  const errores = [];
  comparar(js.casos, ref.casos, 'casos', errores);
  comparar(js.funciones, ref.funciones, 'funciones', errores);
  return errores;
}

// ------------------------------------------------------------------ referencias
function pythonAhora() {
  const r = spawnSync(process.env.PYTHON || 'python', ['-X', 'utf8', '-I', '-B', ruta('./ent_ref.py')], {
    cwd: RAIZ, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  if (r.error || r.status !== 0) return { motivo: r.error ? String(r.error.message) : `salida ${r.status}: ${(r.stderr || '').trim()}` };
  return { datos: JSON.parse(r.stdout) };
}

const JS = calcular();
const PY = pythonAhora();

test('los casos cubren ≥ 20 mints de los fixtures, sin buffer y con buffer', () => {
  const porId = Object.fromEntries(CASOS.casos.map((c) => [c.id, c]));
  assert.ok(porId.nube_sin_buffer.mints.length >= 20 && porId.nube_sin_buffer.historial_final === 'vacio');
  assert.ok(porId.pc_con_buffer.mints.length >= 20 && porId.pc_con_buffer.historial_final === 'vivo');
  // con buffer de verdad: σ del buffer en la mayoría, y alguna con σ de velas
  const ents = Object.values(JS.casos.pc_con_buffer.ents);
  assert.ok(ents.filter((e) => e.sigma_fuente === 'buffer').length >= 20);
  assert.ok(ents.some((e) => e.sigma_fuente === 'velas'));
  assert.ok(Object.values(JS.casos.nube_sin_buffer.ents).every((e) => e.hist.m5 === null && e.sigma_h === null));
});

test('P3: el ent de JS es igual al de Python (casos y funciones)', (t) => {
  const refs = [];
  if (process.env.ENT_REF) refs.push(['ENT_REF', leerJson(process.env.ENT_REF)]);
  if (PY.datos) refs.push(['Python', PY.datos]);
  else t.diagnostic(`Python no disponible (${PY.motivo}): se compara con la foto del repo`);
  if (existsSync(FOTO)) refs.push(['foto', leerJson(FOTO)]);
  assert.ok(refs.length > 0, 'no hay ninguna referencia de Python');
  for (const [nombre, ref] of refs) {
    const errores = diferencias(JS, ref);
    assert.deepEqual(errores, [], `diferencias con ${nombre}:\n${errores.join('\n')}`);
    t.diagnostic(`0 diferencias con ${nombre} (Python ${ref.python})`);
  }
});

test('la foto del repo (pruebas/datos/paridad/ent_ref.json) está al día', (t) => {
  if (!PY.datos) {
    t.skip(`sin Python ni monitor/ (${PY.motivo})`);
    return;
  }
  assert.ok(existsSync(FOTO), 'falta la foto: python -X utf8 -I -B pruebas/paridad/ent_ref.py --salida pruebas/datos/paridad/ent_ref.json');
  const foto = leerJson(FOTO);
  const { python: _a, ...sinVersionPy } = PY.datos;
  const { python: _b, ...sinVersionFoto } = foto;
  assert.deepEqual(sinVersionFoto, sinVersionPy, 'la foto está desactualizada: vuelve a generarla con ent_ref.py --salida');
});
