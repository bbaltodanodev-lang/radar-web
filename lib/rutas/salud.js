// GET /api/salud (§2.13): datos de la instancia que responde (versión, invocaciones por ruta, fuentes y memo).
// CDN: max-age=10. pc.configurado solo dice si la fase 2 tiene sus variables; nunca si el PC está en línea ni desde
// cuándo (§10.3). En producción sin JUP_API_KEY (D21), fuentes.jup lleva un aviso (N2 de la revisión).
import { limitador } from '../limites.js';
import { clavesMemo } from '../memo.js';
import { pcConfigurado } from '../pc.js';
import { conClaveJupiter } from '../red.js';
import { INSTANCIA, resumenFuente } from '../registro.js';
import { CDN, entrada, json } from '../respuesta.js';
import { ahora } from '../reloj.js';
import { versionActual } from '../version.js';
import { ESQUEMAS } from '../../web/nucleo/validar.js';

const FUENTES = ['jup', 'dex', 'gt', 'bin', 'cg', 'yahoo'];
export const AVISO_SIN_CLAVE = 'falta JUP_API_KEY: con 4 llamadas cada 10 s, en respaldo la venta casi nunca se comprueba';

export async function responder(request, url) {
  const e = entrada(request, url, ESQUEMAS.salud);
  if (e.respuesta) return e.respuesta;
  const t = ahora();
  const fuentes = {};
  for (const f of FUENTES) {
    const s = resumenFuente(f, t), l = limitador(f).resumen(t);
    fuentes[f] = { llamadas_min: s.llamadas_min, r429_10min: s.r429_10min, pausa_s: l.pausa_s, ultimo_ok: s.ultimo_ok };
    if (f === 'jup') {
      fuentes[f].base = conClaveJupiter() ? 'api' : 'lite-api';
      if (!conClaveJupiter() && process.env.VERCEL_ENV === 'production') fuentes[f].aviso = AVISO_SIN_CLAVE;
    }
  }
  const { version, serie } = versionActual();
  return json({
    v: 1, version, serie, funcion: 'radar', region: process.env.VERCEL_REGION || null,
    instancia: { id: INSTANCIA.id, desde: Math.round(INSTANCIA.desde * 10) / 10, invocaciones: INSTANCIA.invocaciones,
      por_ruta: { ...INSTANCIA.por_ruta } },
    fuentes,
    memo: { claves: clavesMemo() },
    pc: { configurado: pcConfigurado() },
  }, { request, cdn: CDN.salud });
}
