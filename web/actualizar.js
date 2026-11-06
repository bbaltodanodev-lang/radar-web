// Radar Pro · actualizar.js (§7.3 y §7.6 de diseno/spec-radar-pro.md).
//
// La lógica de «la PWA siempre al día» y de la instalación, sin DOM ni red, para probarla sin navegador (P34,
// pruebas/ui/actualizar.test.mjs). app.js la usa con el service worker, sessionStorage y caches de verdad.
//
// - Funciones puras: debeInterrumpir, debeRecargar, actualizacionSilenciosa, versionDeMeta, avisoInstalar y
//   esSafariIos.
// - Actualizador: el flujo completo con sus efectos inyectados (sesión, recarga, avisos, mensajes al SW), para que
//   las pruebas puedan contar las recargas.
//
// Reglas (D20): las versiones se comparan por su SERIE (un número que crece con cada build), nunca por el hash de
// VERSION como texto. El interruptor recarga como mucho una vez por sesión y un SW nuevo provoca como mucho una
// recarga por versión: así nunca hay bucles.

export const CLAVE_INTERRUPTOR = 'radar.interruptor';   // sessionStorage: minima_serie que ya forzó una recarga
export const CLAVE_RECARGADO = 'radar.recargado';       // sessionStorage: VERSION del SW que ya provocó la recarga
export const CLAVE_ACTUALIZADO = 'radar.actualizado';   // sessionStorage: «Radar se actualizó» tras recargar
export const CLAVE_VISITA = 'radar.visita';             // sessionStorage: esta sesión ya contó su visita (§7.6)
export const RECIEN_ABIERTA_MS = 10000;
export const SIN_TOCAR_MS = 60000;
export const BUSCAR_SW_MS = 30 * 60000;
export const AVISO_ACTUALIZADO_MS = 3000;
export const VISITAS_AVISO_INSTALAR = 3;
const RE_VERSION = /^radar-(?:[0-9a-f]{10}|dev)$/;

/** Una serie válida (entero ≥ 0, número o texto de cifras) o null. Nunca se compara un hash. */
export function serieDe(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v === 'string' && /^\d{1,15}$/.test(v.trim())) return Number(v.trim());
  return null;
}

/** La versión propia de la página, de <meta name="radar-version" content="radar-…" data-serie="…">. */
export function versionDeMeta(contenido, dataSerie) {
  const version = typeof contenido === 'string' && RE_VERSION.test(contenido.trim()) ? contenido.trim() : null;
  return { version, serie: serieDe(dataSerie) };
}

/** §7.3 paso 1. 'recargar' (el interruptor: una vez por sesión), 'avisar' (ya se recargó en esta sesión y la serie
 *  sigue siendo menor: «cierra y vuelve a abrir Radar») o 'nada'. `sesion` es sessionStorage['radar.interruptor']. */
export function debeInterrumpir({ serie, minima_serie: minima, sesion = null } = {}) {
  const s = serieDe(serie);
  const m = serieDe(minima);
  if (s === null || m === null || s >= m) return 'nada';
  return sesion === null || sesion === undefined || sesion === '' ? 'recargar' : 'avisar';
}

/** §7.3 paso 4 (controllerchange). Con la VERSION del SW nuevo y la de la página, se recarga solo si son distintas
 *  (la página ya es la nueva: nada que cambiar, también en la primera visita y en un despliegue que no cambia la
 *  interfaz) y si esa versión todavía no provocó una recarga en la sesión; da igual que antes hubiera o no un SW al
 *  mando (la primera visita, Ctrl+Mayús+R o una recarga del interruptor también se ponen al día). Sin la VERSION del
 *  SW nuevo (no respondió) o la de la página, la regla de antes: solo si antes había un SW al mando, y con la clave
 *  «?», también una sola vez. */
export function debeRecargar({ habiaControlador = true, nueva = null, recargado = null, propia = null } = {}) {
  const v = typeof nueva === 'string' && RE_VERSION.test(nueva) ? nueva : null;
  const p = typeof propia === 'string' && RE_VERSION.test(propia) ? propia : null;
  if (v && p) return v !== p && v !== recargado;
  if (!habiaControlador) return false;
  return (typeof nueva === 'string' && nueva ? nueva : '?') !== recargado;
}

/** «Buscar actualización» (Ajustes): la serie de version.json frente a la de la página. Sin datos, sin conexión. */
export function textoBuscar(serieNube, seriePropia) {
  const n = serieDe(serieNube);
  const p = serieDe(seriePropia);
  if (n === null) return 'Sin conexión: se busca la próxima vez';
  if (p === null) return 'Ya tienes la última versión, o se está instalando';
  return n > p ? 'Hay una versión nueva: se está instalando' : 'Ya tienes la última versión';
}

/** §7.6: una visita por sesión de la pestaña. Una recarga (la de una actualización, la del interruptor o una a mano)
 *  no cuenta otra vez: así «Instalar Radar» sale de verdad desde la 3.ª vez que se abre. `marca` es
 *  sessionStorage['radar.visita']. */
export function cuentaVisita({ visitas = 0, marca = null } = {}) {
  const v = Number.isInteger(visitas) && visitas >= 0 ? visitas : 0;
  return marca === null || marca === undefined || marca === '' ? Math.min(1000, v + 1) : v;
}

/** §7.3 paso 3: con un SW en espera, ¿se cambia sin preguntar? Sí con la página oculta, recién abierta (< 10 s) y sin
 *  tocar, o sin ficha ni diálogo abiertos y sin tocar nada en 60 s. Si no, aviso «Nueva versión · Actualizar». */
export function actualizacionSilenciosa({ oculta = false, msAbierta = Infinity, tocada = true, msSinTocar = 0,
  fichaAbierta = false, dialogoAbierto = false } = {}) {
  if (oculta) return true;
  if (msAbierta < RECIEN_ABIERTA_MS && !tocada) return true;
  return !fichaAbierta && !dialogoAbierto && msSinTocar >= SIN_TOCAR_MS;
}

/** §7.6: el aviso «Instalar Radar» sale una sola vez, desde la 3.ª visita y solo si el navegador lo ofrece. */
export function avisoInstalar({ visitas = 0, avisado = false, hayPrompt = false, instalada = false } = {}) {
  return hayPrompt && !instalada && !avisado && visitas >= VISITAS_AVISO_INSTALAR;
}

/** Safari de iOS (o de iPadOS, que se presenta como Mac con pantalla táctil), donde no hay aviso automático. */
export function esSafariIos({ ua = '', toques = 0, standalone = false } = {}) {
  if (standalone) return false;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && toques > 1);
  return ios && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}

/** El flujo de §7.3 con sus efectos inyectados. entorno:
 *  {version, serie, sesion: {get(k), set(k, v), del(k)}, recargar(), borrarTodo() → Promise, avisar(tipo, accion?),
 *   ahoraMs(), pagina() → {oculta, tocada, msSinTocar, fichaAbierta, dialogoAbierto}}.
 *  avisar recibe 'nueva' (con la acción del botón «Actualizar»), 'cerrar' o 'actualizado'. */
export class Actualizador {
  constructor(entorno = {}) {
    this.e = entorno;
    this.t0 = this.ahora();
    this.esperando = null;
    this.avisadoNueva = null;
    this.avisadoCerrar = false;
    this.recargando = false;
    this.pedido = false;           // esta página mandó SKIP_WAITING (el cambio de SW lo pidió ella)
    this.cambioPendiente = null;   // otra pestaña cambió el SW mientras esta se usaba: la VERSION nueva (o «?»)
  }

  ahora() {
    try { return Number(this.e.ahoraMs?.()) || Date.now(); } catch { return Date.now(); }
  }

  leer(k) {
    try { return this.e.sesion?.get(k) ?? null; } catch { return null; }
  }

  poner(k, v) {
    try { this.e.sesion?.set(k, v); } catch { /* sin almacenamiento: se pierde la marca, nunca se repite en bucle */ }
  }

  quitar(k) {
    try { this.e.sesion?.del(k); } catch { /* nada */ }
  }

  recargar() {
    if (this.recargando) return false;
    this.recargando = true;
    try { this.e.recargar?.(); } catch { /* nada */ }
    return true;
  }

  /** Al cargar la página: true si viene de una recarga por actualización (se muestra «Radar se actualizó»). */
  alCargar() {
    if (this.leer(CLAVE_ACTUALIZADO) !== '1') return false;
    this.quitar(CLAVE_ACTUALIZADO);
    try { this.e.avisar?.('actualizado'); } catch { /* nada */ }
    return true;
  }

  /** Con cada version.json leído (al abrir, cada 10 min, al volver). → 'recargar', 'avisar' o 'nada'. */
  async alVersionJson(datos) {
    if (this.recargando) return 'nada';   // ya se está recargando: ni otra recarga ni el aviso
    const minima = datos && typeof datos === 'object' ? datos.minima_serie : null;
    const r = debeInterrumpir({ serie: this.e.serie, minima_serie: minima, sesion: this.leer(CLAVE_INTERRUPTOR) });
    if (r === 'recargar') {
      this.poner(CLAVE_INTERRUPTOR, String(serieDe(minima)));
      // Sin sessionStorage (modo privado estricto, almacenamiento bloqueado) la marca no se guarda y cada carga
      // volvería a recargar: entonces nunca se recarga y se avisa «cierra y vuelve a abrir Radar».
      if (this.leer(CLAVE_INTERRUPTOR) !== String(serieDe(minima))) {
        if (!this.avisadoCerrar) {
          this.avisadoCerrar = true;
          try { this.e.avisar?.('cerrar'); } catch { /* nada */ }
        }
        return 'avisar';
      }
      this.poner(CLAVE_ACTUALIZADO, '1');
      try { await this.e.borrarTodo?.(); } catch { /* se recarga igual: la red trae la versión nueva */ }
      this.recargar();
    } else if (r === 'avisar' && !this.avisadoCerrar) {
      this.avisadoCerrar = true;
      try { this.e.avisar?.('cerrar'); } catch { /* nada */ }
    }
    return r;
  }

  /** Un SW nuevo quedó en espera, con su VERSION si respondió. → 'misma' (trae la versión que ya tiene la página: se
   *  le manda SKIP_WAITING sin aviso y sin recarga), 'silenciosa' (SKIP_WAITING), 'aviso' o null (ya visto). La
   *  página puede ser ya la nueva con el SW viejo al mando (la interfaz se pide primero a la red): entonces no hay
   *  nada que ofrecer, ni tras un despliegue que no cambia la interfaz (misma VERSION, otra serie). */
  alEnEspera(sw, version = null) {
    if (!sw) return null;
    if (this.esperando === sw && this.avisadoNueva === sw) return null;
    if (typeof version === 'string' && RE_VERSION.test(version) && version === this.e.version) {
      if (this.esperando === sw) this.esperando = null;
      try { sw.postMessage({ tipo: 'SKIP_WAITING' }); } catch { /* el SW ya no está: no pasa nada */ }
      return 'misma';
    }
    this.esperando = sw;
    if (this.silenciosa()) {
      this.aplicar(sw);
      return 'silenciosa';
    }
    if (this.avisadoNueva !== sw) {
      this.avisadoNueva = sw;
      try { this.e.avisar?.('nueva', () => this.pulsarActualizar(sw)); } catch { /* nada */ }
    }
    return 'aviso';
  }

  /** El botón «Actualizar»: si otra pestaña ya cambió el SW, recarga; si no, manda SKIP_WAITING (y recarga después,
   *  con el controllerchange). */
  pulsarActualizar(sw) {
    if (this.cambioPendiente) return this.recargarVersion(this.cambioPendiente);
    if (sw) this.aplicar(sw);
    return false;
  }

  /** Vuelve a mirar si el SW en espera (o el cambio que hizo otra pestaña) ya se puede aplicar sin preguntar: al
   *  ocultarse la página, por ejemplo. */
  revisar() {
    if (this.recargando || (!this.esperando && !this.cambioPendiente)) return false;
    if (!this.silenciosa()) return false;
    if (this.cambioPendiente) return this.recargarVersion(this.cambioPendiente);
    this.aplicar(this.esperando);
    return true;
  }

  silenciosa() {
    let p = {};
    try { p = this.e.pagina?.() || {}; } catch { p = {}; }
    return actualizacionSilenciosa({ ...p, msAbierta: this.ahora() - this.t0 });
  }

  aplicar(sw) {
    this.pedido = true;
    this.poner(CLAVE_ACTUALIZADO, '1');
    try { sw.postMessage({ tipo: 'SKIP_WAITING' }); } catch { /* el SW ya no está: no pasa nada */ }
    if (this.esperando === sw) this.esperando = null;
  }

  recargarVersion(nueva) {
    this.poner(CLAVE_RECARGADO, typeof nueva === 'string' && nueva ? nueva : '?');
    this.poner(CLAVE_ACTUALIZADO, '1');
    return this.recargar();
  }

  /** controllerchange: recarga una sola vez por versión nueva (debeRecargar). Si el cambio no lo pidió esta página
   *  (lo pidió otra pestaña, oculta) y esta se está usando, no recarga de golpe: avisa «Nueva versión · Actualizar»
   *  (los módulos ya están cargados y la página sigue funcionando) y recarga al tocar o cuando deje de usarse.
   *  → true si recargó. */
  alCambioControlador({ habiaControlador = true, nueva = null } = {}) {
    const recargado = this.leer(CLAVE_RECARGADO);
    if (!debeRecargar({ habiaControlador, nueva, recargado, propia: this.e.version })) return false;
    if (this.pedido || this.silenciosa()) return this.recargarVersion(nueva);
    const clave = typeof nueva === 'string' && nueva ? nueva : '?';
    if (this.cambioPendiente !== clave) {
      this.cambioPendiente = clave;
      // Si ya se ve «Nueva versión» (del SW que estaba en espera), su botón ya recarga (pulsarActualizar).
      if (!this.avisadoNueva) {
        this.avisadoNueva = true;
        try { this.e.avisar?.('nueva', () => this.pulsarActualizar(null)); } catch { /* nada */ }
      }
    }
    return false;
  }
}
