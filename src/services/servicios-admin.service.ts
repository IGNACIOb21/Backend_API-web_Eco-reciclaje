import { pool, transaccion } from '../db.js';
import { conflicto } from '../lib/errors.js';
import type { EditarServicio, FiltrosServicios, NuevoServicio } from '../validators/servicios.js';

const CAMPOS = ['nombre', 'contacto', 'descripcion', 'comunas', 'materiales',
  'retira_a_domicilio', 'horario'] as const;
type Estado = 'pendiente' | 'activo' | 'rechazado' | 'inactivo';

export async function listarServicios({ estado, pagina, por_pagina }: FiltrosServicios) {
  const [total, filas] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM servicio_tercero
      WHERE ($1::text IS NULL OR estado = $1)`, [estado ?? null]),
    pool.query(`SELECT * FROM servicio_tercero
      WHERE ($1::text IS NULL OR estado = $1)
      ORDER BY fecha_registro DESC, servicio_tercero_id DESC LIMIT $2 OFFSET $3`,
    [estado ?? null, por_pagina, (pagina - 1) * por_pagina]),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: total.rows[0]!.total } };
}

export async function detalleServicio(id: number) {
  const r = await pool.query('SELECT * FROM servicio_tercero WHERE servicio_tercero_id = $1', [id]);
  return r.rows[0] ?? null;
}

export async function crearServicio(datos: NuevoServicio, actor: number) {
  return transaccion(async (c) => {
    const r = await c.query(`INSERT INTO servicio_tercero(${CAMPOS.join(',')}, estado)
      VALUES (${CAMPOS.map((_, i) => `$${i + 1}`).join(',')}, 'activo') RETURNING *`,
    CAMPOS.map((campo) => datos[campo]));
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,despues)
      VALUES ($1,'crear','servicio_tercero',$2,$3::jsonb)`,
    [actor, String(r.rows[0].servicio_tercero_id), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function editarServicio(id: number, datos: EditarServicio, actor: number) {
  return transaccion(async (c) => {
    const anterior = await c.query(`SELECT * FROM servicio_tercero
      WHERE servicio_tercero_id = $1 FOR UPDATE`, [id]);
    if (!anterior.rowCount) return null;
    if (anterior.rows[0].estado === 'pendiente' || anterior.rows[0].estado === 'rechazado') {
      throw conflicto('SERVICIO_NO_EDITABLE', 'Revisa la propuesta antes de modificarla');
    }
    const campos = CAMPOS.filter((campo) => datos[campo] !== undefined);
    const r = await c.query(`UPDATE servicio_tercero SET ${campos.map((campo, i) =>
      `${campo} = $${i + 2}`).join(',')} WHERE servicio_tercero_id = $1 RETURNING *`,
    [id, ...campos.map((campo) => datos[campo])]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,'editar','servicio_tercero',$2,$3::jsonb,$4::jsonb)`,
    [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function cambiarEstado(id: number, accion: 'aprobar' | 'rechazar' | 'desactivar' | 'reactivar',
  actor: number, motivo?: string) {
  const transiciones: Record<typeof accion, [Estado, Estado]> = {
    aprobar: ['pendiente', 'activo'], rechazar: ['pendiente', 'rechazado'],
    desactivar: ['activo', 'inactivo'], reactivar: ['inactivo', 'activo'],
  };
  return transaccion(async (c) => {
    const anterior = await c.query(`SELECT * FROM servicio_tercero
      WHERE servicio_tercero_id = $1 FOR UPDATE`, [id]);
    if (!anterior.rowCount) return null;
    const [origen, destino] = transiciones[accion];
    if (anterior.rows[0].estado !== origen) {
      throw conflicto('ESTADO_SERVICIO_INVALIDO', `Solo se puede ${accion} un servicio ${origen}`);
    }
    const r = await c.query(`UPDATE servicio_tercero SET estado = $2, motivo_rechazo = $3
      WHERE servicio_tercero_id = $1 RETURNING *`,
    [id, destino, accion === 'rechazar' ? motivo : null]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,$2,'servicio_tercero',$3,$4::jsonb,$5::jsonb)`,
    [actor, accion, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}
