// Reloj de las funciones (segundos epoch, como Date.now()/1000) y espera. Todo lo que mide el tiempo en lib/ pasa
// por aquí: así las pruebas de carga y de Shield (P33 y P37) pueden simular horas en segundos.

const RELOJ_REAL = () => Date.now() / 1000;
const DORMIR_REAL = (ms) => new Promise((resolver) => setTimeout(resolver, Math.max(0, ms)));

let fuente = RELOJ_REAL;
let dormirFn = DORMIR_REAL;

/** La hora actual en segundos epoch. */
export const ahora = () => fuente();

/** Espera `ms` milisegundos (con el reloj simulado, lo que diga la prueba). */
export const dormir = (ms) => dormirFn(ms);

/** Cambia el reloj y la espera (solo las pruebas). Sin argumentos, vuelve al reloj real. */
export function fijarReloj({ ahora: nuevo = null, dormir: espera = null } = {}) {
  fuente = typeof nuevo === 'function' ? nuevo : RELOJ_REAL;
  dormirFn = typeof espera === 'function' ? espera : DORMIR_REAL;
}
