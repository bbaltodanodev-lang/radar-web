// Señal de 0 a 100 de cada moneda: la misma heurística que puntuar() de monitor.py, sin la parte de X
// (la revisión de X es privada y no se publica).
import { escalon, fmtEdad, fmtPct, normalizar } from './util.js';

const TRAMOS_DINERO = [[500_000, 15], [200_000, 12], [100_000, 9], [50_000, 6], [20_000, 3]];
const PALABRAS_IA = ['ai', 'agent', 'agents', 'gpt', 'claude', 'grok', 'gemini', 'openai', 'neural', 'agi', 'llm',
  'intelligent', 'intelligence', 'robot', 'deepseek'];
const PALABRAS_GTA = ['gta', 'grand theft', 'vice city', 'leonida', 'rockstar', 'dacity'];

/** Etiqueta IA o GTA según el nombre del token (solo orientativa). */
export function narrativa(nombre, simbolo) {
  const texto = `${nombre} ${simbolo}`;
  const junto = normalizar(texto);
  if (PALABRAS_GTA.some((k) => junto.includes(normalizar(k)))) return 'GTA';
  const palabras = new Set(texto.toLowerCase().match(/[a-z0-9]+/g) || []);
  const sim = String(simbolo).toUpperCase();
  if (PALABRAS_IA.some((k) => palabras.has(k)) || sim.startsWith('AI') || sim.endsWith('AI')) return 'IA';
  return '';
}

/** Subida fuerte con dinero real detrás: liquidez, volumen y muchos más compradores que vendedores. */
export function explota(f) {
  const compradores = f.compradores_h1 || 0, vendedores = f.vendedores_h1 || 0;
  const sube = (f.cambio_h1 || 0) >= 25 || (f.cambio_24h || 0) >= 150;
  return sube
    && (f.cambio_h1 || 0) > 0
    && (f.liquidez || 0) >= 50_000
    && (f.volumen_h1 || 0) >= 100_000
    && compradores >= 300
    && compradores >= 1.5 * Math.max(vendedores, 1)
    && (f.mcap || 0) <= 50_000_000;
}

/** Descarta pools con liquidez publicada imposible (más que su capitalización, o enorme y sin volumen). */
export function liquidezCreible(c) {
  const liquidez = c.liquidez, mcap = c.mcap;
  if (!liquidez) return true;
  if (mcap && liquidez > 3 * mcap) return false;
  return !(liquidez > 2_000_000 && (c.volumen_24h || 0) < liquidez * 0.05);
}

// Redondeo al par, como round() de Python.
function redondear(x) {
  const piso = Math.floor(x), resto = x - piso;
  if (resto !== 0.5) return Math.round(x);
  return piso % 2 === 0 ? piso : piso + 1;
}

/**
 * Puntuación de señal 0-100: heurística transparente, con sus motivos y riesgos.
 * Suma impulso, presión compradora, volumen, liquidez para poder salir, búsquedas en CoinGecko
 * y tema (IA/GTA); resta por riesgos observables.
 */
export function puntuar(c, buscadas) {
  const motivos = [], riesgos = [];
  let p = 0;
  const c1 = c.cambio_h1 || 0, c24 = c.cambio_24h || 0;
  if (c1 > 0) p += Math.min(20, c1 * 0.4);
  if (c24 > 0) p += Math.min(10, c24 / 30);
  if (c1 >= 10) {
    motivos.push(`${fmtPct(c1)} en la última hora`);
  } else if (c24 >= 50) {
    const joven = c.edad_horas != null && c.edad_horas < 24;
    motivos.push(joven ? `${fmtPct(c24)} desde que nació` : `${fmtPct(c24)} en 24 h`);
  }
  const compradores = c.compradores_h1 || 0, vendedores = c.vendedores_h1 || 0;
  const comprasVol = c.compras_vol_h1 || 0, ventasVol = c.ventas_vol_h1 || 0;
  if (comprasVol + ventasVol >= 5_000) {
    // Presión compradora por volumen (Jupiter): 50 % es neutral, 65 % o más es fuerte.
    // Si el precio no sube, esas «compras» suelen ser rutas de agregadores: cuentan poco.
    const presion = comprasVol / (comprasVol + ventasVol);
    p += Math.min(c1 > 0 ? 20 : 5, Math.max(0, (presion - 0.5) * 133));
    if (presion >= 0.6) {
      motivos.push(`el ${(presion * 100).toFixed(0)} % del volumen de la última hora son compras`);
    } else if (presion < 0.45) {
      p -= 10;
      riesgos.push('hay más vendedores que compradores');
    }
  } else if (compradores + vendedores >= 50) {
    const razon = compradores / Math.max(vendedores, 1);
    p += Math.min(20, Math.max(0, (razon - 1) * 20));
    if (razon >= 1.3) {
      motivos.push('mucha más gente comprando que vendiendo');
    } else if (razon < 0.9) {
      p -= 10;
      riesgos.push('hay más vendedores que compradores');
    }
  }
  const organico = c.organico;
  if (organico != null) {
    // Puntuación orgánica de Jupiter: cuánta actividad viene de personas reales y no de bots.
    p += Math.min(20, organico * 0.2);
    if (c.organico_nivel === 'high') {
      motivos.push(`actividad real alta (orgánica ${organico.toFixed(0)}/100)`);
    } else if (c.organico_nivel === 'low') {
      p -= 10;
      riesgos.push(`actividad poco orgánica, posibles bots (${organico.toFixed(0)}/100)`);
    }
  }
  const crecimiento = c.holders_cambio_h1;
  if (crecimiento != null && crecimiento > 0) {
    p += Math.min(10, crecimiento * 2);
    if (crecimiento >= 1) motivos.push(`holders ${fmtPct(crecimiento)} en la última hora`);
  }
  if (c.mint_libre === false || c.freeze_libre === false) {
    p -= 10;
    riesgos.push('el creador todavía puede emitir más monedas o congelar saldos');
  } else if (c.mint_libre && c.freeze_libre) {
    p += 5;
  }
  const top = c.top_holders_pct;
  if (top != null) {
    if (top >= 40) {
      p -= 5;
      riesgos.push(`los mayores holders tienen el ${top.toFixed(0)} %`);
    } else if (top < 25) {
      p += 3;
    }
  }
  p += escalon(c.volumen_h1, TRAMOS_DINERO);
  const liquidez = c.liquidez;
  if (liquidez == null) {
    riesgos.push('liquidez desconocida');
  } else {
    p += escalon(liquidez, TRAMOS_DINERO);
    if (liquidez < 20_000) {
      p -= 20;
      riesgos.push('liquidez muy baja: difícil vender');
    }
  }
  if (buscadas.has(String(c.simbolo || '').toUpperCase())) {
    p += 5;
    motivos.push('de lo más buscado en CoinGecko');
  }
  if (c.tema) p += 5;
  const edad = c.edad_horas;
  if (edad != null && edad < 2) {
    p -= 10;
    riesgos.push(`recién creada (${fmtEdad(edad)})`);
  } else if (edad != null && edad < 6) {
    riesgos.push(`muy nueva (${fmtEdad(edad)})`);
  }
  if (c24 > 500) {
    p -= 10;
    riesgos.push('ya subió muchísimo: entrar tarde es caro');
  }
  if (liquidez && (c.volumen_24h || 0) / liquidez > 30) {
    p -= 10;
    riesgos.push('volumen raro para su liquidez (posible manipulación)');
  }
  if (c.boost) {
    p -= 5;
    riesgos.push('promoción pagada');
  }
  if (c1 <= -15) riesgos.unshift(`cae fuerte ahora (${fmtPct(c1)} en 1 h)`);
  if (c.tema === 'GTA') riesgos.push('no es oficial de Rockstar');
  if (c1 < 2 && c24 < 10) {
    // Sin movimiento no hay oportunidad de corto plazo, por buena que sea la moneda.
    p = Math.min(p, 45);
    riesgos.push('casi no se mueve: poco recorrido a corto plazo');
  }
  c.puntuacion = Math.max(0, Math.min(100, redondear(p)));
  // Veredicto de los datos: «a favor» solo con puntuación alta y sin riesgos graves.
  const graves = c1 <= -15 || riesgos.some((r) => ['liquidez muy baja', 'hay más vendedores', 'volumen raro'].some((g) => r.startsWith(g)));
  if (c.puntuacion >= 70 && !graves) c.senal = 'a_favor';
  else if (c.puntuacion < 40 || graves) c.senal = 'en_contra';
  else c.senal = 'cuidado';
  c.motivos = motivos.slice(0, 5);
  c.riesgos = riesgos.slice(0, 6);
}
