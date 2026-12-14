import type { NextFunction, Request, Response } from 'express';
import { pool } from '../db.js';
import { noAutenticado, prohibido } from '../lib/errors.js';
import { ROLES_ADMIN } from '../lib/roles.js';
import { verificarAcceso, type ClaimsAcceso } from '../lib/tokens.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: ClaimsAcceso;
    }
  }
}

/** Exige un token de acceso válido en `Authorization: Bearer ...`. */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const cabecera = req.headers.authorization ?? '';
  const [tipo, token] = cabecera.split(' ');
  const claims = tipo === 'Bearer' && token ? verificarAcceso(token) : null;
  if (!claims) return next(noAutenticado('Falta iniciar sesión o la sesión venció'));
  req.auth = claims;
  next();
}

/**
 * Exige además que el usuario tenga alguno de estos roles (usar después de requireAuth).
 * Primero mira el token (rechazo rápido, sin ir a la base) y luego confirma en la base que la cuenta sigue
 * activa y conserva el rol: si a alguien le quitan el rol o desactivan su cuenta, pierde el acceso al
 * instante, sin esperar a que venza su token de acceso.
 */
export const requireRol =
  (...roles: string[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth?.roles.some((r) => roles.includes(r))) return next(prohibido('No tienes permiso para esto'));
    pool
      .query(
        `SELECT 1 FROM usuario u
           JOIN usuario_rol ur ON ur.usuario_id = u.usuario_id
           JOIN rol r ON r.rol_id = ur.rol_id
          WHERE u.usuario_id = $1 AND u.activo AND r.nombre = ANY($2::text[])
          LIMIT 1`,
        [req.auth.usuarioId, roles],
      )
      .then((r) => next(r.rowCount ? undefined : prohibido('No tienes permiso para esto')))
      .catch(next);
  };

/**
 * Exige sesión de administrador (usar después de requireAuth): 401 sin sesión (lo da requireAuth),
 * 403 si la cuenta no tiene el rol o está desactivada. La base se consulta en CADA petición.
 *
 * Aplica la misma regla que la función api_exigir_administrador() de la base (cuenta activa con el rol
 * "administrador"), pero no la llama: esa función identifica a la persona con auth.uid() de Supabase Auth,
 * y esta API usa sus propios tokens y se conecta con un rol de servicio, así que auth.uid() sería siempre
 * nulo y rechazaría a todos. Aquí se comprueba por usuario_id.
 */
export const requerirAdministrador = requireRol(...ROLES_ADMIN);
