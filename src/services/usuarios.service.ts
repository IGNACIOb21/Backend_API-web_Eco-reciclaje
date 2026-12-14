import type pg from 'pg';
import { pool, transaccion, type Consulta } from '../db.js';
import { auditar, type ContextoAuditoria } from '../lib/auditoria.js';
import { conflicto } from '../lib/errors.js';
import { ROLES_ADMIN } from '../lib/roles.js';
import type { FiltrosUsuarios } from '../validators/usuarios.js';

/** Cerrojo para que dos cambios de administradores al mismo tiempo no se salten la regla del último administrador. */
const CERROJO_ADMINISTRADORES = 7340001;

const COLUMNAS = `
  u.usuario_id, u.nombre_usuario, u.correo_electronico,
  coalesce(u.activo, false) AS activo,
  u.correo_verificado_en IS NOT NULL AS correo_verificado,
  (u.bloqueado_hasta IS NOT NULL AND u.bloqueado_hasta > now()) AS bloqueado,
  coalesce((SELECT json_agg(r.nombre ORDER BY r.nombre)
              FROM usuario_rol ur JOIN rol r ON r.rol_id = ur.rol_id
             WHERE ur.usuario_id = u.usuario_id), '[]'::json) AS roles`;

const ORDEN_SQL: Record<FiltrosUsuarios['orden'], string> = {
  nombre: 'lower(u.nombre_usuario) ASC',
  '-nombre': 'lower(u.nombre_usuario) DESC',
  correo: 'lower(u.correo_electronico) ASC NULLS LAST',
  '-correo': 'lower(u.correo_electronico) DESC NULLS LAST',
  id: 'u.usuario_id ASC',
  '-id': 'u.usuario_id DESC',
};

const escaparLike = (texto: string) => texto.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listarUsuarios(f: FiltrosUsuarios) {
  const parametros = [f.buscar ? `%${escaparLike(f.buscar)}%` : null, f.rol ?? null, f.activo ?? null];
  const filtro = `
    WHERE ($1::text IS NULL OR (u.nombre_usuario || ' ' || coalesce(u.correo_electronico, '')) ILIKE $1)
      AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM usuario_rol ur JOIN rol r ON r.rol_id = ur.rol_id
                                        WHERE ur.usuario_id = u.usuario_id AND r.nombre = $2))
      AND ($3::boolean IS NULL OR coalesce(u.activo, false) = $3)`;
  const total = pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM usuario u ${filtro}`, parametros);
  const filas = pool.query(
    `SELECT ${COLUMNAS} FROM usuario u ${filtro}
      ORDER BY ${ORDEN_SQL[f.orden]}, u.usuario_id LIMIT $4 OFFSET $5`,
    [...parametros, f.por_pagina, (f.pagina - 1) * f.por_pagina],
  );
  const [t, r] = await Promise.all([total, filas]);
  return { datos: r.rows, paginacion: { pagina: f.pagina, por_pagina: f.por_pagina, total: t.rows[0]!.total } };
}

/** Detalle de un usuario con sus últimos movimientos de auditoría, o null si no existe. */
export async function detalleUsuario(id: number, db: Consulta = pool) {
  const r = await db.query(
    `SELECT ${COLUMNAS}, coalesce(u.intentos_fallidos, 0) AS intentos_fallidos, u.bloqueado_hasta,
            u.contrasena_hash IS NOT NULL AS tiene_contrasena
       FROM usuario u WHERE u.usuario_id = $1`,
    [id],
  );
  const usuario = r.rows[0];
  if (!usuario) return null;
  const actividad = await db.query(
    `SELECT auditoria_id, accion, usuario_id AS actor_id, tabla AS entidad, registro_id AS entidad_id, fecha AS creado_en
       FROM auditoria
      WHERE usuario_id = $1 OR (tabla = 'usuario' AND registro_id = $1::text)
      ORDER BY fecha DESC, auditoria_id DESC LIMIT 20`,
    [id],
  );
  return { ...usuario, auditoria_reciente: actividad.rows };
}

// ---------- Cambios (todos con auditoría y bajo el cerrojo de administradores) ----------

interface Objetivo {
  usuario_id: number;
  activo: boolean;
}

async function conCerrojo<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return transaccion(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [CERROJO_ADMINISTRADORES]);
    return fn(c);
  });
}

async function buscarObjetivo(c: pg.PoolClient, id: number): Promise<Objetivo | null> {
  const r = await c.query<Objetivo>('SELECT usuario_id, coalesce(activo, false) AS activo FROM usuario WHERE usuario_id = $1 FOR UPDATE', [id]);
  return r.rows[0] ?? null;
}

const tieneRol = async (c: pg.PoolClient, id: number, roles: readonly string[]) =>
  !!(await c.query(
    'SELECT 1 FROM usuario_rol ur JOIN rol r ON r.rol_id = ur.rol_id WHERE ur.usuario_id = $1 AND r.nombre = ANY($2::text[]) LIMIT 1',
    [id, roles],
  )).rowCount;

/**
 * Administradores ACTIVOS que quedarían después del cambio.
 * - sinElUsuario: como si el usuario ya no estuviera (se desactiva).
 * - si no: como si solo perdiera el rol "administrador".
 */
async function administradoresQueQuedan(c: pg.PoolClient, id: number, sinElUsuario: boolean): Promise<number> {
  const r = await c.query<{ n: number }>(
    `SELECT count(DISTINCT u.usuario_id)::int AS n
       FROM usuario u
       JOIN usuario_rol ur ON ur.usuario_id = u.usuario_id
       JOIN rol r ON r.rol_id = ur.rol_id
      WHERE u.activo IS TRUE AND r.nombre = ANY($1::text[])
        AND NOT (u.usuario_id = $2 AND ($3::boolean OR r.nombre = 'administrador'))`,
    [ROLES_ADMIN, id, sinElUsuario],
  );
  return r.rows[0]!.n;
}

const ultimoAdministrador = () =>
  conflicto('ULTIMO_ADMINISTRADOR', 'No se puede: dejaría al sistema sin administradores activos');

/** Desactiva la cuenta y cierra todas sus sesiones. null si no existe. */
export async function desactivarUsuario(id: number, ctx: ContextoAuditoria) {
  if (id === ctx.usuarioId) throw conflicto('NO_PUEDES_DESACTIVARTE', 'No puedes desactivar tu propia cuenta');
  return conCerrojo(async (c) => {
    const u = await buscarObjetivo(c, id);
    if (!u) return null;
    if (!u.activo) throw conflicto('USUARIO_YA_DESACTIVADO', 'La cuenta ya está desactivada');
    if ((await tieneRol(c, id, ROLES_ADMIN)) && (await administradoresQueQuedan(c, id, true)) === 0) {
      throw ultimoAdministrador();
    }
    await c.query('UPDATE usuario SET activo = false WHERE usuario_id = $1', [id]);
    await c.query('UPDATE refresh_token SET revocado = true WHERE usuario_id = $1 AND NOT revocado', [id]);
    await auditar(c, ctx, 'usuario_desactivado', 'usuario', id, { activo: false }, { activo: true });
    return detalleUsuario(id, c);
  });
}

/** Reactiva la cuenta (y le quita cualquier bloqueo por intentos). null si no existe. */
export async function activarUsuario(id: number, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const u = await buscarObjetivo(c, id);
    if (!u) return null;
    if (u.activo) throw conflicto('USUARIO_YA_ACTIVO', 'La cuenta ya está activa');
    await c.query('UPDATE usuario SET activo = true, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario_id = $1', [id]);
    await auditar(c, ctx, 'usuario_activado', 'usuario', id, { activo: true }, { activo: false });
    return detalleUsuario(id, c);
  });
}

/** Da el rol "administrador". null si no existe. */
export async function darAdministrador(id: number, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const u = await buscarObjetivo(c, id);
    if (!u) return null;
    if (!u.activo) throw conflicto('USUARIO_DESACTIVADO', 'La cuenta está desactivada: actívala antes de darle el rol');
    const r = await c.query(
      `INSERT INTO usuario_rol (usuario_id, rol_id) SELECT $1, rol_id FROM rol WHERE nombre = 'administrador'
       ON CONFLICT DO NOTHING`,
      [id],
    );
    if (!r.rowCount) throw conflicto('YA_ES_ADMINISTRADOR', 'La cuenta ya tiene el rol de administrador');
    await auditar(c, ctx, 'rol_administrador_otorgado', 'usuario', id, { administrador: true }, { administrador: false });
    return detalleUsuario(id, c);
  });
}

/** Quita el rol "administrador". No deja al sistema sin administradores activos. null si no existe. */
export async function quitarAdministrador(id: number, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const u = await buscarObjetivo(c, id);
    if (!u) return null;
    if (!(await tieneRol(c, id, ['administrador']))) throw conflicto('NO_ES_ADMINISTRADOR', 'La cuenta no tiene el rol de administrador');
    if (u.activo && (await administradoresQueQuedan(c, id, false)) === 0) throw ultimoAdministrador();
    await c.query(
      `DELETE FROM usuario_rol WHERE usuario_id = $1 AND rol_id IN (SELECT rol_id FROM rol WHERE nombre = 'administrador')`,
      [id],
    );
    await auditar(c, ctx, 'rol_administrador_quitado', 'usuario', id, { administrador: false }, { administrador: true });
    return detalleUsuario(id, c);
  });
}
