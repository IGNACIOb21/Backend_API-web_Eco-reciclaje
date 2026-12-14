/**
 * Fotos de los depósitos (F2-07): la foto se guarda en Supabase Storage como "bucket/ruta/archivo.jpg".
 * El panel nunca recibe la ruta pública: la API firma una URL que vence en FOTOS_URL_MINUTOS.
 */
import { config } from '../config.js';

const SERVICIO_FOTOS = () => !!config.SUPABASE_URL && !!config.SUPABASE_SERVICE_ROLE_KEY;

/**
 * Devuelve una URL que el navegador puede abrir, o null si no hay foto o no se puede firmar.
 * - URL http(s) ya completa (datos antiguos o de prueba): se devuelve tal cual.
 * - Ruta de Storage: se firma con la clave de servicio. Si Supabase no responde, null (el panel muestra "sin foto").
 */
export async function urlFirmadaFoto(foto: string | null): Promise<string | null> {
  if (!foto) return null;
  if (/^https?:\/\//i.test(foto)) return foto;
  if (!SERVICIO_FOTOS()) return null;
  const ruta = foto.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  try {
    const r = await fetch(`${config.SUPABASE_URL}/storage/v1/object/sign/${ruta}`, {
      method: 'POST',
      headers: {
        apikey: config.SUPABASE_SERVICE_ROLE_KEY!,
        Authorization: `Bearer ${config.SUPABASE_SERVICE_ROLE_KEY!}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: config.FOTOS_URL_MINUTOS * 60 }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const { signedURL } = (await r.json()) as { signedURL?: string };
    return signedURL ? `${config.SUPABASE_URL}/storage/v1${signedURL}` : null;
  } catch {
    return null;
  }
}
