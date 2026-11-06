// Memo de la instancia (§5.5 de spec-radar-pro.md): una caché en memoria LRU de 500 claves, compartida por todas
// las rutas de api/radar.js (D18). Cada clave tiene su vida (ttl_s) y su promesa compartida: dos peticiones a la vez
// en la misma instancia hacen una sola llamada, como enCache de la primera web pública.
//
// Ante un error se sirve el último valor bueno si tiene viejo_s o menos (30 min por defecto) y no se vuelve a pedir
// hasta pasada la espera: la que diga el error (ErrorLimite.reintento_s: la pausa de la fuente tras un 429 o lo que
// falta para el siguiente hueco del limitador) o espera_error_s (60 s por defecto) con cualquier otro error.
import { anotarMemo } from './registro.js';
import { ahora } from './reloj.js';

export const MAXIMO_CLAVES = 500;

let entradas = new Map();

function tocar(clave, e) {
  entradas.delete(clave);
  entradas.set(clave, e);
}

// Si no cabe otra clave, se van primero las caducadas (ya solo servían de copia ante un error), de la menos usada
// a la más usada; si no basta, las menos usadas. Así una ráfaga de claves de pocos segundos (listas de /api/precios
// distintas, N5 de la revisión) no echa el Shield de las monedas (30 min), que se lee sin tocar su orden.
function hacerSitio() {
  if (entradas.size < MAXIMO_CLAVES) return;
  const t = ahora();
  for (const [clave, e] of entradas) {
    if (!e.promesa && t >= e.hasta) {
      entradas.delete(clave);
      if (entradas.size < MAXIMO_CLAVES) return;
    }
  }
  for (const [clave, e] of entradas) {
    if (!e.promesa) {
      entradas.delete(clave);
      if (entradas.size < MAXIMO_CLAVES) return;
    }
  }
}

/** El valor de `clave` si tiene menos de ttl_s; si no, lo pide con `pedir()` (una sola vez aunque lo pidan varios). */
export function memo(clave, ttl_s, pedir, { viejo_s = 1800, espera_error_s = 60 } = {}) {
  const t = ahora();
  const e = entradas.get(clave);
  if (e) tocar(clave, e);
  if (e && e.promesa) return e.promesa;
  if (e && e.bueno && t < e.hasta) {
    anotarMemo();
    return Promise.resolve(e.valor);
  }
  if (e && t < e.reintentar) {
    if (e.bueno && t - e.t <= viejo_s) {
      anotarMemo();
      return Promise.resolve(e.valor);
    }
    return Promise.reject(e.error);
  }
  const entrada = e || { valor: undefined, t: 0, hasta: 0, bueno: false, reintentar: 0, error: null, promesa: null };
  if (!e) {
    hacerSitio();
    entradas.set(clave, entrada);
  }
  let promesa;
  try {
    promesa = Promise.resolve(pedir());
  } catch (error) {
    promesa = Promise.reject(error);
  }
  entrada.promesa = promesa.then((valor) => {
    const t1 = ahora();
    Object.assign(entrada, { valor, t: t1, hasta: t1 + ttl_s, bueno: true, reintentar: 0, error: null, promesa: null });
    return valor;
  }, (error) => {
    const t1 = ahora();
    const espera = error && Number.isFinite(error.reintento_s) ? error.reintento_s : espera_error_s;
    Object.assign(entrada, { reintentar: t1 + espera, error, promesa: null });
    if (entrada.bueno && t1 - entrada.t <= viejo_s) return entrada.valor;
    throw error;
  });
  return entrada.promesa;
}

/** Lo guardado en `clave` ({valor, t}) si es bueno y tiene max_s o menos; si no, null. No pide nada. */
export function leerMemo(clave, max_s = Infinity) {
  const e = entradas.get(clave);
  if (!e || !e.bueno || ahora() - e.t > max_s) return null;
  return { valor: e.valor, t: e.t };
}

/** Guarda un valor ya obtenido (por ejemplo, el Shield de cada moneda de un lote). */
export function ponerMemo(clave, valor, ttl_s, t = ahora()) {
  let e = entradas.get(clave);
  if (!e) {
    hacerSitio();
    e = { valor: undefined, t: 0, hasta: 0, bueno: false, reintentar: 0, error: null, promesa: null };
  }
  Object.assign(e, { valor, t, hasta: t + ttl_s, bueno: true, reintentar: 0, error: null });
  tocar(clave, e);
}

/** Cuántas claves hay (para /api/salud). */
export const clavesMemo = () => entradas.size;

/** Vacía el memo (solo las pruebas). */
export function reiniciarMemo() {
  entradas = new Map();
}
