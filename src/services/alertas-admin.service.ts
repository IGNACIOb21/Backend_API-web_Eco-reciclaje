import { pool, transaccion } from '../db.js';
import { ErrorApi } from '../lib/errors.js';
import type { FiltrosAdministradores, FiltrosAlertas, FiltrosReportes } from '../validators/alertas.js';

// La ruta del objeto de Storage nunca se entrega al cliente. F2-07 añadirá
// una URL firmada de duración corta y el permiso correspondiente.
const REPORTE = `r.reporte_punto_id, r.punto_reciclaje_id, p.nombre_punto,
  r.usuario_id, r.tipo_reporte, r.subtipo, r.descripcion_reporte,
  r.estado_reporte, r.fecha_reporte, (r.ruta_foto IS NOT NULL) AS foto_disponible`;
const ALERTA = `t.ticket_mantenimiento_id, t.reporte_punto_id,
  t.asignado_admin_id, t.fecha_asignacion, t.trabajador_id,
  t.estado_ticket, t.fecha_creacion, t.fecha_resolucion, t.notas_mantenimiento,
  r.punto_reciclaje_id, p.nombre_punto, r.tipo_reporte,
  (r.tipo_reporte = 'danio_estructura') AS urgente`;

/** Coincide con la validación del destinatario al asignar; no expone correos ni roles ajenos. */
export async function listarAdministradores({ pagina, por_pagina, buscar }: FiltrosAdministradores) {
  const filtro = `WHERE u.activo = true
    AND EXISTS (SELECT 1 FROM usuario_rol ur JOIN rol ro USING (rol_id)
      WHERE ur.usuario_id = u.usuario_id AND ro.nombre IN ('administrador', 'super_admin'))
    AND ($1::text = '' OR position(lower($1) in lower(u.nombre_usuario)) > 0
      OR u.usuario_id::text = $1)`;
  const [cuenta, filas] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM usuario u ${filtro}`, [buscar]),
    pool.query<{ usuario_id: number; nombre_usuario: string }>(`SELECT u.usuario_id, u.nombre_usuario
      FROM usuario u ${filtro} ORDER BY u.nombre_usuario, u.usuario_id LIMIT $2 OFFSET $3`,
    [buscar, por_pagina, (pagina - 1) * por_pagina]),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: cuenta.rows[0]!.total } };
}

export async function listarReportes({ pagina, por_pagina, estado }: FiltrosReportes) {
  const filtro = 'WHERE ($1::text IS NULL OR r.estado_reporte::text = $1)';
  const parametros = [estado ?? null];
  const [cuenta, filas] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM reporte_punto r ${filtro}`, parametros),
    pool.query(`SELECT ${REPORTE}, t.ticket_mantenimiento_id
      FROM reporte_punto r JOIN punto_reciclaje p USING (punto_reciclaje_id)
      LEFT JOIN ticket_mantenimiento t USING (reporte_punto_id)
      ${filtro} ORDER BY r.fecha_reporte DESC, r.reporte_punto_id DESC LIMIT $2 OFFSET $3`,
    [...parametros, por_pagina, (pagina - 1) * por_pagina]),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: cuenta.rows[0]!.total } };
}

export async function listarAlertas({ pagina, por_pagina, estado, urgente }: FiltrosAlertas) {
  const filtro = `WHERE ($1::text IS NULL OR t.estado_ticket::text = $1)
    AND ($2::boolean IS NULL OR (r.tipo_reporte = 'danio_estructura') = $2)`;
  const parametros = [estado ?? null, urgente ?? null];
  const [cuenta, filas] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM ticket_mantenimiento t
      JOIN reporte_punto r USING (reporte_punto_id) ${filtro}`, parametros),
    pool.query(`SELECT ${ALERTA} FROM ticket_mantenimiento t
      JOIN reporte_punto r USING (reporte_punto_id)
      JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
      ${filtro} ORDER BY (r.tipo_reporte = 'danio_estructura') DESC,
      t.fecha_creacion DESC, t.ticket_mantenimiento_id DESC LIMIT $3 OFFSET $4`,
    [...parametros, por_pagina, (pagina - 1) * por_pagina]),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: cuenta.rows[0]!.total } };
}

export async function detalleAlerta(id: number) {
  const r = await pool.query(`SELECT ${ALERTA}, r.descripcion_reporte, r.estado_reporte,
      r.fecha_reporte, (r.ruta_foto IS NOT NULL) AS foto_disponible
    FROM ticket_mantenimiento t JOIN reporte_punto r USING (reporte_punto_id)
    JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
    WHERE t.ticket_mantenimiento_id = $1`, [id]);
  return r.rows[0] ?? null;
}

type Ticket = {
  ticket_mantenimiento_id: number;
  reporte_punto_id: number | null;
  estado_ticket: string | null;
  asignado_admin_id: number | null;
  estado_previo_punto: string | null;
  notas_mantenimiento: string | null;
};

async function auditar(cliente: { query: (sql: string, valores: unknown[]) => Promise<unknown> },
  actor: number, accion: string, id: number, antes: unknown, despues: unknown) {
  await cliente.query(`INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, antes, despues)
    VALUES ($1, $2, 'ticket_mantenimiento', $3, $4::jsonb, $5::jsonb)`,
  [actor, accion, String(id), JSON.stringify(antes), JSON.stringify(despues)]);
}

/** Crea un único ticket para el reporte; un conflicto concurrente no duplica la alerta. */
export async function crearAlerta(reporteId: number, actor: number) {
  return transaccion(async (cliente) => {
    const reporte = await cliente.query<{ estado_reporte: string }>(
      'SELECT estado_reporte FROM reporte_punto WHERE reporte_punto_id = $1 FOR UPDATE', [reporteId]);
    if (!reporte.rows[0]) return null;
    if (reporte.rows[0].estado_reporte !== 'pendiente') {
      throw new ErrorApi(409, 'REPORTE_NO_PENDIENTE', 'Solo se puede convertir un reporte pendiente');
    }
    const creado = await cliente.query<Ticket>(`INSERT INTO ticket_mantenimiento (reporte_punto_id)
      VALUES ($1) ON CONFLICT (reporte_punto_id) WHERE reporte_punto_id IS NOT NULL DO NOTHING
      RETURNING *`, [reporteId]);
    if (!creado.rows[0]) throw new ErrorApi(409, 'ALERTA_EXISTENTE', 'Este reporte ya tiene una alerta');
    await cliente.query(`UPDATE reporte_punto SET estado_reporte = 'en_revision'
      WHERE reporte_punto_id = $1`, [reporteId]);
    await auditar(cliente, actor, 'crear', creado.rows[0].ticket_mantenimiento_id, null, creado.rows[0]);
    return creado.rows[0];
  });
}

export async function cambiarAlerta(id: number, accion: 'asignar' | 'iniciar' | 'resolver' | 'editar',
  actor: number, dato?: number | string) {
  return transaccion(async (cliente) => {
    const actual = await cliente.query<Ticket>(
      'SELECT * FROM ticket_mantenimiento WHERE ticket_mantenimiento_id = $1 FOR UPDATE', [id]);
    const ticket = actual.rows[0];
    if (!ticket) return null;
    if (accion !== 'editar' && ticket.estado_ticket !== (accion === 'resolver' ? 'en_proceso' : 'pendiente')) {
      throw new ErrorApi(409, 'ESTADO_NO_VALIDO', 'La alerta no admite esa transición');
    }
    if (accion === 'editar' && !['pendiente', 'en_proceso'].includes(ticket.estado_ticket ?? '')) {
      throw new ErrorApi(409, 'ESTADO_NO_VALIDO', 'No se pueden editar alertas finalizadas');
    }
    if (accion === 'asignar') {
      const u = await cliente.query(`SELECT 1 FROM usuario u JOIN usuario_rol ur USING (usuario_id)
        JOIN rol ro USING (rol_id) WHERE u.usuario_id = $1 AND u.activo = true
        AND ro.nombre IN ('administrador', 'super_admin') LIMIT 1`, [dato]);
      if (!u.rowCount) throw new ErrorApi(422, 'ADMIN_INVALIDO', 'El administrador no existe o no está activo');
    }
    if (accion === 'iniciar' && ticket.asignado_admin_id === null) {
      throw new ErrorApi(409, 'SIN_ASIGNACION', 'Asigna un administrador antes de iniciar');
    }
    if (['iniciar', 'resolver'].includes(accion) && ticket.asignado_admin_id !== actor) {
      throw new ErrorApi(403, 'NO_ASIGNADO', 'Solo el administrador asignado puede procesar la alerta');
    }
    let sql: string;
    let valores: unknown[];
    if (accion === 'asignar') {
      sql = `UPDATE ticket_mantenimiento SET asignado_admin_id = $2, fecha_asignacion = now()
        WHERE ticket_mantenimiento_id = $1 RETURNING *`;
      valores = [id, dato];
    } else if (accion === 'editar') {
      sql = `UPDATE ticket_mantenimiento SET notas_mantenimiento = $2
        WHERE ticket_mantenimiento_id = $1 RETURNING *`;
      valores = [id, dato];
    } else if (accion === 'iniciar') {
      // Bloquear el punto durante la transición y guardar su estado previo.
      const reporte = await cliente.query<{ punto_reciclaje_id: number }>(
        'SELECT punto_reciclaje_id FROM reporte_punto WHERE reporte_punto_id = $1', [ticket.reporte_punto_id]);
      if (!reporte.rows[0]) throw new ErrorApi(409, 'REPORTE_FALTANTE', 'La alerta no tiene reporte');
      const punto = await cliente.query<{ estado_operativo: string }>(
        'SELECT estado_operativo FROM punto_reciclaje WHERE punto_reciclaje_id = $1 FOR UPDATE',
        [reporte.rows[0].punto_reciclaje_id]);
      if (!punto.rows[0]) throw new ErrorApi(409, 'PUNTO_FALTANTE', 'El punto ya no existe');
      if (punto.rows[0].estado_operativo === 'fuera_servicio') {
        throw new ErrorApi(409, 'PUNTO_INACTIVO', 'No se puede iniciar mantenimiento en un punto fuera de servicio');
      }
      await cliente.query(`UPDATE punto_reciclaje SET estado_operativo = 'mantenimiento'
        WHERE punto_reciclaje_id = $1`, [reporte.rows[0].punto_reciclaje_id]);
      sql = `UPDATE ticket_mantenimiento SET estado_ticket = 'en_proceso',
        estado_previo_punto = $2, notas_mantenimiento = $3
        WHERE ticket_mantenimiento_id = $1 RETURNING *`;
      valores = [id, punto.rows[0].estado_operativo, dato];
    } else {
      sql = `UPDATE ticket_mantenimiento SET estado_ticket = 'resuelto',
        fecha_resolucion = now(), notas_mantenimiento = $2
        WHERE ticket_mantenimiento_id = $1 RETURNING *`;
      valores = [id, dato];
    }
    const cambiado = (await cliente.query<Ticket>(sql, valores)).rows[0]!;
    if (accion === 'resolver' && ticket.reporte_punto_id !== null) {
      await cliente.query(`UPDATE reporte_punto SET estado_reporte = 'resuelto' WHERE reporte_punto_id = $1`,
        [ticket.reporte_punto_id]);
      // No reactivar un punto si otra alerta sigue en curso; tampoco si alguien
      // lo desactivó mientras se atendía esta alerta.
      await cliente.query(`UPDATE punto_reciclaje p SET estado_operativo = (
          SELECT previo.estado_previo_punto::estado_operativo_enum
          FROM ticket_mantenimiento previo
          JOIN reporte_punto rr ON rr.reporte_punto_id = previo.reporte_punto_id
          WHERE rr.punto_reciclaje_id = p.punto_reciclaje_id
            AND previo.estado_previo_punto IS NOT NULL
            AND previo.estado_previo_punto <> 'mantenimiento'
          ORDER BY previo.ticket_mantenimiento_id DESC LIMIT 1)
        FROM reporte_punto r WHERE r.reporte_punto_id = $1
        AND p.punto_reciclaje_id = r.punto_reciclaje_id AND p.estado_operativo = 'mantenimiento'
        AND EXISTS (SELECT 1 FROM ticket_mantenimiento previo
          JOIN reporte_punto rr ON rr.reporte_punto_id = previo.reporte_punto_id
          WHERE rr.punto_reciclaje_id = p.punto_reciclaje_id
            AND previo.estado_previo_punto IS NOT NULL
            AND previo.estado_previo_punto <> 'mantenimiento')
        AND NOT EXISTS (SELECT 1 FROM ticket_mantenimiento otro
          JOIN reporte_punto ro ON ro.reporte_punto_id = otro.reporte_punto_id
          WHERE ro.punto_reciclaje_id = p.punto_reciclaje_id AND otro.estado_ticket = 'en_proceso')`,
      [ticket.reporte_punto_id]);
    }
    await auditar(cliente, actor, accion, id, ticket, cambiado);
    return cambiado;
  });
}
