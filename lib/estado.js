// El JSON que pinta Radar (/api/estado): mismo formato que el del monitor, sin datos privados
// (ni la revisión de X, ni alertas, ni posiciones, ni monedas vigiladas).
import { estadoFuentes, leerCoingecko, leerJupiter, leerMercado, leerRadarGta, leerTendencias, leerTopsPump } from './fuentes.js';
import { urlLogo } from './logos.js';
import { liquidezCreible, narrativa, puntuar } from './puntuar.js';
import { ahora } from './util.js';

// Fechas públicas de la cinta y de la sección TTWO. Las pasadas no se muestran.
export const FECHAS = { resultados_ttwo: '2026-11-09', lanzamiento_gta6: '2026-11-19' };

// Datos de Jupiter que se copian a una moneda que llegó por otra fuente.
const CAMPOS_JUPITER = ['icono', 'organico', 'organico_nivel', 'holders', 'holders_cambio_h1', 'holders_cambio_24h',
  'top_holders_pct', 'mint_libre', 'freeze_libre', 'verificado', 'compras_vol_h1', 'ventas_vol_h1', 'traders_h1'];
// Lo que usa la web de cada moneda, con los decimales que hacen falta (null = sin redondear).
const CAMPOS_WEB = {
  simbolo: null, nombre: null, contrato: null, red: null, pool: null, icono: null, dex: null, origen: null, tema: null,
  precio: null, liquidez: 0, mcap: 0, volumen_h1: 0, volumen_24h: 0,
  cambio_m5: 2, cambio_h1: 2, cambio_h6: 2, cambio_24h: 2,
  compradores_h1: null, vendedores_h1: null, organico: 1, holders: null, holders_cambio_h1: 2, top_holders_pct: 2,
  mint_libre: null, freeze_libre: null, edad_horas: 3, explota: null, top_pump: null,
  puntuacion: null, senal: null, motivos: null, riesgos: null,
};
const MAXIMO = 80;

function paraWeb(c) {
  const fila = {};
  for (const [campo, decimales] of Object.entries(CAMPOS_WEB)) {
    const v = campo === 'icono' ? urlLogo(c.icono, c.simbolo) : c[campo];
    if (v === undefined || v === '') continue;
    fila[campo] = decimales != null && typeof v === 'number' ? Number(v.toFixed(decimales)) : v;
  }
  return fila;
}

function fechasProximas() {
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
  return Object.fromEntries(Object.entries(FECHAS).filter(([, fecha]) => fecha >= hoy));
}

/** Todas las monedas vistas (tendencias, lo más operado en Pump.fun, Jupiter y radar GTA), puntuadas y ordenadas. */
function candidatos({ tendencias, tops, jup, radar, coingecko }) {
  const todos = new Map();
  const agregar = (c) => {
    const clave = c.contrato || c.simbolo;
    if (clave && !todos.has(clave) && c.precio != null && liquidezCreible(c)) todos.set(clave, c);
  };
  for (const f of tendencias) agregar({ ...f, tema: f.narrativa || '', origen: 'tendencia' });
  for (const f of tops) agregar({ ...f, tema: f.narrativa || '', origen: 'top Pump.fun' });
  for (const j of jup.values()) agregar({ ...j, tema: narrativa(j.nombre, j.simbolo), origen: 'Jupiter', explota: false });
  for (const d of radar) {
    const nombre = d.nombre_token || '';
    agregar({
      simbolo: d.simbolo, nombre, contrato: d.contrato, red: d.red, dex: d.dex, pool: d.pool, icono: d.icono,
      tema: narrativa(nombre, d.simbolo || ''),
      precio: d.precio, liquidez: d.liquidez, mcap: d.mcap || d.fdv,
      volumen_h1: d.volumen_h1, volumen_24h: d.volumen_24h,
      cambio_m5: d.cambio_m5, cambio_h1: d.cambio_h1, cambio_h6: d.cambio_h6, cambio_24h: d.cambio_24h,
      compradores_h1: d.compras_h1, vendedores_h1: d.ventas_h1, compradores_24h: d.compras_24h, vendedores_24h: d.ventas_24h,
      edad_horas: d.edad_horas, boost: d.boost, explota: false, origen: 'radar GTA',
    });
  }
  const buscadas = new Set(coingecko.map((f) => f.simbolo));
  const enTops = new Set(tops.map((f) => f.contrato));
  const lista = [...todos.values()];
  for (const c of lista) {
    const j = jup.get(c.contrato || '');
    if (j && c.origen !== 'Jupiter') {
      for (const campo of CAMPOS_JUPITER) if (j[campo] != null && (c[campo] == null || c[campo] === '')) c[campo] = j[campo];
    }
    puntuar(c, buscadas);
    c.top_pump = enTops.has(c.contrato);
  }
  return lista.sort((a, b) => b.puntuacion - a.puntuacion);
}

export async function construirEstado() {
  const resultados = await Promise.allSettled([leerMercado(), leerTendencias(), leerTopsPump(), leerJupiter(), leerRadarGta(), leerCoingecko()]);
  const [mercado, tendencias, tops, jup, radar, coingecko] = resultados.map((r, i) =>
    (r.status === 'fulfilled' ? r.value : i === 3 ? new Map() : []));
  const lista = candidatos({ tendencias, tops, jup, radar, coingecko });
  return {
    generado: ahora(),
    mercado,
    fechas: fechasProximas(),
    candidatos: lista.slice(0, MAXIMO).map(paraWeb),
    coingecko,
    fuentes: estadoFuentes(),
  };
}
