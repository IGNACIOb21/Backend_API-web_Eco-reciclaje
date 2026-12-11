import { pool, transaccion } from '../db.js';
import { ErrorApi } from '../lib/errors.js';
import type { NuevoPunto } from '../validators/puntos.js';
import type { FiltrosSugerencias } from '../validators/sugerencias.js';

// No devolver ruta_foto privada antes de F2-07.
const COLUMNAS = `s.sugerencia_punto_id, s.usuario_id, s.nombre_punto,
  s.direccion_completa, s.comuna,
  s.coordenada_latitud::float8 AS coordenada_latitud,
  s.coordenada_longitud::float8 AS coordenada_longitud,
  s.categorias, s.comentario, (s.ruta_foto IS NOT NULL) AS foto_disponible,
  s.estado, s.motivo_rechazo, s.punto_reciclaje_id, s.revisado_por,
  s.revisado_en, s.fecha_sugerencia`;

export async function listarSugerencias({ pagina, por_pagina, estado }: FiltrosSugerencias) {
  const [total, filas] = await Promise.all([
    pool.query<{ total: number }>('SELECT count(*)::int AS total FROM sugerencia_punto WHERE estado = $1', [estado]),
    pool.query(`SELECT ${COLUMNAS} FROM sugerencia_punto s WHERE s.estado = $1
      ORDER BY s.fecha_sugerencia DESC, s.sugerencia_punto_id DESC
      LIMIT $2 OFFSET $3`, [estado, por_pagina, (pagina - 1) * por_pagina]),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: total.rows[0]!.total } };
}

export async function detalleSugerencia(id: number) {
  const r = await pool.query(`SELECT ${COLUMNAS} FROM sugerencia_punto s
    WHERE s.sugerencia_punto_id = $1`, [id]);
  return r.rows[0] ?? null;
}

type Sugerencia = {
  sugerencia_punto_id: number;
  usuario_id: number | null;
  estado: string;
  ruta_foto: string | null;
};
async function notificar(c: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  usuario: number | null, mensaje: string) {
  if (usuario !== null) await c.query(`INSERT INTO notificacion
    (usuario_id, tipo_notificacion, mensaje) VALUES ($1, 'sugerencia_punto', $2)`, [usuario, mensaje]);
}

export async function aprobarSugerencia(id: number, punto: NuevoPunto, actor: number) {
  return transaccion(async (c) => {
    const anterior = await c.query<Sugerencia>(
      'SELECT * FROM sugerencia_punto WHERE sugerencia_punto_id = $1 FOR UPDATE', [id]);
    const sugerencia = anterior.rows[0];
    if (!sugerencia) return null;
    if (sugerencia.estado !== 'pendiente') {
      throw new ErrorApi(409, 'SUGERENCIA_REVISADA', 'La sugerencia ya fue revisada');
    }
    const entidad = await c.query(
      'SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1 AND activo',
      [punto.entidad_administradora_id]);
    const categorias = await c.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM categoria_residuo WHERE categoria_residuo_id = ANY($1::int[]) AND activo',
      [punto.materiales]);
    if (!entidad.rowCount || categorias.rows[0]?.total !== punto.materiales.length) {
      throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La entidad o alguna categoría no está activa');
    }
    // Mismo contrato del alta de puntos, dentro de esta única transacción.
    // El trigger existente de F3-01 crea el QR; no se expone el secreto.
    const creado = await c.query<{ punto_reciclaje_id: number }>(`INSERT INTO punto_reciclaje
      (nombre_punto, direccion_completa, comuna, coordenada_latitud,
       coordenada_longitud, entidad_administradora_id)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING punto_reciclaje_id`,
    [punto.nombre_punto, punto.direccion_completa, punto.comuna,
      punto.coordenada_latitud, punto.coordenada_longitud, punto.entidad_administradora_id]);
    const puntoId = creado.rows[0]!.punto_reciclaje_id;
    await c.query(`INSERT INTO punto_categoria(punto_reciclaje_id, categoria_residuo_id)
      SELECT $1, x FROM unnest($2::int[]) AS x`, [puntoId, punto.materiales]);
    const revisada = await c.query(`UPDATE sugerencia_punto
      SET estado = 'aprobada', motivo_rechazo = NULL, punto_reciclaje_id = $2,
        revisado_por = $3, revisado_en = now()
      WHERE sugerencia_punto_id = $1 RETURNING sugerencia_punto_id, estado, punto_reciclaje_id`,
    [id, puntoId, actor]);
    await notificar(c, sugerencia.usuario_id,
      `Tu sugerencia de punto #${id} fue aprobada. Punto creado #${puntoId}.`);
    await c.query(`INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, despues)
      VALUES ($1, 'crear', 'punto_reciclaje', $2, $3::jsonb)`,
    [actor, String(puntoId), JSON.stringify({ ...punto, punto_reciclaje_id: puntoId })]);
    await c.query(`INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, antes, despues)
      VALUES ($1, 'aprobar', 'sugerencia_punto', $2, $3::jsonb, $4::jsonb)`,
    [actor, String(id), JSON.stringify({ ...sugerencia, ruta_foto: undefined }),
      JSON.stringify(revisada.rows[0])]);
    return revisada.rows[0];
  });
}

export async function rechazarSugerencia(id: number, motivo: string, actor: number) {
  return transaccion(async (c) => {
    const anterior = await c.query<Sugerencia>(
      'SELECT * FROM sugerencia_punto WHERE sugerencia_punto_id = $1 FOR UPDATE', [id]);
    const sugerencia = anterior.rows[0];
    if (!sugerencia) return null;
    if (sugerencia.estado !== 'pendiente') {
      throw new ErrorApi(409, 'SUGERENCIA_REVISADA', 'La sugerencia ya fue revisada');
    }
    const revisada = await c.query(`UPDATE sugerencia_punto
      SET estado = 'rechazada', motivo_rechazo = $2, revisado_por = $3, revisado_en = now()
      WHERE sugerencia_punto_id = $1 RETURNING sugerencia_punto_id, estado, motivo_rechazo`,
    [id, motivo, actor]);
    await notificar(c, sugerencia.usuario_id,
      `Tu sugerencia de punto #${id} fue rechazada. Motivo: ${motivo}`);
    await c.query(`INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, antes, despues)
      VALUES ($1, 'rechazar', 'sugerencia_punto', $2, $3::jsonb, $4::jsonb)`,
    [actor, String(id), JSON.stringify({ ...sugerencia, ruta_foto: undefined }),
      JSON.stringify(revisada.rows[0])]);
    return revisada.rows[0];
  });
}
