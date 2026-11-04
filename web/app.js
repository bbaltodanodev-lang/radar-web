// Radar · panel de memecoins, noticias y X en vivo. Solo lectura: no compra ni vende.
'use strict';

const $ = (s, raiz = document) => raiz.querySelector(s);
const $$ = (s, raiz = document) => Array.from(raiz.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u)) ? u : null;
const lista = (v) => (Array.isArray(v) ? v.filter((o) => o && typeof o === 'object') : []);

// Pump.fun es la plataforma principal: va primero y es la opción por defecto.
const PLAT = { pumpfun: 'Pump.fun', fomo: 'FOMO' };
const SENAL = { a_favor: 'A favor', cuidado: 'Con cuidado', en_contra: 'En contra' };
const SENAL_FRASE = {
  a_favor: 'Los datos la respaldan ahora mismo.',
  cuidado: 'Hay señales buenas, pero también riesgos.',
  en_contra: 'Los datos no la respaldan ahora mismo.',
};
const FILTROS = [
  ['todas', 'Todas', () => true],
  ['favor', 'Señal a favor', (c) => c.senal === 'a_favor'],
  ['explota', 'Explotando', (c) => c.explota],
  ['explotaron', 'Ya explotaron hoy', (c) => (c.edad_horas == null || c.edad_horas >= 24) && (c.cambio_24h || 0) >= 200],
  ['rebotan', 'Vuelven a subir', (c) => (c.cambio_24h || 0) >= 50 && (c.cambio_h6 ?? 0) <= 0 && (c.cambio_h1 || 0) >= 5],
  ['nuevas', 'Recién nacidas', (c) => c.edad_horas != null && c.edad_horas < 24],
  ['ia', 'IA', (c) => c.tema === 'IA'],
  ['gta', 'GTA', (c) => c.tema === 'GTA'],
  ['x', 'En X', (c) => !!c.x],
  ['pump', 'Top Pump.fun', (c) => c.top_pump],
];
// Temas de la revisión de X, en el orden en que salen los filtros.
const TEMAS = ['Política', 'Economía', 'Social', 'Tendencias', 'Elon Musk', 'Trump', 'Zuckerberg', 'TikTok', 'Cripto', 'Rumor', 'Guerra'];
const TEMA_CLASE = {
  'Política': 'politica', 'Economía': 'economia', 'Social': 'social', 'Tendencias': 'tendencias', 'Elon Musk': 'elon',
  'Trump': 'trump', 'Zuckerberg': 'zuck', 'TikTok': 'tiktok', 'Cripto': 'cripto', 'Rumor': 'rumor', 'Guerra': 'guerra',
};
const TONO = { organico: 'Interés real', mixto: 'Mixto', promo: 'Bots o promoción' };
const FILAS_MOVIL = 20;

const prefs = { monto: 100, apal: 1, plataforma: 'pumpfun', filtro: 'todas', tema: 'todo' };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('radar') || '{}')); } catch (e) { /* sin preferencias guardadas */ }
if (!PLAT[prefs.plataforma]) prefs.plataforma = 'pumpfun';
if (![1, 2, 3].includes(Number(prefs.apal))) prefs.apal = 1;
prefs.apal = Number(prefs.apal);
if (!(Number(prefs.monto) > 0)) prefs.monto = 100;
prefs.monto = Number(prefs.monto);
if (!FILTROS.some((f) => f[0] === prefs.filtro)) prefs.filtro = 'todas';
if (typeof prefs.tema !== 'string') prefs.tema = 'todo';
const guardar = () => { try { localStorage.setItem('radar', JSON.stringify(prefs)); } catch (e) { /* sin almacenamiento */ } };

let estado = null;
let ultimoOk = 0;
let enCopia = false;
let porClave = new Map();
let datosX = { x: {}, noticias: [], monedas: [], tendencias: [] };
let tablaCompleta = false;
let hashAtendido = false;
const detalles = new Map();
let ficha = null; // { k, c, monto, mov, detalle }

/* ---------- Formato ---------- */
function precio(p) {
  if (p == null) return '—';
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (p >= 1) return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (p <= 0) return '0';
  return p.toFixed(Math.min(12, Math.max(2, -Math.floor(Math.log10(p)) + 3)));
}
const pct = (x) => (x == null ? '—' : (x > 0 ? '+' : '') + x.toFixed(1) + '%');
function compacto(x) {
  if (x == null) return '—';
  const a = Math.abs(x), s = x < 0 ? '-' : '';
  if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return s + '$' + (a / 1e3).toFixed(1) + 'K';
  return s + '$' + a.toFixed(0);
}
const dinero = (x) => (x < 0 ? '-$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const conSigno = (x) => (x >= 0 ? '+' : '') + dinero(x);
const cls = (x) => (x == null || x === 0 ? '' : x > 0 ? 'up' : 'dn');
function edad(h) {
  if (h == null) return '';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + ' min';
  return h < 48 ? Math.round(h) + ' h' : Math.round(h / 24) + ' d';
}
const dias = (f) => Math.max(0, Math.ceil((new Date(f + 'T00:00:00') - new Date()) / 86400000));
// «hace 12 min» a partir de un instante en milisegundos.
function haceMs(t) {
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
}
const tiempo = (t, original) => (Number.isFinite(t)
  ? `<time class="num" datetime="${new Date(t).toISOString()}" data-t="${t}" title="${esc(original || '')}">${haceMs(t)}</time>`
  : (original ? `<span class="num">${esc(original)}</span>` : ''));
const clave = (c) => c.contrato || '$' + c.simbolo;
const normTicker = (s) => String(s ?? '').trim().replace(/^\$/, '').toLowerCase();
const sinTilde = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function temaCanon(t) {
  const s = String(t ?? '').trim();
  if (!s) return '';
  return TEMAS.find((x) => sinTilde(x) === sinTilde(s)) || s;
}
const puntoTema = (t) => `<i class="punto tm-${TEMA_CLASE[t] || 'otro'}" aria-hidden="true"></i>`;
const acortar = (s, n = 34) => (s.length > n ? s.slice(0, n - 9) + '…' + s.slice(-6) : s);
function logo(c) {
  const u = https(c.icono);
  const ini = esc(String(c.simbolo || '?').replace(/^\$/, '').slice(0, 2).toUpperCase());
  return u ? `<img class="logo" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-ini="${ini}">`
    : `<span class="logo" aria-hidden="true">${ini}</span>`;
}
const senal = (c) => `<span class="senal ${esc(c.senal)}">${SENAL[c.senal] || '—'}</span>`;
const vacio = (texto, extra = '') => `<div class="vacio">${esc(texto)}${extra}</div>`;
// En el teléfono cada lista larga enseña unas pocas filas (el CSS esconde el resto) y este botón abre las demás.
const LIMITE_MOVIL = { 'noticias-lista': 6, 'x-lista': 4, 'x-tendencias': 4, movers: 6, alertas: 5 };
const abiertas = new Set();
const verMas = (cont, total, que) => (total > LIMITE_MOVIL[cont] && !abiertas.has(cont)
  ? `<button type="button" class="mas-movil" data-mas="${cont}">Ver ${que ? `las ${total} ${que}` : `las ${total}`}</button>` : '');
const EXT = '<svg class="ext" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 17 17 7M9 7h8v8"/></svg>';

/* ---------- Cálculos ---------- */
// Comisión por operación. FOMO: 2 % por debajo de 47,5 USD, 0,95 USD fijos hasta 190, 0,5 % por encima (medido por Bitquery).
function comision(v) {
  if (prefs.plataforma === 'fomo') return v < 47.5 ? v * 0.02 : v <= 190 ? 0.95 : v * 0.005;
  return v * 0.017;
}
// Lo que te queda al vender si el precio se multiplica por «factor», en un pool x·y=k con esa liquidez total:
// la comisión de entrada reduce lo invertido; la compra y la venta mueven el precio; la comisión de salida va sobre lo vendido.
function valorFinal(monto, factor, liquidez) {
  const x = liquidez > 0 ? liquidez / 2 : 0;
  const neto = Math.max(0, monto - comision(monto));
  const comprado = x ? neto * x / (x + neto) : neto;
  const bruto = comprado * Math.max(0, factor);
  const vendido = x ? bruto * x / (x + bruto) : bruto;
  return Math.max(0, vendido - comision(vendido));
}
const resultado = (monto, cambio, liquidez) => valorFinal(monto, 1 + cambio / 100, liquidez);
// Ganancia si se entró hace «horas»; null si no hay dato o si la moneda no existía todavía.
function ganancia(c, cambio, horas, monto) {
  if (cambio == null) return null;
  if (c.edad_horas != null && c.edad_horas < horas) return null;
  // En centavos: así una pérdida de 0,001 USD no se pinta como «-$0.00» en rojo.
  return Math.round((resultado(monto, cambio, c.liquidez) - monto) * 100) / 100 || 0;
}
// Normal estándar acumulada (Abramowitz y Stegun 26.2.17).
function phi(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/* ---------- Foco: se conserva aunque se vuelva a pintar ---------- */
function recordarFoco() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  if (el.id) return { sel: '#' + CSS.escape(el.id) };
  const cont = el.parentElement && el.parentElement.closest('[id]');
  for (const a of ['data-filtro', 'data-tema', 'data-monto', 'data-copiar', 'data-k']) {
    if (el.hasAttribute(a)) return { cont: cont && cont.id, sel: `${el.tagName.toLowerCase()}[${a}="${CSS.escape(el.getAttribute(a))}"]` };
  }
  return null;
}
function devolverFoco(f) {
  if (!f || (document.activeElement && document.activeElement !== document.body)) return;
  const raiz = f.cont ? document.getElementById(f.cont) : document;
  const el = raiz && raiz.querySelector(f.sel);
  if (el) el.focus({ preventScroll: true });
}

/* ---------- X en vivo ---------- */
// Desfase horario de «actualizado» (p. ej. -06:00), para leer las horas «DD-MM HH:MM» de las noticias.
function desfase(iso) {
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(String(iso || '').trim());
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}
function horaNoticia(s, off) {
  const texto = String(s ?? '').trim();
  const m = /^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?[ T]+(\d{1,2}):(\d{2})/.exec(texto);
  if (!m) { const t = Date.parse(texto); return Number.isFinite(t) ? t : null; }
  const hoy = new Date();
  const anio = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : hoy.getFullYear();
  const calc = (a) => (off == null
    ? new Date(a, m[2] - 1, m[1], m[4], m[5]).getTime()
    : Date.UTC(a, m[2] - 1, m[1], m[4], m[5]) - off * 60000);
  let t = calc(anio);
  if (!m[3] && t - Date.now() > 36 * 3600000) t = calc(anio - 1); // noticia de diciembre vista en enero
  return Number.isFinite(t) ? t : null;
}

function leerX(e) {
  const x = (e && e.x && typeof e.x === 'object') ? e.x : {};
  const off = desfase(x.actualizado);
  const noticias = lista(x.noticias)
    .map((n, i) => ({ ...n, tema: temaCanon(n.tema), t: horaNoticia(n.hora, off), i }))
    .sort((a, b) => ((b.t ?? -Infinity) - (a.t ?? -Infinity)) || a.i - b.i);
  // Una moneda mencionada en X sin tema cuenta como Cripto.
  const monedas = lista(x.monedas).filter((m) => m.ticker || m.contrato).map((m) => ({ ...m, tema: temaCanon(m.tema) || 'Cripto' }));
  const tendencias = lista(x.tendencias).filter((t) => t.texto || t.tema).map((t) => ({ ...t, tema: temaCanon(t.tema) }));
  return { x, noticias, monedas, tendencias };
}

// Ficha mínima para una moneda que solo conocemos por X (o por un enlace): sin datos de mercado todavía.
function fichaMinima(contrato, ticker, s) {
  const evm = /^0x[0-9a-f]{40}$/i.test(contrato);
  return {
    simbolo: String(ticker || acortar(contrato, 14)).replace(/^\$/, ''), nombre: s ? 'Mencionada en X' : 'Moneda sin datos de mercado',
    contrato, red: evm ? 'evm' : 'solana', motivos: [], riesgos: [], minima: true,
    x: s ? { tono: s.tono, resumen: s.resumen, enlace: s.enlace, menciones: s.menciones, organico: s.organico, sentimiento: s.sentimiento } : null,
  };
}

function buscarMoneda(ticker, contrato) {
  if (contrato && porClave.has(contrato)) return porClave.get(contrato);
  const t = normTicker(ticker);
  if (!t) return null;
  const enX = datosX.monedas.find((m) => normTicker(m.ticker) === t && m.contrato && porClave.has(m.contrato));
  if (enX) return porClave.get(enX.contrato);
  const mismas = (estado && estado.candidatos || []).filter((c) => normTicker(c.simbolo) === t);
  return mismas.find((c) => c.x) || (mismas.length === 1 ? mismas[0] : null);
}

const temaActivo = (cuenta) => (prefs.tema !== 'todo' && cuenta.has(prefs.tema) ? prefs.tema : 'todo');
const delTema = (tema) => (it) => tema === 'todo' || it.tema === tema;

function contarTemas(d) {
  const cuenta = new Map();
  for (const it of [...d.noticias, ...d.monedas, ...d.tendencias]) if (it.tema) cuenta.set(it.tema, (cuenta.get(it.tema) || 0) + 1);
  return cuenta;
}

function bloqueTemas(d, cuenta, tema) {
  const total = d.noticias.length + d.monedas.length + d.tendencias.length;
  if (!total) return '';
  const orden = [...TEMAS.filter((t) => cuenta.has(t)), ...[...cuenta.keys()].filter((t) => !TEMAS.includes(t)).sort()];
  const chip = (id, nombre, n) => `<button type="button" class="chip" data-tema="${esc(id)}" aria-pressed="${tema === id}">${id === 'todo' ? '' : puntoTema(id)}${esc(nombre)}<b>${n}</b></button>`;
  return chip('todo', 'Todo', total) + orden.map((t) => chip(t, t, cuenta.get(t))).join('');
}

function chipMoneda(ticker, contrato) {
  const tk = '$' + String(ticker || '').replace(/^\$/, '');
  const c = buscarMoneda(ticker, contrato);
  if (c) {
    const cambio = c.minima || c.cambio_h1 == null ? '' : ` <span class="${cls(c.cambio_h1)}">${pct(c.cambio_h1)}</span>`;
    return `<button type="button" class="n-coin" data-k="${esc(clave(c))}" aria-label="Abrir la ficha de ${esc(tk)}">${esc(tk)}${cambio}</button>`;
  }
  return `<a class="n-coin" href="https://x.com/search?q=${encodeURIComponent(tk)}&amp;f=live" target="_blank" rel="noopener noreferrer">${esc(tk)}</a>`;
}

function bloqueNoticias(d, tema) {
  if (!d.noticias.length) return vacio(d.x.actualizado ? 'Sin noticias en la última revisión.' : 'La revisión de X todavía no ha llegado.');
  const l = d.noticias.filter(delTema(tema));
  if (!l.length) return vacio(`Sin noticias de ${tema} ahora.`);
  const pt = '<span class="pt" aria-hidden="true">·</span>';
  return l.map((n) => {
    const u = https(n.enlace);
    const alto = String(n.impacto || '').toLowerCase() === 'alto';
    const meta = [
      n.tema ? `<span class="tema">${puntoTema(n.tema)}${esc(n.tema)}</span>` : '',
      n.fuente ? `<span class="n-fuente">${esc(n.fuente)}</span>` : '',
    ].filter(Boolean).join(pt);
    const titulo = esc(n.titulo || 'Sin título');
    return `<article class="nota-x${alto ? ' alto' : ''}">
      <div class="n-meta">${alto ? '<span class="impacto">Impacto alto</span>' : ''}${meta}<span class="n-hora">${tiempo(n.t, n.hora)}</span></div>
      ${u ? `<a class="n-tit" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${titulo}${EXT}</a>` : `<p class="n-tit">${titulo}</p>`}
      ${n.moneda ? `<div class="n-pie">${chipMoneda(n.moneda)}</div>` : ''}
    </article>`;
  }).join('') + verMas('noticias-lista', l.length, 'noticias');
}

function bloqueMonedasX(d, tema) {
  if (!d.monedas.length) return vacio('Ninguna moneda destacada en X ahora.');
  const l = d.monedas.filter(delTema(tema));
  if (!l.length) return vacio('Ninguna con este tema.');
  return l.map((s) => {
    const tk = String(s.ticker || '').replace(/^\$/, '') || acortar(String(s.contrato), 12);
    const c = buscarMoneda(s.ticker, s.contrato);
    const k = c ? clave(c) : null;
    const enlace = https(s.enlace) || `https://x.com/search?q=${encodeURIComponent('$' + tk)}&f=live`;
    const to = tono(s);
    const men = Number(s.menciones);
    const real = c && !c.minima;
    return `<div class="xm${k ? ' clic' : ''}"${k ? ` data-k="${esc(k)}"` : ''}>
      ${real ? logo(c) : `<span class="logo" aria-hidden="true">${esc(tk.slice(0, 2).toUpperCase())}</span>`}
      <div class="xm-id">${k ? `<button type="button" class="xm-tk" data-k="${esc(k)}" aria-label="Abrir la ficha de $${esc(tk)}">$${esc(tk)}</button>` : `<span class="xm-tk sin">$${esc(tk)}</span>`}
        <span class="tono ${to}">${TONO[to]}</span>${men > 0 ? `<span class="t3 num">${men} ${men === 1 ? 'mención' : 'menciones'}</span>` : ''}</div>
      ${real && c.cambio_h1 != null ? `<span class="num ${cls(c.cambio_h1)}" title="Cambio en 1 h">${pct(c.cambio_h1)}</span>` : '<span></span>'}
      ${s.resumen ? `<p class="xm-res">${esc(s.resumen)}</p>` : ''}
      <div class="xm-acc">${k ? '<span class="xm-ficha" aria-hidden="true">Ficha</span>' : ''}<a class="lnk" href="${esc(enlace)}" target="_blank" rel="noopener noreferrer">Ver en X${EXT}</a></div>
    </div>`;
  }).join('') + verMas('x-lista', l.length, 'monedas');
}

function bloqueTendencias(d, tema) {
  const l = d.tendencias.filter(delTema(tema));
  if (!l.length) return vacio('Ninguna con este tema.');
  return l.map((t) => {
    const u = https(t.enlace);
    const texto = esc(t.texto || t.tema);
    return `<div class="tend">${t.tema ? `<span class="tema">${puntoTema(t.tema)}${esc(t.tema)}</span>` : ''}
      ${u ? `<a class="tend-t" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${texto}${EXT}</a>` : `<p class="tend-t">${texto}</p>`}</div>`;
  }).join('') + verMas('x-tendencias', l.length, 'tendencias');
}

function horaX(x) {
  const t = Date.parse(x.actualizado);
  if (!Number.isFinite(t)) return '<span class="t3">aún sin revisión</span>';
  const viejo = Date.now() - t > 90 * 60000;
  return `<span class="x-vivo${viejo ? ' viejo' : ''}" data-viejo="${t}"${x.fuente ? ` title="${esc(x.fuente)}"` : ''}><i aria-hidden="true"></i>actualizado ${tiempo(t, x.actualizado)}</span>`;
}

function pintarX() {
  const d = datosX;
  const cuenta = contarTemas(d);
  const tema = temaActivo(cuenta);
  $('#x-hora').innerHTML = horaX(d.x);
  $('#x-temas').innerHTML = bloqueTemas(d, cuenta, tema);
  $('#x-temas').hidden = !cuenta.size;
  $('#noticias-lista').innerHTML = bloqueNoticias(d, tema);
  $('#x-lista').innerHTML = bloqueMonedasX(d, tema);
  $('#x-cuantas').textContent = d.monedas.length ? String(d.monedas.length) : '';
  $('#x-tend').hidden = !d.tendencias.length;
  $('#x-tendencias').innerHTML = d.tendencias.length ? bloqueTendencias(d, tema) : '';
}

/* ---------- Pintado ---------- */
function filtrar(l) {
  const f = FILTROS.find((x) => x[0] === prefs.filtro) || FILTROS[0];
  return l.filter(f[2]);
}

function tabs(l) {
  $('#tabs').innerHTML = FILTROS.map(([id, nombre, fn]) =>
    `<button type="button" aria-pressed="${prefs.filtro === id}" data-filtro="${id}">${esc(nombre)}<b>${l.filter(fn).length}</b></button>`).join('');
}

function celdaPL(c, cambio, horas, monto) {
  const g = ganancia(c, cambio, horas, monto);
  if (g == null) {
    const nacida = c.edad_horas != null && c.edad_horas < horas && cambio != null;
    return `<strong class="t3">—</strong><em>${nacida ? 'aún no existía' : 'sin dato'}</em>`;
  }
  return `<strong class="${cls(g)}">${conSigno(g)}</strong><em>${g >= 0 ? 'ganabas' : 'perdías'} · ${pct(cambio)}</em>`;
}

function mover(c) {
  const m = prefs.monto;
  return `<div class="mv" data-k="${esc(clave(c))}" tabindex="0" role="button" aria-label="Abrir la ficha de ${esc(c.simbolo)}">
    <div class="mv-cab">${logo(c)}<div class="mv-id"><b>${esc(c.simbolo)}</b><div>${esc(c.nombre)}${c.edad_horas != null ? ' · ' + edad(c.edad_horas) : ''}</div></div>${senal(c)}</div>
    <div class="mv-pl">
      <div><span>${esc(dinero(m))} hace 1 h</span>${celdaPL(c, c.cambio_h1, 1, m)}</div>
      <div><span>${esc(dinero(m))} hace 24 h</span>${celdaPL(c, c.cambio_24h, 24, m)}</div>
    </div>
    <div class="mv-pie"><span class="motivo">${esc((c.motivos || [])[0] || (c.riesgos || [])[0] || '')}</span><span class="num">${Number(c.puntuacion) || 0}/100</span></div>
  </div>`;
}

function tabla(l) {
  if (!l.length) return `<tbody><tr><td class="vacio" colspan="10">No hay monedas en este filtro ahora mismo.</td></tr></tbody>`;
  const m = prefs.monto;
  const td = (c, cambio, horas, etq, clase) => {
    const g = ganancia(c, cambio, horas, m);
    return g == null ? `<td class="r num t3 ${clase}" data-l="${esc(etq)}">—</td>` : `<td class="r num ${cls(g)} ${clase}" data-l="${esc(etq)}">${conSigno(g)}</td>`;
  };
  const e1 = `${dinero(m)} hace 1 h`, e24 = `${dinero(m)} hace 24 h`;
  return `<thead><tr><th scope="col">Moneda</th><th scope="col">Señal</th><th scope="col" class="r">Precio</th><th scope="col" class="r">1 h</th><th scope="col" class="r">24 h</th>
      <th scope="col" class="r oculto-movil">Orgánico</th><th scope="col" class="r oculto-movil">Holders</th>
      <th scope="col" class="r">${esc(e1)}</th><th scope="col" class="r">${esc(e24)}</th><th class="oculto-movil"><span class="sr">Enlaces</span></th></tr></thead><tbody>` +
    l.map((c) => {
      const k = esc(clave(c));
      const ca = c.red === 'solana' && c.contrato ? encodeURIComponent(c.contrato) : null;
      return `<tr data-k="${k}">
        <td class="c-mon"><div class="moneda">${logo(c)}<div><button type="button" class="link-ficha" data-k="${k}">${esc(c.simbolo)}</button>${c.x ? '<span class="marca-x" title="Mencionada en X">X</span>' : ''}<small>${esc(c.nombre)}${c.edad_horas != null ? ' · ' + edad(c.edad_horas) : ''}</small></div></div></td>
        <td class="c-sen">${senal(c)} <span class="num t3">${Number(c.puntuacion) || 0}</span></td>
        <td class="r num c-pre" data-l="Precio">${precio(c.precio)}</td>
        <td class="r num c-h1 ${cls(c.cambio_h1)}" data-l="1 h">${pct(c.cambio_h1)}</td><td class="r num c-h24 ${cls(c.cambio_24h)}" data-l="24 h">${pct(c.cambio_24h)}</td>
        <td class="r num oculto-movil">${c.organico == null ? '—' : Math.round(c.organico)}</td>
        <td class="r num oculto-movil">${c.holders == null ? '—' : Number(c.holders).toLocaleString('en-US')}</td>
        ${td(c, c.cambio_h1, 1, e1, 'c-g1')}${td(c, c.cambio_24h, 24, e24, 'c-g24')}
        <td class="oculto-movil">${ca ? `<a class="lnk" target="_blank" rel="noopener noreferrer" href="https://pump.fun/coin/${ca}">Pump.fun</a><a class="lnk" target="_blank" rel="noopener noreferrer" href="https://fomo.family/tokens/solana/${ca}">FOMO</a>` : ''}</td>
      </tr>`;
    }).join('') + '</tbody>';
}

function cinta(e) {
  const f = e.fechas || {};
  const partes = (e.mercado || []).map((a) => {
    const abierta = (a.extra || {}).mercado_abierto;
    return `<span class="tk"><span>${esc(a.nombre)}</span>${precio(a.precio)} <span class="${cls(a.cambio_24h)}">${pct(a.cambio_24h)}</span>${abierta === false ? '<span>cerrada</span>' : ''}</span>`;
  });
  if (f.lanzamiento_gta6) partes.push(`<span class="tk"><span>GTA VI en</span>${dias(f.lanzamiento_gta6)} d</span>`);
  if (f.resultados_ttwo) partes.push(`<span class="tk"><span>Resultados TTWO en</span>${dias(f.resultados_ttwo)} d</span>`);
  return partes.join('') || '<span class="t3">Sin datos de mercado.</span>';
}

const tono = (s) => (!s.organico ? 'promo' : s.tono === 'mixto' || s.sentimiento === 'negativo' ? 'mixto' : 'organico');

function bloqueTTWO(e) {
  const a = Object.fromEntries((e.mercado || []).map((m) => [m.id, m]));
  const f = e.fechas || {};
  const m = prefs.monto, ap = prefs.apal;
  const kv = [
    ['Acción', a.TTWO ? precio(a.TTWO.precio) : '—', a.TTWO ? `<span class="${cls(a.TTWO.cambio_24h)}">${pct(a.TTWO.cambio_24h)} hoy</span>` : ''],
    ['Futuro Binance', a.TTWOUSDT ? precio(a.TTWOUSDT.precio) : '—', a.TTWOUSDT ? `<span class="${cls(a.TTWOUSDT.cambio_24h)}">${pct(a.TTWOUSDT.cambio_24h)} 24 h</span>` : ''],
    ['Resultados', f.resultados_ttwo ? dias(f.resultados_ttwo) + ' días' : '—', esc(f.resultados_ttwo || '')],
    ['GTA VI', f.lanzamiento_gta6 ? dias(f.lanzamiento_gta6) + ' días' : '—', esc(f.lanzamiento_gta6 || '')],
  ].map(([k, v, s]) => `<div><span>${k}</span><strong>${v}</strong><span>${s}</span></div>`).join('');
  // A 1x: comisión de la plataforma. Con apalancamiento: futuro, 0,04 % por lado sobre la exposición.
  const liq = 100 / ap - 0.5;
  const fila = (cambio) => {
    const valor = ap > 1 && cambio <= -liq ? 0
      : Math.max(0, m + m * ap * cambio / 100 - (ap > 1 ? 2 * 0.0004 * m * ap : comision(m) + comision(m * (1 + cambio / 100))));
    const g = valor - m;
    return `<div class="ln"><span>Si TTWO <span class="num">${pct(cambio)}</span></span><b class="${cls(g)}">${conSigno(g)}</b></div>`;
  };
  const tipo = ap > 1 ? `futuro largo ${ap}x` : `acción o token TTWO en ${PLAT[prefs.plataforma]}`;
  return `<div class="kv num">${kv}</div><div class="lineas"><div class="ln t3"><span>Con <span class="num">${esc(dinero(m))}</span> · ${esc(tipo)}</span><span></span></div>
    ${[10, 20, -10, -20].map(fila).join('')}
    ${ap > 1 ? `<p class="nota warn">Con ${ap}x te liquidan si cae un <span class="num">${liq.toFixed(1)} %</span>: pierdes los <span class="num">${esc(dinero(m))}</span>.</p>` : ''}
    <p class="nota">${esc((e.x || {}).ttwo || 'Los resultados del 9-11 pueden mover la acción varios puntos en una noche.')}</p></div>`;
}

// Las monedas creadas en Pump.fun tienen un contrato que termina en «pump».
const dePump = (c) => /pump$/i.test(String(c.contrato || ''));

function bloquePump(l) {
  const m = prefs.monto;
  const porVolumen = (a, b) => (b.volumen_24h || 0) - (a.volumen_24h || 0);
  let tops = l.filter((c) => c.top_pump).sort(porVolumen).slice(0, 8);
  const respaldo = !tops.length;
  if (respaldo) tops = l.filter(dePump).sort(porVolumen).slice(0, 8);
  $('#pump-sub').textContent = respaldo && tops.length ? 'Nacidas en Pump.fun, por volumen de 24 h' : 'Lo más operado por volumen de 24 h';
  if (!tops.length) return vacio('Sin datos de Pump.fun en este momento.');
  return tops.map((c) => {
    const g = ganancia(c, c.cambio_24h, 24, m);
    return `<div class="fila clic" data-k="${esc(clave(c))}" tabindex="0" role="button" aria-label="Abrir la ficha de ${esc(c.simbolo)}">${logo(c)}<div class="crece"><b>${esc(c.simbolo)}</b> ${senal(c)}
      <div class="meta">vol. 24 h <span class="num">${compacto(c.volumen_24h)}</span></div></div>
      <div class="der-num num ${g == null ? 't3' : cls(g)}">${g == null ? '—' : conSigno(g)}<div class="meta">${esc(dinero(m))} hace 24 h</div></div></div>`;
  }).join('');
}

// Los títulos de las alertas traen emojis del aviso de escritorio: en el panel sobran.
const sinEmoji = (s) => String(s ?? '').replace(/^[\p{Extended_Pictographic}️‍\s]+/u, '');
// Las direcciones sueltas del texto de una alerta («pump.fun/coin/…») pasan a ser enlaces.
function enlazar(texto) {
  const s = String(texto ?? '');
  const re = /\b((?:pump\.fun|x\.com|fomo\.family|dexscreener\.com|www\.geckoterminal\.com)\/[^\s<>"'·]+)/g;
  let html = '', i = 0;
  for (const m of s.matchAll(re)) {
    html += esc(s.slice(i, m.index)) + `<a class="lnk-in" href="https://${esc(m[1])}" target="_blank" rel="noopener noreferrer">${esc(acortar(m[1]))}</a>`;
    i = m.index + m[0].length;
  }
  return html + esc(s.slice(i));
}

function bloqueAlertas(e) {
  const l = lista(e.alertas).slice(0, 12);
  if (!l.length) return vacio('Ninguna todavía.');
  const color = { riesgo: 'tm-guerra', aviso: 'tm-rumor', info: '' };
  return l.map((a) => {
    const k = a.activo && porClave.has(a.activo) ? a.activo : null;
    return `<div class="fila"><div class="crece"><div class="meta"><i class="punto ${color[a.nivel] || ''}" aria-hidden="true"></i> <span class="num">${esc(a.fecha)}</span></div>
      <b>${esc(sinEmoji(a.titulo))}</b><p>${enlazar(a.texto)}</p>
      ${k ? `<div class="al-acc"><button type="button" class="lnk-btn" data-k="${esc(k)}">Ver ficha →</button></div>` : ''}</div></div>`;
  }).join('') + verMas('alertas', l.length, 'alertas');
}

function bloqueCG(e) {
  const l = lista(e.coingecko);
  if (!l.length) return '<span class="t3">Sin datos todavía.</span>';
  return l.map((c) => {
    const u = https(c.url);
    const dentro = `${esc(c.simbolo)} <span class="num ${cls(c.cambio_24h)}">${pct(c.cambio_24h)}</span>`;
    return u ? `<a class="etq" target="_blank" rel="noopener noreferrer" href="${esc(u)}">${dentro}</a>` : `<span class="etq">${dentro}</span>`;
  }).join('');
}

function bloqueFuentes(e) {
  return lista(e.fuentes).map((f) =>
    `<span class="${f.estado === 'ok' ? 'ok' : String(f.estado).startsWith('fallando') ? 'mal' : ''}" title="${esc(f.error || f.estado)}">${esc(f.nombre)}</span>`).join('');
}

function pintar() {
  if (!estado || !estado.generado) return;
  const foco = recordarFoco();
  const l = lista(estado.candidatos);
  porClave = new Map(l.map((c) => [clave(c), c]));
  datosX = leerX(estado);
  // Las monedas de X con contrato que aún no están en la lista también abren ficha.
  for (const s of datosX.monedas) {
    if (s.contrato && !porClave.has(s.contrato)) porClave.set(String(s.contrato), fichaMinima(String(s.contrato), s.ticker, s));
  }
  if (ficha && ficha.c.minima && !porClave.has(ficha.k)) porClave.set(ficha.k, ficha.c);
  const vista = filtrar(l);
  $('#sub').textContent = `Con ${dinero(prefs.monto)} en ${PLAT[prefs.plataforma]}, ya con comisiones`;
  pintarX();
  tabs(l);
  $('#cinta').innerHTML = cinta(estado);
  const conDatos = vista.filter((c) => c.cambio_h1 != null || c.cambio_24h != null);
  const destacadas = conDatos.slice(0, 12);
  $('#movers').innerHTML = destacadas.length ? destacadas.map(mover).join('') + verMas('movers', destacadas.length) : vacio('No hay monedas en este filtro ahora mismo.');
  $('#tabla').innerHTML = tabla(vista);
  $('#tabla-caja').classList.toggle('todas', tablaCompleta);
  const boton = $('#ver-todas');
  boton.hidden = tablaCompleta || vista.length <= FILAS_MOVIL;
  boton.textContent = `Ver las ${vista.length}`;
  $('#cuantas').textContent = `${vista.length} de ${l.length} · por puntuación`;
  $('#ttwo-panel').innerHTML = bloqueTTWO(estado);
  $('#pump-lista').innerHTML = bloquePump(l);
  $('#alertas').innerHTML = bloqueAlertas(estado);
  $('#cg').innerHTML = bloqueCG(estado);
  $('#fuentes').innerHTML = bloqueFuentes(estado);
  devolverFoco(foco);
  // La ficha abierta se actualiza con los datos nuevos, salvo mientras escribes un monto o mueves el deslizador.
  const activo = document.activeElement && document.activeElement.id;
  if (ficha && activo !== 'f-monto' && activo !== 'f-mov') {
    const nueva = porClave.get(ficha.k);
    if (nueva && nueva !== ficha.c) { ficha.c = nueva; pintarFicha(); }
  }
}

function pintarSinDatos() {
  const msg = vacio('Esperando datos del monitor.');
  for (const id of ['noticias-lista', 'x-lista', 'movers', 'pump-lista', 'ttwo-panel', 'alertas']) $('#' + id).innerHTML = msg;
  $('#tabla').innerHTML = `<tbody><tr><td class="vacio" colspan="10">Esperando datos del monitor.</td></tr></tbody>`;
  $('#cinta').innerHTML = '<span class="t3">Sin datos de mercado.</span>';
  $('#x-hora').innerHTML = '<span class="t3">sin conexión</span>';
}

/* ---------- Ficha ---------- */
function grafico(velas) {
  const v = (velas || []).map((x) => x[1]).filter((x) => x > 0);
  if (v.length < 2) return '<p class="t3">Sin historial de 24 h para esta moneda.</p>';
  const min = Math.min(...v), max = Math.max(...v), r = max - min || max || 1;
  const pts = v.map((y, i) => `${(i / (v.length - 1) * 600).toFixed(1)},${(88 - (y - min) / r * 80).toFixed(1)}`).join(' ');
  const sube = v[v.length - 1] >= v[0];
  const cambio = (v[v.length - 1] / v[0] - 1) * 100;
  return `<svg class="svg ${sube ? 'up' : 'dn'}" viewBox="0 0 600 96" preserveAspectRatio="none" role="img" aria-label="Precio de las últimas 24 horas">
      <polyline vector-effect="non-scaling-stroke" points="${pts}"/></svg>
    <div class="ln num t3 sin-borde"><span>mín ${precio(min)}</span><span class="${cls(cambio)}">${pct(cambio)} en ${v.length} h</span><span>máx ${precio(max)}</span></div>`;
}

// Volatilidad por hora aproximada con los cambios de 1 h, 6 h y 24 h, si no hay velas.
function volatilidadAprox(c) {
  const partes = [[c.cambio_h1, 1], [c.cambio_h6, 6], [c.cambio_24h, 24]]
    .filter(([v, h]) => v != null && v > -100 && (c.edad_horas == null || c.edad_horas >= h))
    .map(([v, h]) => Math.log(1 + v / 100) ** 2 / h);
  return partes.length ? Math.sqrt(partes.reduce((a, b) => a + b, 0) / partes.length) * 100 : null;
}

function probabilidades(c, m, d) {
  if (!d) return '<p class="t3">Calculando con el historial de 24 h…</p>';
  const aprox = !d.volatilidad_h_pct;
  const vol = d.volatilidad_h_pct || volatilidadAprox(c);
  if (!vol) return '<p class="t3">No hay historial suficiente para estimar probabilidades.</p>';
  const s1 = vol / 100, s24 = Math.min(5, s1 * Math.sqrt(24));
  const rango = (s) => `${dinero(valorFinal(m, Math.exp(-s), c.liquidez))} – ${dinero(valorFinal(m, Math.exp(s), c.liquidez))}`;
  return `<div class="grid2">
      <div><span>Movimiento típico por hora</span><b>±${vol.toFixed(1)} %</b></div>
      <div><span>En 1 hora (2 de cada 3 veces)</span><b>${rango(s1)}</b></div>
      <div><span>En 24 horas (2 de cada 3 veces)</span><b>${rango(s24)}</b></div>
      <div><span>Duplicar / perder la mitad en 24 h</span><b><span class="up">${((1 - phi(Math.log(2) / s24)) * 100).toFixed(0)} %</span> / <span class="dn">${(phi(Math.log(0.5) / s24) * 100).toFixed(0)} %</span></b></div>
    </div>
    <p class="nota">Estimación con su volatilidad ${aprox ? 'aproximada (a partir de sus cambios de 1 h, 6 h y 24 h)' : 'de las últimas 24 h'}, sin suponer que siga subiendo o bajando. No incluye estafas (rug), que pueden llevarla a cero en minutos.</p>`;
}

function textoMov(c, m, mov) {
  const v = resultado(m, mov, c.liquidez), g = v - m;
  return `Si se mueve <b class="num">${pct(mov)}</b>: te quedan <b class="num">${dinero(v)}</b> (<b class="num ${cls(g)}">${conSigno(g)}</b>)`;
}

function sino(v) {
  if (v === true) return '<span class="up">No</span>';
  if (v === false) return '<span class="dn">Sí</span>';
  return '—';
}

function pintarFicha() {
  if (!ficha) return;
  const foco = recordarFoco();
  const { c, monto: m, mov, detalle } = ficha;
  const d = detalle || {};
  const ca = c.contrato ? encodeURIComponent(c.contrato) : null;
  const sol = c.red === 'solana' && ca;
  const res = (etq, cambio, horas) => {
    const g = ganancia(c, cambio, horas, m);
    if (g == null) {
      const nacida = c.edad_horas != null && c.edad_horas < horas && cambio != null;
      return `<div><span>${etq}</span><strong class="t3">—</strong><em>${nacida ? 'aún no existía' : 'sin dato'}</em></div>`;
    }
    return `<div><span>${etq}</span><strong class="${cls(g)}">${conSigno(g)}</strong><em>${g >= 0 ? 'ganabas' : 'perdías'} · tendrías ${dinero(m + g)}</em></div>`;
  };
  const mint = c.mint_libre != null ? sino(c.mint_libre) : d.mint_authority === 'no' ? sino(true) : d.mint_authority === 'yes' ? sino(false) : '—';
  const freeze = c.freeze_libre != null ? sino(c.freeze_libre) : d.freeze_authority === 'no' ? sino(true) : d.freeze_authority === 'yes' ? sino(false) : '—';
  const holders = c.holders ?? d.holders;
  const top = c.top_holders_pct ?? d.top10_pct;
  const datos = [
    ['Precio', c.precio == null ? '—' : '$' + precio(c.precio)], ['Capitalización', compacto(c.mcap)], ['Liquidez', compacto(c.liquidez)],
    ['Volumen 1 h / 24 h', `${compacto(c.volumen_h1)} / ${compacto(c.volumen_24h)}`],
    ['Holders', holders == null ? '—' : Number(holders).toLocaleString('en-US') + (c.holders_cambio_h1 != null ? ` <span class="${cls(c.holders_cambio_h1)}">${pct(c.holders_cambio_h1)} 1 h</span>` : '')],
    ['Los mayores holders tienen', top == null ? '—' : Number(top).toFixed(1) + ' %'],
    ['Actividad orgánica', c.organico == null ? '—' : `${Math.round(c.organico)}/100`],
    ['Compradores / vendedores 1 h', c.compradores_h1 != null ? `${c.compradores_h1} / ${c.vendedores_h1 ?? '—'}` : '—'],
    ['Pueden crear más monedas', mint], ['Pueden congelar tu saldo', freeze],
    ['Edad', c.edad_horas != null ? edad(c.edad_horas) : '—'], ['Mercado', esc(c.dex || c.origen || '—')],
  ];
  const enlaceX = c.x && https(c.x.enlace);
  const x = c.x
    ? `<p><span class="tono ${tono(c.x)}">${TONO[tono(c.x)]}</span> · ${esc(c.x.resumen)}</p>${enlaceX ? `<p class="nota"><a class="lnk-in" href="${esc(enlaceX)}" target="_blank" rel="noopener noreferrer">Ver la conversación en X</a></p>` : ''}`
    : '<p class="t3">La última revisión de X no la mencionó.</p>';
  const veredicto = c.minima
    ? `<p class="t2">Todavía no hay datos de mercado de esta moneda: el monitor solo la vio en X. Revisa el contrato antes de nada.</p>`
    : `<div class="veredicto">${senal(c)}<span class="num">${Number(c.puntuacion) || 0}/100</span></div>
      <p class="nota cerca">${SENAL_FRASE[c.senal] || ''} Mide impulso, presión compradora, actividad real, holders, liquidez, contrato y lo que se dice en X. No es una garantía.</p>`;
  const sub = [esc(c.nombre), c.edad_horas != null ? edad(c.edad_horas) + ' de vida' : '', c.precio != null ? `<span class="num">$${precio(c.precio)}</span>` : '']
    .filter(Boolean).join(' · ');

  $('#f-id').innerHTML = `${c.minima ? `<span class="logo" aria-hidden="true">${esc(String(c.simbolo).slice(0, 2).toUpperCase())}</span>` : logo(c)}
    <div class="f-nom"><h3 id="f-titulo">${esc(c.simbolo)}</h3><div class="t3">${sub}</div></div>`;
  $('#f-cuerpo').innerHTML = `
    <div class="f-sec"><h4>¿Vale la pena?</h4>${veredicto}</div>
    <div class="f-sec"><h4>Si hubieras metido</h4>
      <div class="montos" role="group" aria-label="Monto">${[50, 100, 500, 1000].map((v) => `<button type="button" data-monto="${v}" aria-pressed="${v === m}">$${v}</button>`).join('')}
        <label class="campo"><span>Otro</span><input id="f-monto" type="number" min="1" step="1" inputmode="decimal" value="${m}" aria-label="Otro monto en dólares"></label>
        <span class="t3">comisiones de ${PLAT[prefs.plataforma]} incluidas</span></div>
      <div class="res4">${res('Hace 5 min', c.cambio_m5, 1 / 12)}${res('Hace 1 h', c.cambio_h1, 1)}${res('Hace 6 h', c.cambio_h6, 6)}${res('Hace 24 h', c.cambio_24h, 24)}</div></div>
    <div class="f-sec"><h4>Probabilidades</h4>${probabilidades(c, m, detalle)}
      <div class="rango"><input id="f-mov" type="range" min="-90" max="500" step="5" value="${mov}" aria-label="Movimiento del precio" aria-describedby="f-mov-texto"><span id="f-mov-texto">${textoMov(c, m, mov)}</span></div></div>
    <div class="f-sec"><h4>Últimas 24 horas</h4>${detalle ? grafico(d.velas) : '<p class="t3">Cargando…</p>'}</div>
    <div class="f-sec"><h4>Por qué</h4>${(c.motivos || []).length ? `<ul class="lista">${c.motivos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="t3">Nada destacable a favor.</p>'}
      <h4 class="sig">Riesgos</h4>${(c.riesgos || []).length ? `<ul class="lista">${c.riesgos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="t3">Sin riesgos destacados en los datos; una memecoin siempre puede caer a cero.</p>'}</div>
    <div class="f-sec"><h4>Datos</h4><div class="grid2">${datos.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>
      ${c.contrato ? `<div class="contrato"><code title="${esc(c.contrato)}">${esc(c.contrato)}</code><button type="button" class="btn" data-copiar="${esc(c.contrato)}">Copiar contrato</button></div>
        <p class="nota">El contrato es la dirección única de la moneda. Pégalo en el buscador de Pump.fun o FOMO para encontrar la exacta: hay muchas copias con el mismo nombre.</p>` : ''}</div>
    <div class="f-sec"><h4>En X</h4>${x}</div>
    <div class="f-sec"><div class="botones">
      ${sol ? `<a class="btn pri" target="_blank" rel="noopener noreferrer" href="https://pump.fun/coin/${ca}">Abrir en Pump.fun</a><a class="btn" target="_blank" rel="noopener noreferrer" href="https://fomo.family/tokens/solana/${ca}">Abrir en FOMO</a>` : ''}
      <a class="btn" target="_blank" rel="noopener noreferrer" href="https://x.com/search?q=${encodeURIComponent('$' + (c.simbolo || ''))}&amp;f=live">Buscar en X</a></div></div>`;
  devolverFoco(foco);
}

async function abrirFicha(k) {
  let c = porClave.get(k);
  // Enlace directo a un contrato que ya no está en la lista: ficha mínima con lo que dé el detalle.
  if (!c && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(k)) { c = fichaMinima(k); porClave.set(k, c); }
  if (!c) return;
  ficha = { k, c, monto: prefs.monto, mov: 50, detalle: null };
  pintarFicha();
  const dlg = $('#ficha');
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  const hash = '#ficha=' + encodeURIComponent(k);
  if (location.hash !== hash) history.replaceState(null, '', hash);
  if (!c.contrato || c.red !== 'solana') { ficha.detalle = {}; pintarFicha(); return; }
  const g = detalles.get(c.contrato);
  if (g && Date.now() - g.t < 120000) { ficha.detalle = g.datos; pintarFicha(); return; }
  let datos = {};
  try {
    const r = await fetch(`/api/moneda?contrato=${encodeURIComponent(c.contrato)}&pool=${encodeURIComponent(c.pool || '')}`, { cache: 'no-store' });
    if (r.ok) datos = await r.json();
  } catch (e) { /* sin detalle: la ficha muestra lo que hay */ }
  if (!datos || typeof datos !== 'object') datos = {};
  detalles.set(c.contrato, { t: Date.now(), datos });
  if (ficha && ficha.k === k) { ficha.detalle = datos; pintarFicha(); }
}

function cerrarFicha() {
  const dlg = $('#ficha');
  if (dlg.open) dlg.close(); // el evento «close» hace el resto
}

$('#ficha').addEventListener('close', () => {
  ficha = null;
  if (location.hash.startsWith('#ficha=')) history.replaceState(null, '', location.pathname + location.search);
});

// Safari aún no entiende closedby="any": tocar fuera de la ficha también la cierra.
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const dlg = $('#ficha');
  const fuera = (e) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pulsoFuera = false;
  dlg.addEventListener('pointerdown', (e) => { pulsoFuera = fuera(e); });
  dlg.addEventListener('pointerup', (e) => { if (pulsoFuera && fuera(e)) dlg.close(); });
}

/* ---------- Datos y eventos ---------- */
function abrirDesdeHash() {
  const enlace = location.hash.match(/^#ficha=(.+)$/);
  if (!enlace || !estado) return;
  let k = enlace[1];
  try { k = decodeURIComponent(k); } catch (e) { /* hash mal formado: se usa tal cual */ }
  if (!ficha || ficha.k !== k) abrirFicha(k);
}

async function cargar() {
  let datos = null, copia = false;
  try {
    const r = await fetch('/api/estado', { cache: 'no-store' });
    if (r.ok) { datos = await r.json(); copia = r.headers.get('X-Radar-Copia') === '1'; }
  } catch (e) { /* sin conexión */ }
  fallos = datos && datos.generado ? 0 : fallos + 1;
  if (datos && datos.generado) {
    const cambio = !estado || datos.generado !== estado.generado || copia !== enCopia;
    estado = datos;
    enCopia = copia;
    if (!copia) ultimoOk = Date.now();
    if (cambio) {
      try { pintar(); } catch (e) { console.error('Error al pintar el panel', e); }
    }
    if (!hashAtendido) { hashAtendido = true; abrirDesdeHash(); }
  } else if (!estado) {
    pintarSinDatos();
  }
  const caido = !datos || copia;
  $('#conexion').textContent = !caido ? '' : estado
    ? 'Sin conexión con el monitor: lo que ves es lo último guardado. Ábrelo con iniciar-monitor.bat.'
    : 'Sin conexión con el monitor. Ábrelo con iniciar-monitor.bat.';
  $('#conexion').classList.toggle('on', caido);
  reloj();
}

let tic = 0;
let fallos = 0;
function reloj() {
  const est = $('#estado');
  est.classList.toggle('cargando', !estado && !fallos);
  if (!estado) {
    est.classList.toggle('caido', fallos > 0);
    $('#hace').innerHTML = `<span class="e-txt">${fallos ? 'sin conexión' : 'conectando'}</span>`;
  } else {
    const s = Math.max(0, Math.round(Date.now() / 1000 - estado.generado));
    const sinConexion = enCopia || Date.now() - ultimoOk > 30000;
    est.classList.toggle('caido', sinConexion);
    $('#hace').innerHTML = sinConexion
      ? '<span class="e-txt">sin conexión</span>'
      : `<span class="e-txt">en vivo</span><span class="e-seg num"> · ${s < 60 ? s + ' s' : Math.round(s / 60) + ' min'}</span>`;
  }
  // Las horas relativas («hace 12 min») se recalculan cada 15 s.
  if (tic++ % 15 === 0) {
    for (const el of $$('[data-t]')) el.textContent = haceMs(Number(el.dataset.t));
    for (const el of $$('[data-viejo]')) el.classList.toggle('viejo', Date.now() - Number(el.dataset.viejo) > 90 * 60000);
  }
}

const inputMonto = $('#monto');
inputMonto.value = prefs.monto;
inputMonto.addEventListener('input', () => {
  const v = Number(inputMonto.value);
  if (v > 0) { prefs.monto = v; guardar(); pintar(); }
});
inputMonto.addEventListener('change', () => { if (!(Number(inputMonto.value) > 0)) inputMonto.value = prefs.monto; });

// Selectores de dos o tres botones (plataforma y apalancamiento). El de apalancamiento está dos veces:
// en la cabecera y, en el teléfono, dentro de la sección TTWO.
const SEGMENTOS = [['#plataforma', 'plataforma', false], ['#apal', 'apal', true], ['#apal-ttwo', 'apal', true]];
function marcarSegmentos() {
  for (const [sel, nombre] of SEGMENTOS) {
    for (const b of $$('button', $(sel))) b.setAttribute('aria-pressed', String(String(prefs[nombre]) === b.dataset.v));
  }
}
for (const [sel, nombre, numero] of SEGMENTOS) {
  $(sel).addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-v]');
    if (!b) return;
    prefs[nombre] = numero ? Number(b.dataset.v) : b.dataset.v;
    guardar();
    marcarSegmentos();
    pintar();
    if (ficha) pintarFicha();
  });
}
marcarSegmentos();

$('#ver-todas').addEventListener('click', () => {
  tablaCompleta = true;
  $('#tabla-caja').classList.add('todas');
  $('#ver-todas').hidden = true;
  const siguiente = $(`#tabla tbody tr[data-k]:nth-child(${FILAS_MOVIL + 1}) .link-ficha`);
  if (siguiente) siguiente.focus();
});

document.addEventListener('click', async (ev) => {
  const t = ev.target;
  const filtro = t.closest('[data-filtro]');
  if (filtro) { prefs.filtro = filtro.dataset.filtro; tablaCompleta = false; guardar(); pintar(); return; }
  const mas = t.closest('[data-mas]');
  if (mas) {
    const cont = $('#' + mas.dataset.mas);
    abiertas.add(mas.dataset.mas);
    cont.classList.add('abierta');
    const siguiente = cont.children[LIMITE_MOVIL[mas.dataset.mas]];
    mas.remove();
    // El foco pasa a la primera fila que estaba escondida (o a algo enfocable dentro de ella).
    const destino = siguiente && (siguiente.matches('a, button, [tabindex]') ? siguiente : siguiente.querySelector('a, button, [tabindex]'));
    if (destino) destino.focus({ preventScroll: true });
    return;
  }
  const tema = t.closest('[data-tema]');
  if (tema) {
    prefs.tema = tema.dataset.tema;
    guardar();
    const foco = recordarFoco();
    pintarX();
    devolverFoco(foco);
    return;
  }
  const copiar = t.closest('[data-copiar]');
  if (copiar) {
    try { await navigator.clipboard.writeText(copiar.dataset.copiar); copiar.textContent = 'Copiado'; }
    catch (e) { copiar.textContent = 'Cópialo a mano'; }
    return;
  }
  const monto = t.closest('[data-monto]');
  if (monto && ficha) { ficha.monto = Number(monto.dataset.monto); pintarFicha(); return; }
  if (t.closest('[data-cerrar]')) { cerrarFicha(); return; }
  if (t.closest('#ficha') || t.closest('a, input, label')) return;
  const el = t.closest('[data-k]');
  if (el) abrirFicha(el.dataset.k);
});

document.addEventListener('keydown', (ev) => {
  // Las tarjetas y filas con role="button" se abren con Intro o espacio, como un botón.
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('[role="button"][data-k]')) {
    ev.preventDefault();
    abrirFicha(ev.target.dataset.k);
  }
});

document.addEventListener('input', (ev) => {
  if (!ficha) return;
  if (ev.target.id === 'f-monto') {
    const v = Number(ev.target.value);
    if (!(v > 0)) return;
    ficha.monto = v;
    const pos = ev.target.selectionStart;
    pintarFicha();
    const nuevo = $('#f-monto');
    nuevo.focus();
    try { nuevo.setSelectionRange(pos, pos); } catch (e) { /* los campos numéricos no siempre lo permiten */ }
  } else if (ev.target.id === 'f-mov') {
    ficha.mov = Number(ev.target.value);
    $('#f-mov-texto').innerHTML = textoMov(ficha.c, ficha.monto, ficha.mov);
  }
});

window.addEventListener('hashchange', abrirDesdeHash);

// Si el logo de una moneda no carga, se cambia por sus iniciales.
document.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('logo')) return;
  const span = document.createElement('span');
  span.className = 'logo';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = img.dataset.ini || '?';
  img.replaceWith(span);
}, true);

// PWA: la interfaz se pide siempre a la red; el service worker solo la guarda para abrir sin conexión.
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => { /* sin service worker: la web funciona igual */ });
  });
}

cargar();
setInterval(cargar, 10000);
setInterval(reloj, 1000);
