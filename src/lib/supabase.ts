/**
 * Login de la versión anterior (respaldo/2026-11-29): las cuentas del equipo se crearon con Supabase Auth.
 * Aquí se comprueba la contraseña de esas cuentas directamente contra Supabase (sin guardar su sesión).
 */
import { config } from '../config.js';
import { ErrorApi } from './errors.js';

export const supabaseConfigurado = () => !!config.SUPABASE_URL && !!config.SUPABASE_PUBLISHABLE_KEY;

export interface CuentaSupabase {
  /** id de auth.users (es el usuario.auth_id de la base). */
  id: string;
  correoConfirmado: boolean;
}

const noDisponible = () =>
  new ErrorApi(503, 'SERVICIO_NO_DISPONIBLE', 'No se pudo verificar la cuenta en este momento. Inténtalo otra vez');

/**
 * Devuelve la cuenta si el correo y la contraseña son correctos en Supabase Auth, o null si no lo son.
 * Si Supabase no responde, lanza 503 (no se trata como contraseña incorrecta).
 */
export async function verificarEnSupabase(correo: string, contrasena: string): Promise<CuentaSupabase | null> {
  if (!supabaseConfigurado()) return null;
  const cabeceras = { apikey: config.SUPABASE_PUBLISHABLE_KEY!, 'content-type': 'application/json' };

  let respuesta: Response;
  try {
    respuesta = await fetch(`${config.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: cabeceras,
      body: JSON.stringify({ email: correo, password: contrasena }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw noDisponible();
  }

  // 400/401/422: credenciales malas (igual que la versión anterior). 429 y 5xx: servicio no disponible.
  if (respuesta.status >= 400 && respuesta.status < 500 && respuesta.status !== 429) return null;
  if (!respuesta.ok) throw noDisponible();

  const datos = (await respuesta.json().catch(() => null)) as {
    access_token?: string;
    user?: { id?: string; is_anonymous?: boolean; email_confirmed_at?: string | null };
  } | null;
  const usuario = datos?.user;
  if (!usuario?.id || usuario.is_anonymous !== false) return null; // como antes: nunca cuentas anónimas

  // La API usa su propia sesión: la de Supabase se cierra enseguida (si falla, vence sola).
  if (datos?.access_token) {
    void fetch(`${config.SUPABASE_URL}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: { ...cabeceras, authorization: `Bearer ${datos.access_token}` },
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }

  return { id: usuario.id, correoConfirmado: !!usuario.email_confirmed_at };
}
