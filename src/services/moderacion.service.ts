import { pool, transaccion } from '../db.js';
import { ErrorApi } from '../lib/errors.js';
import type { FiltrosModeracion } from '../validators/moderacion.js';

export async function listarModeracion({ pagina, por_pagina, estado }: FiltrosModeracion) {
  const [conteos, filas] = await Promise.all([
    pool.query<{ pendientes: number; mantenidos: number; ocultos: number }>(`
      SELECT count(*) FILTER (WHERE estado_moderacion = 'pendiente')::int AS pendientes,
        count(*) FILTER (WHERE estado_moderacion = 'mantenido')::int AS mantenidos,
        count(*) FILTER (WHERE estado_moderacion = 'oculto')::int AS ocultos
      FROM calificacion_punto WHERE comentario IS NOT NULL AND btrim(comentario) <> ''`),
    pool.query(`
      SELECT c.calificacion_punto_id, c.punto_reciclaje_id, p.nombre_punto,
        c.usuario_id, c.puntuacion, c.comentario, c.fecha_calificacion,
        c.estado_moderacion, c.motivo_moderacion, c.moderado_por, c.moderado_en,
        count(a.alerta_calificacion_id)::int AS alertas
      FROM calificacion_punto c
      JOIN punto_reciclaje p USING (punto_reciclaje_id)
      LEFT JOIN alerta_calificacion a USING (calificacion_punto_id)
      WHERE c.estado_moderacion = $1 AND c.comentario IS NOT NULL
        AND btrim(c.comentario) <> ''
      GROUP BY c.calificacion_punto_id, p.punto_reciclaje_id
      ORDER BY count(a.alerta_calificacion_id) DESC, c.fecha_calificacion DESC,
        c.calificacion_punto_id DESC LIMIT $2 OFFSET $3`,
    [estado, por_pagina, (pagina - 1) * por_pagina]),
  ]);
  const porEstado = conteos.rows[0]!;
  const total = estado === 'pendiente' ? porEstado.pendientes
    : estado === 'mantenido' ? porEstado.mantenidos : porEstado.ocultos;
  return { datos: filas.rows, conteos: porEstado,
    paginacion: { pagina, por_pagina, total } };
}

type Comentario = {
  calificacion_punto_id: number;
  usuario_id: number;
  comentario: string | null;
  estado_moderacion: string;
  motivo_moderacion: string | null;
  moderado_por: number | null;
  moderado_en: Date | null;
};

export async function moderarComentario(id: number, accion: 'mantener' | 'ocultar',
  actor: number, motivo?: string) {
  return transaccion(async (cliente) => {
    const anterior = await cliente.query<Comentario>(
      'SELECT * FROM calificacion_punto WHERE calificacion_punto_id = $1 FOR UPDATE', [id]);
    const comentario = anterior.rows[0];
    if (!comentario) return null;
    if (!comentario.comentario?.trim()) {
      throw new ErrorApi(409, 'SIN_COMENTARIO', 'La calificación no tiene comentario para moderar');
    }
    if (comentario.estado_moderacion !== 'pendiente') {
      throw new ErrorApi(409, 'YA_MODERADO', 'El comentario ya fue moderado');
    }
    const cambio = await cliente.query<Comentario>(`
      UPDATE calificacion_punto SET estado_moderacion = $2,
        motivo_moderacion = $3, moderado_por = $4, moderado_en = now()
      WHERE calificacion_punto_id = $1 RETURNING *`,
    [id, accion === 'ocultar' ? 'oculto' : 'mantenido', motivo ?? null, actor]);
    await cliente.query(`INSERT INTO auditoria
      (usuario_id, accion, tabla, registro_id, antes, despues)
      VALUES ($1, $2, 'calificacion_punto', $3, $4::jsonb, $5::jsonb)`,
    [actor, accion, String(id), JSON.stringify(comentario), JSON.stringify(cambio.rows[0])]);
    return cambio.rows[0]!;
  });
}

/** Un usuario autenticado puede alertar un comentario ajeno solo una vez. */
export async function alertarComentario(id: number, actor: number, motivo: string) {
  return transaccion(async (cliente) => {
    const r = await cliente.query<Comentario>(
      'SELECT * FROM calificacion_punto WHERE calificacion_punto_id = $1 FOR SHARE', [id]);
    const comentario = r.rows[0];
    if (!comentario) return null;
    if (!comentario.comentario?.trim() || comentario.estado_moderacion === 'oculto') {
      throw new ErrorApi(409, 'NO_ALERTABLE', 'Este comentario no admite alertas');
    }
    if (comentario.usuario_id === actor) {
      throw new ErrorApi(403, 'ALERTA_PROPIA', 'No puedes alertar tu propio comentario');
    }
    const alerta = await cliente.query(`INSERT INTO alerta_calificacion
      (calificacion_punto_id, usuario_id, motivo) VALUES ($1, $2, $3)
      ON CONFLICT (calificacion_punto_id, usuario_id) DO NOTHING
      RETURNING alerta_calificacion_id`, [id, actor, motivo]);
    if (!alerta.rows[0]) throw new ErrorApi(409, 'ALERTA_REPETIDA', 'Ya alertaste este comentario');
    return { alerta_calificacion_id: alerta.rows[0].alerta_calificacion_id };
  });
}
