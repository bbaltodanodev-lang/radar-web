// Enlaces de X, web y Telegram de cada moneda (§4 de spec-radar-pro.md). Lo mismo en la nube y en el navegador.
//
// Solo construye enlaces: Radar nunca lee x.com ni t.me (aquí no hay ninguna petición). Todo lo que sale va
// rotulado «Declarado por el creador · sin verificar» en la interfaz (las grandes, «según CoinGecko · sin
// verificar»).
//
// - normalizarX(valor) → {url, tipo, usuario} | null (perfil, tuit o comunidad, siempre como https://x.com/…);
// - normalizarTelegram(valor) → 'https://t.me/…' | null;  normalizarWeb(valor) → {url, dominio} | null;
// - cashtag(simbolo) → 'GTA6Coin' | null;  buscarX(mint) y buscarCashtag(simbolo): búsquedas en X;
// - construirRedes({mint, simbolo, dex, jup, gt}, {genericas}) → el objeto `redes` de §4.1, con la prioridad
//   DexScreener → Jupiter → GeckoTerminal y los avisos de §4.4 (salvo «repetido», que pone marcarRepetidos sobre
//   todo el universo).
//
// Módulo ES puro (sin DOM, sin red y sin node:). Ninguna función lanza excepciones.
import { esDict } from './validar.js';

export const HOSTS_X = Object.freeze(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com',
  'mobile.twitter.com']);
export const HOSTS_TELEGRAM = Object.freeze(['t.me', 'telegram.me', 'www.t.me', 'www.telegram.me']);
export const RESERVADOS = Object.freeze(['home', 'search', 'explore', 'i', 'intent', 'share', 'hashtag', 'settings',
  'messages', 'notifications', 'login', 'signup', 'tos', 'privacy', 'compose']);
// Cuentas de plataformas que algunas fuentes ponen como «la X» de un token (§4.4). Sin distinguir mayúsculas.
export const CUENTAS_GENERICAS = Object.freeze(['pumpfun', 'pumpdotfun', 'jup_ag', 'JupiterExchange', 'dexscreener',
  'GeckoTerminal', 'RaydiumProtocol', 'MeteoraAG', 'solana', 'fomo', 'fomodotfamily']);
// Hosts que no son la web de un proyecto (con sus subdominios).
export const HOSTS_NO_WEB = Object.freeze(['x.com', 'twitter.com', 't.me', 'telegram.me', 'telegram.org', 'pump.fun',
  'fomo.family', 'dexscreener.com', 'geckoterminal.com', 'jup.ag']);
export const AVISOS = Object.freeze(['tuit', 'generica', 'distintas', 'repetido', 'sin_x']);
export const MAX_X_OTRAS = 3;
export const MAX_WEB = 2;
export const MAX_TELEGRAM = 2;

const RE_USUARIO = /^[A-Za-z0-9_]{1,15}$/;
const RE_ID = /^[0-9]{1,25}$/;
const RE_TG_NOMBRE = /^[A-Za-z0-9_]{4,64}$/;
const RE_TG_CODIGO = /^[A-Za-z0-9_-]{1,64}$/;
const RE_X_SIN_ESQUEMA = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com(\/[^?#]*)?(?:[?#].*)?$/i;
const RE_TG_SIN_ESQUEMA = /^(?:www\.)?(?:t|telegram)\.me(\/[^?#]*)?(?:[?#].*)?$/i;
const RESERVADOS_MIN = new Set(RESERVADOS);
const GENERICAS_MIN = new Set(CUENTAS_GENERICAS.map((c) => c.toLowerCase()));

/** Recorta y quita los caracteres de control; null si no es un texto o queda vacío. */
function limpio(valor) {
  if (typeof valor !== 'string') return null;
  const t = valor.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return t === '' ? null : t;
}

const esUrl = (t) => /^http/i.test(t);

export const esGenerica = (usuario) => typeof usuario === 'string' && GENERICAS_MIN.has(usuario.toLowerCase());

// Ruta de X ya partida en segmentos (sin vacíos) → enlace canónico.
function rutaX(segmentos) {
  const s = segmentos.filter((x) => x !== '');
  if (s.length === 0) return null;
  if (s[0].toLowerCase() === 'i') {
    if (s.length >= 3 && s[1] === 'status' && RE_ID.test(s[2])) {
      return { url: `https://x.com/i/status/${s[2]}`, tipo: 'tuit', usuario: null };
    }
    if (s.length >= 3 && s[1] === 'communities' && RE_ID.test(s[2])) {
      return { url: `https://x.com/i/communities/${s[2]}`, tipo: 'comunidad', usuario: null };
    }
    return null;
  }
  const u = s[0];
  if (!RE_USUARIO.test(u) || RESERVADOS_MIN.has(u.toLowerCase())) return null;
  if (s.length === 1) return { url: `https://x.com/${u}`, tipo: 'perfil', usuario: u };
  if (s.length >= 3 && s[1] === 'status' && RE_ID.test(s[2])) {
    return { url: `https://x.com/${u}/status/${s[2]}`, tipo: 'tuit', usuario: u };
  }
  return null;
}

/** Un enlace o usuario de X → {url, tipo: 'perfil'|'tuit'|'comunidad', usuario} con la URL canónica en
 *  https://x.com, o null. Acepta «@usuario», «usuario», «usuario/status/<id>» (GeckoTerminal) y URLs de x.com o
 *  twitter.com (con o sin www. o mobile., http o https); descarta la consulta y el fragmento. */
export function normalizarX(valor) {
  try {
    const v = limpio(valor);
    if (v === null) return null;
    if (!esUrl(v)) {
      const sinEsquema = RE_X_SIN_ESQUEMA.exec(v);          // «x.com/usuario» sin https://
      if (sinEsquema) return rutaX((sinEsquema[1] || '').split('/'));
      return rutaX(v.replace(/^@/, '').split('/'));
    }
    let url;
    try {
      url = new URL(v);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!HOSTS_X.includes(url.hostname.toLowerCase())) return null;
    return rutaX(url.pathname.split('/'));
  } catch {
    return null;
  }
}

/** Telegram → 'https://t.me/<nombre>', 'https://t.me/+<código>' o 'https://t.me/joinchat/<código>', o null. Acepta
 *  URLs de t.me o telegram.me y el usuario suelto de `telegram_handle` (con o sin «@»). */
export function normalizarTelegram(valor) {
  try {
    const v = limpio(valor);
    if (v === null) return null;
    let s;
    if (!esUrl(v)) {
      const sinEsquema = RE_TG_SIN_ESQUEMA.exec(v);         // «t.me/nombre» sin https://
      s = sinEsquema ? (sinEsquema[1] || '').split('/').filter((x) => x !== '') : [v.replace(/^@/, '')];
    } else {
      let url;
      try {
        url = new URL(v);
      } catch {
        return null;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      if (!HOSTS_TELEGRAM.includes(url.hostname.toLowerCase())) return null;
      s = url.pathname.split('/').filter((x) => x !== '');
    }
    if (s.length === 1 && RE_TG_NOMBRE.test(s[0])) return `https://t.me/${s[0]}`;
    if (s.length === 1 && s[0].startsWith('+') && RE_TG_CODIGO.test(s[0].slice(1))) return `https://t.me/${s[0]}`;
    if (s.length === 2 && s[0] === 'joinchat' && RE_TG_CODIGO.test(s[1])) return `https://t.me/joinchat/${s[1]}`;
    return null;
  } catch {
    return null;
  }
}

/** La web de un proyecto → {url, dominio}, o null: solo https, sin usuario ni contraseña, con un nombre de dominio
 *  público (ni IP ni localhost), que no sea de X, Telegram ni de las plataformas, y de 200 caracteres como mucho. */
export function normalizarWeb(valor) {
  try {
    const v = limpio(valor);
    if (v === null || v.length > 200) return null;
    let url;
    try {
      url = new URL(v);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || !host.includes('.') || host === 'localhost' || host.endsWith('.localhost')) return null;
    if (host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;      // una IP
    if (HOSTS_NO_WEB.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    if (url.href.length > 200) return null;
    return { url: url.href, dominio: url.hostname.toLowerCase() };
  } catch {
    return null;
  }
}

/** $TICKER para buscar en X: solo [A-Za-z0-9_], 15 caracteres como mucho; null si queda vacío o empieza por un
 *  dígito. */
export function cashtag(simbolo) {
  if (typeof simbolo !== 'string') return null;
  const t = simbolo.replace(/[^A-Za-z0-9_]/g, '').slice(0, 15);
  return t === '' || /^[0-9]/.test(t) ? null : t;
}

export const buscarX = (mint) => `https://x.com/search?q=${encodeURIComponent(typeof mint === 'string' ? mint : '')}&f=live`;

export function buscarCashtag(simbolo) {
  const c = cashtag(simbolo);
  return c === null ? null : `https://x.com/search?q=%24${c}&f=live`;
}

// Atributos de GT tokens/{c}/info (respuesta entera, data o attributes).
function atributosGt(gt) {
  if (!esDict(gt)) return null;
  if (esDict(gt.data)) return atributosGt(gt.data);
  if (esDict(gt.attributes)) return gt.attributes;
  return gt;
}

// info de DexScreener (el par entero o su `info`).
function infoDex(dex) {
  if (!esDict(dex)) return null;
  if (esDict(dex.info)) return dex.info;
  if (Array.isArray(dex.socials) || Array.isArray(dex.websites)) return dex;
  return null;
}

const sinWww = (dominio) => dominio.replace(/^www\./, '');

/** El objeto `redes` de §4.1 a partir de lo que declaran las fuentes, en este orden de prioridad:
 *  - dex: el par principal de DexScreener (o su `info`): socials {type, url} o {platform, handle}, y websites;
 *  - jup: el token de Jupiter (search, listas): twitter, website y telegram;
 *  - gt: GT tokens/{c}/info (solo en la ficha): twitter_handle, telegram_handle y websites.
 *  El principal `x` es el primer enlace de X válido que no sea de una cuenta genérica; los demás distintos van a
 *  x_otras (≤ 3). web ≤ 2 y telegram ≤ 2. Con {genericas: false} (las grandes) no se descarta ninguna cuenta. */
export function construirRedes(fuentes = {}, opciones = {}) {
  const { mint = '', simbolo = null, dex = null, jup = null, gt = null } = esDict(fuentes) ? fuentes : {};
  const genericas = !(esDict(opciones) && opciones.genericas === false);
  const xs = [], webs = [], tgs = [];
  try {
    const info = infoDex(dex);
    if (info) {
      for (const s of Array.isArray(info.socials) ? info.socials : []) {
        if (!esDict(s)) continue;
        const tipo = String(s.type ?? s.platform ?? '').toLowerCase();
        const valor = s.url ?? s.handle;
        if (tipo === 'twitter' || tipo === 'x') xs.push([valor, 'dex']);
        else if (tipo === 'telegram') tgs.push([valor, 'dex']);
      }
      for (const w of Array.isArray(info.websites) ? info.websites : []) webs.push([esDict(w) ? w.url : w, 'dex']);
    }
    if (esDict(jup)) {
      xs.push([jup.twitter, 'jup']);
      webs.push([jup.website, 'jup']);
      tgs.push([jup.telegram, 'jup']);
    }
    const g = atributosGt(gt);
    if (g) {
      xs.push([g.twitter_handle, 'gt']);
      tgs.push([g.telegram_handle, 'gt']);
      for (const w of Array.isArray(g.websites) ? g.websites : []) webs.push([w, 'gt']);
    }
  } catch {
    // fuentes con otra forma: se usa lo que se pudo leer
  }

  let x = null, generica = false;
  const xOtras = [], vistasX = new Set(), usuarios = new Set();
  for (const [valor, fuente] of xs) {
    const n = normalizarX(valor);
    if (!n) continue;
    if (genericas && n.usuario && esGenerica(n.usuario)) {
      generica = true;
      continue;
    }
    const canon = n.url.toLowerCase();
    if (vistasX.has(canon)) continue;
    vistasX.add(canon);
    if (n.usuario) usuarios.add(n.usuario.toLowerCase());
    const enlace = { url: n.url, tipo: n.tipo, usuario: n.usuario, fuente };
    if (x === null) x = enlace;
    else if (xOtras.length < MAX_X_OTRAS) xOtras.push(enlace);
  }

  const web = [], vistasWeb = new Set(), dominios = new Set();
  for (const [valor, fuente] of webs) {
    const n = normalizarWeb(valor);
    if (!n || vistasWeb.has(n.url.toLowerCase())) continue;
    vistasWeb.add(n.url.toLowerCase());
    dominios.add(sinWww(n.dominio));
    if (web.length < MAX_WEB) web.push({ url: n.url, dominio: n.dominio, fuente });
  }

  const telegram = [], vistasTg = new Set();
  for (const [valor, fuente] of tgs) {
    const url = normalizarTelegram(valor);
    if (!url || vistasTg.has(url.toLowerCase())) continue;
    vistasTg.add(url.toLowerCase());
    if (telegram.length < MAX_TELEGRAM) telegram.push({ url, fuente });
  }

  const avisos = [];
  if (x && x.tipo === 'tuit') avisos.push('tuit');
  if (generica) avisos.push('generica');
  if (usuarios.size >= 2 || vistasTg.size >= 2 || dominios.size >= 2) avisos.push('distintas');
  if (!x) avisos.push('sin_x');

  return {
    x, x_otras: xOtras, web, telegram,
    buscar_x: buscarX(mint),
    buscar_cashtag: buscarCashtag(simbolo),
    avisos,
  };
}

/** Aviso «repetido» (§4.4): el mismo usuario de X es el principal de ≥ 2 monedas. `lista` son los `redes` del
 *  universo (lista, o Map/objeto mint → redes). Los marca en su sitio y devuelve cuántos marcó. */
export function marcarRepetidos(lista) {
  try {
    const todas = Array.isArray(lista) ? lista : lista instanceof Map ? [...lista.values()] : esDict(lista) ? Object.values(lista) : [];
    const cuenta = new Map();
    const usuario = (r) => (esDict(r) && esDict(r.x) && typeof r.x.usuario === 'string' ? r.x.usuario.toLowerCase() : null);
    for (const r of todas) {
      const u = usuario(r);
      if (u) cuenta.set(u, (cuenta.get(u) || 0) + 1);
    }
    let n = 0;
    for (const r of todas) {
      const u = usuario(r);
      if (u && cuenta.get(u) >= 2 && Array.isArray(r.avisos) && !r.avisos.includes('repetido')) {
        const i = r.avisos.indexOf('sin_x');
        if (i === -1) r.avisos.push('repetido');
        else r.avisos.splice(i, 0, 'repetido');
        n++;
      }
    }
    return n;
  } catch {
    return 0;
  }
}
