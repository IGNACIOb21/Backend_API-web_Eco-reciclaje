import { pool, transaccion } from '../db.js';
import { ErrorApi } from '../lib/errors.js';
import type { EditarBeneficio, FiltrosCanjes, NuevoBeneficio, PaginaBeneficios } from '../validators/canjes.js';

/** Vistas administrativas paginadas. No se aceptan nombres de columnas ni SQL del cliente. */
export async function listarBeneficios({ pagina, por_pagina }: PaginaBeneficios) {
  const [total, filas] = await Promise.all([
    pool.query<{ total: number }>('SELECT count(*)::int AS total FROM canjeo_beneficio'),
    pool.query(
      `SELECT b.canjeo_beneficio_id, b.nombre_beneficio, b.descripcion, b.costo_puntos,
              b.cantidad_disponible, b.entidad_administradora_id, b.activo,
              e.nombre_entidad AS entidad_nombre
         FROM canjeo_beneficio b
         JOIN entidad_administradora e USING (entidad_administradora_id)
        ORDER BY b.canjeo_beneficio_id DESC LIMIT $1 OFFSET $2`,
      [por_pagina, (pagina - 1) * por_pagina],
    ),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: total.rows[0]!.total } };
}

const CAMPOS_BENEFICIO = ['nombre_beneficio', 'descripcion', 'costo_puntos',
  'cantidad_disponible', 'entidad_administradora_id'] as const;

export async function crearBeneficio(datos: NuevoBeneficio, actor: number) {
  return transaccion(async (cliente) => {
    const entidad = await cliente.query(
      'SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1',
      [datos.entidad_administradora_id],
    );
    if (!entidad.rowCount) throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La entidad no existe');
    const r = await cliente.query(
      `INSERT INTO canjeo_beneficio (${CAMPOS_BENEFICIO.join(', ')})
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      CAMPOS_BENEFICIO.map((campo) => datos[campo]),
    );
    await cliente.query(
      `INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, despues)
       VALUES ($1, 'crear', 'canjeo_beneficio', $2, $3::jsonb)`,
      [actor, String(r.rows[0].canjeo_beneficio_id), JSON.stringify(r.rows[0])],
    );
    return r.rows[0];
  });
}

export async function editarBeneficio(id: number, datos: EditarBeneficio, actor: number) {
  return transaccion(async (cliente) => {
    const anterior = await cliente.query(
      'SELECT * FROM canjeo_beneficio WHERE canjeo_beneficio_id = $1 FOR UPDATE', [id],
    );
    if (!anterior.rows[0]) return null;
    if (datos.entidad_administradora_id !== undefined) {
      const entidad = await cliente.query(
        'SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1',
        [datos.entidad_administradora_id],
      );
      if (!entidad.rowCount) throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La entidad no existe');
    }
    const campos = CAMPOS_BENEFICIO.filter((campo) => datos[campo] !== undefined);
    const r = await cliente.query(
      `UPDATE canjeo_beneficio SET ${campos.map((campo, i) => `${campo} = $${i + 2}`).join(', ')}
       WHERE canjeo_beneficio_id = $1 RETURNING *`,
      [id, ...campos.map((campo) => datos[campo])],
    );
    await cliente.query(
      `INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, 'editar', 'canjeo_beneficio', $2, $3::jsonb, $4::jsonb)`,
      [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])],
    );
    return r.rows[0];
  });
}

export async function cambiarEstadoBeneficio(id: number, activo: boolean, actor: number) {
  return transaccion(async (cliente) => {
    const anterior = await cliente.query(
      'SELECT * FROM canjeo_beneficio WHERE canjeo_beneficio_id = $1 FOR UPDATE', [id],
    );
    if (!anterior.rows[0]) return null;
    if (anterior.rows[0].activo === activo) {
      throw new ErrorApi(409, 'ESTADO_SIN_CAMBIOS', 'El beneficio ya tiene ese estado');
    }
    const r = await cliente.query(
      'UPDATE canjeo_beneficio SET activo = $2 WHERE canjeo_beneficio_id = $1 RETURNING *', [id, activo],
    );
    await cliente.query(
      `INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, $2, 'canjeo_beneficio', $3, $4::jsonb, $5::jsonb)`,
      [actor, activo ? 'reactivar' : 'desactivar', String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])],
    );
    return r.rows[0];
  });
}

export async function listarCanjes({ pagina, por_pagina, estado }: FiltrosCanjes) {
  const valores = [estado ?? null];
  const filtro = 'WHERE ($1::text IS NULL OR c.estado_canje::text = $1)';
  const [total, filas] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM canjeo c ${filtro}`, valores),
    pool.query(
      `SELECT c.canjeo_id, c.usuario_id, c.canjeo_beneficio_id, b.nombre_beneficio,
              c.estado_canje, c.fecha, c.codigo_canje, c.fecha_validacion,
              c.validado_por, c.motivo_cancelacion
         FROM canjeo c JOIN canjeo_beneficio b USING (canjeo_beneficio_id)
         ${filtro}
        ORDER BY c.fecha DESC, c.canjeo_id DESC LIMIT $2 OFFSET $3`,
      [...valores, por_pagina, (pagina - 1) * por_pagina],
    ),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: total.rows[0]!.total } };
}

export async function detalleCanje(id: number) {
  const r = await pool.query(
    `SELECT c.canjeo_id, c.usuario_id, c.canjeo_beneficio_id, b.nombre_beneficio,
            b.costo_puntos, b.entidad_administradora_id, c.estado_canje,
            c.fecha, c.codigo_canje, c.fecha_validacion, c.validado_por, c.motivo_cancelacion
       FROM canjeo c JOIN canjeo_beneficio b USING (canjeo_beneficio_id)
      WHERE c.canjeo_id = $1`, [id],
  );
  return r.rows[0] ?? null;
}
