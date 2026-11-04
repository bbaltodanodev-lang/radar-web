// GET /api/estado: monedas, mercado y fuentes. La CDN de Vercel lo guarda 30 s y, mientras se renueva,
// sirve la copia anterior: las fuentes se consultan igual entren 1 o 1000 visitas.
import { construirEstado } from '../lib/estado.js';

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    try {
      return Response.json(await construirEstado(), {
        headers: {
          'Cache-Control': 'public, max-age=0, must-revalidate',
          'Vercel-CDN-Cache-Control': 'max-age=30, stale-while-revalidate=300',
        },
      });
    } catch (e) {
      console.error('No se pudo armar el estado', e);
      return Response.json({ error: 'sin datos' }, { status: 503, headers: { 'Cache-Control': 'no-cache' } });
    }
  },
};
