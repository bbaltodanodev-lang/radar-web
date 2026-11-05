// POST /api/seguir (§2.14): en la nube siempre 403. Con publico: true, la interfaz guarda las ★ en el dispositivo
// (localStorage, máximo 30) y nunca llama aquí. Cualquier otro método: 405 con Allow: POST.
import { error, metodo } from '../respuesta.js';

export async function responder(request) {
  const m = metodo(request, ['POST']);
  if (m) return m;
  return error(403, 'solo en el monitor local', { request });
}
