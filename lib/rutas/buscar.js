// GET /api/buscar?q= (§2.10): búsqueda por ticker o nombre en Jupiter (P6, memo de 60 s), como mucho 20 resultados y
// sin xStocks. CDN: max-age=60, stale-while-revalidate=300. Si Jupiter no responde: 503 (no se cachea).
import { esXstock } from '../fuentes.js';
import * as jupiter from '../jupiter.js';
import { urlLogo } from '../logos.js';
import { CDN, entrada, json, sinDatos } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { limpiar } from '../../web/nucleo/ent.js';
import { ESQUEMAS, numero, redondeo } from '../../web/nucleo/validar.js';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.buscar);
  if (e.respuesta) return e.respuesta;
  const q = e.valores.q;
  let tokens;
  try {
    tokens = await jupiter.buscarTexto(q, { presupuesto: { hasta: ahora() + 5 } });
  } catch (err) {
    return sinDatos(request, err && err.limite ? err.reintento_s : 20);
  }
  const resultados = tokens.filter((t) => t && typeof t.id === 'string' && !esXstock(t)).slice(0, 20).map((t) => {
    const simbolo = limpiar(t.symbol, 20) || '?';
    return {
      simbolo,
      nombre: limpiar(t.name, 40),
      contrato: t.id,
      icono: urlLogo(t.icon, simbolo, t.id),
      mcap: redondeo(numero(t.mcap) ?? numero(t.fdv), 0),
      liquidez: redondeo(numero(t.liquidity), 0),
      launchpad: typeof t.launchpad === 'string' ? t.launchpad : null,
      verificado: t.isVerified === true,
    };
  });
  return json({ v: 1, q, resultados }, { request, cdn: CDN.buscar });
}
