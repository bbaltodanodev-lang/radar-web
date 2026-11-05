// Modo PC (§10.3 de spec-radar-pro.md). Fase 1: no hay foto del PC, así que /api/estado sale con origen «nube» y
// pc.en_linea false. En la fase 2 (F0-5, T7) este archivo lee de Upstash la foto que sube el publicador del PC.

/** La foto del PC, o null si no hay (fase 1: siempre null). */
export async function leerPc() {
  return null;
}

/** ¿Está configurada la fase 2? (hay variables de Upstash). Nunca dice si el PC está en línea (§2.13). */
export const pcConfigurado = () => Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN_LECTURA);
