// La única función de datos de Radar Pro (D18 y §8.4 de spec-radar-pro.md). Los rewrites de vercel.json mandan
// /api/<ruta> a /api/radar?ruta=<ruta> (con la consulta original) y aquí se llama a lib/rutas/<ruta>.js → responder().
// Así todas las rutas comparten el limitador por fuente (lib/limites.js), el memo (lib/memo.js, también el de Shield)
// y el registro de /api/salud: con un archivo por ruta habría un limitador y un memo por función.
//
// - `ruta` tiene que venir una sola vez y ser de la tabla de §2.1; si no, 400 «parámetro no válido».
// - Cada invocación escribe una línea JSON en el registro con la ruta pública (r: "/api/estado"), los ms, las
//   llamadas a terceros por fuente, los 429, los aciertos del memo y la versión. Nunca IPs, cabeceras ni cuerpos.
// - Más de 120 peticiones por minuto de una misma IP (en esta instancia): 429 con Retry-After (lib/porcliente.js).
// - Si una ruta lanza, 503 «sin datos, reintenta en 20 s» (no se cachea).
import * as buscar from '../lib/rutas/buscar.js';
import * as estado from '../lib/rutas/estado.js';
import * as grandes from '../lib/rutas/grandes.js';
import * as hora from '../lib/rutas/hora.js';
import * as moneda from '../lib/rutas/moneda.js';
import * as pool from '../lib/rutas/pool.js';
import * as precios from '../lib/rutas/precios.js';
import * as salud from '../lib/rutas/salud.js';
import * as seguidas from '../lib/rutas/seguidas.js';
import * as seguir from '../lib/rutas/seguir.js';
import * as velas from '../lib/rutas/velas.js';
import * as venta from '../lib/rutas/venta.js';
import { excedido } from '../lib/porcliente.js';
import { contextoActual, enInvocacion, terminarInvocacion } from '../lib/registro.js';
import { error, sinDatos } from '../lib/respuesta.js';
import { versionActual } from '../lib/version.js';
import { RUTAS } from '../web/nucleo/validar.js';

const MODULOS = Object.freeze({ estado, precios, moneda, pool, velas, seguidas, buscar, venta, grandes, hora, salud, seguir });

export default {
  async fetch(request) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return error(400, 'parámetro no válido', { request });
    }
    const pedidas = url.searchParams.getAll('ruta');
    const ruta = pedidas.length === 1 && RUTAS.includes(pedidas[0]) && MODULOS[pedidas[0]] ? pedidas[0] : null;
    return enInvocacion(ruta ? `/api/${ruta}` : '/api/radar', async () => {
      const contexto = contextoActual();
      let respuesta, fallo = null;
      try {
        const espera = ruta ? excedido(request) : null;
        if (espera !== null) respuesta = error(429, 'demasiadas peticiones, prueba en un minuto', { request, retry: espera });
        else respuesta = ruta ? await MODULOS[ruta].responder(request, url) : error(400, 'parámetro no válido', { request });
      } catch (e) {
        fallo = e && e.message ? e.message : 'error';
        respuesta = sinDatos(request, 20);
      }
      terminarInvocacion(contexto, { err: fallo ?? (respuesta.status >= 500 ? `respondió ${respuesta.status}` : null),
        version: versionActual().version });
      return respuesta;
    });
  },
};
