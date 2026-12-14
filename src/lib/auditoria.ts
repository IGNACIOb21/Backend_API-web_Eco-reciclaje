import type { Request } from 'express';
import type { Consulta } from '../db.js';

/** Quién hizo la acción y desde dónde. En eventos de cuenta sin sesión (login bloqueado), usuarioId es la cuenta afectada. */
export interface ContextoAuditoria {
  usuarioId: number | null;
  ip?: string | undefined;
  peticionId?: string | undefined;
}

export const contextoDe = (req: Request): ContextoAuditoria => ({
  usuarioId: req.auth?.usuarioId ?? null,
  ip: req.ip,
  peticionId: req.id,
});

/**
 * Registra una acción sensible en la tabla `auditoria` de la base (usuario_id, accion, tabla, registro_id,
 * antes, despues, ip, fecha: las mismas columnas que llenan las funciones api_* con registrar_auditoria()).
 * Pasa el cliente de la transacción para que la acción y su registro se confirmen (o se deshagan) juntos.
 * El detalle va en `despues`, junto con el id de la petición (`peticion_id`) para rastrearla en los logs.
 * `antes` guarda cómo estaba el registro antes del cambio (null en altas y eventos sin estado previo).
 * NUNCA incluyas contraseñas, códigos ni tokens en `detalle` ni en `antes`.
 */
export async function auditar(
  db: Consulta,
  ctx: ContextoAuditoria,
  accion: string,
  tabla: string,
  registroId: number | string | null,
  detalle: Record<string, unknown> | null = null,
  antes: Record<string, unknown> | null = null,
): Promise<void> {
  const despues = detalle || ctx.peticionId ? { ...detalle, ...(ctx.peticionId ? { peticion_id: ctx.peticionId } : {}) } : null;
  await db.query(
    `INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, antes, despues, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      ctx.usuarioId,
      accion,
      tabla,
      registroId === null ? null : String(registroId),
      antes ? JSON.stringify(antes) : null,
      despues ? JSON.stringify(despues) : null,
      ctx.ip ?? null,
    ],
  );
}
