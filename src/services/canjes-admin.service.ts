import { pool } from '../db.js';
import type { FiltrosCanjes, PaginaBeneficios } from '../validators/canjes.js';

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
