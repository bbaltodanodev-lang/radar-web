// GET /api/moneda?contrato=…&pool=…: holders, permisos y precio por hora de una moneda (la ficha).
// Cada moneda se guarda 2 minutos; además, cada instancia arma como mucho 30 fichas nuevas por minuto
// para no agotar el límite de GeckoTerminal.
import { detalleMoneda } from '../lib/fuentes.js';

const POR_MINUTO = 30;
let ventana = 0, armadas = 0;

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const minuto = Math.floor(Date.now() / 60000);
    if (minuto !== ventana) { ventana = minuto; armadas = 0; }
    if (++armadas > POR_MINUTO) {
      return Response.json({ error: 'demasiadas fichas seguidas, prueba en un minuto' }, { status: 429, headers: { 'Retry-After': '60' } });
    }
    const url = new URL(request.url);
    const contrato = url.searchParams.get('contrato') || '';
    let detalle;
    try {
      detalle = await detalleMoneda(contrato, url.searchParams.get('pool') || '');
    } catch (e) {
      // La ficha se abre igual, con lo que ya trae la lista; no se guarda en la CDN.
      return Response.json({ contrato, sin_datos: true }, { headers: { 'Cache-Control': 'no-cache' } });
    }
    if (detalle.error) return Response.json(detalle, { status: 400, headers: { 'Cache-Control': 'public, max-age=300' } });
    return Response.json(detalle, {
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Vercel-CDN-Cache-Control': 'max-age=120, stale-while-revalidate=600',
      },
    });
  },
};
