import { pool, transaccion } from '../db.js';
import { conflicto, ErrorApi } from '../lib/errors.js';
import type { EditarEvento, FiltrosEventos, NuevoEvento } from '../validators/eventos.js';

const CAMPOS = ['entidad_administradora_id', 'punto_reciclaje_id', 'nombre_evento',
  'descripcion', 'lugar', 'fecha_inicio', 'fecha_fin', 'cupos', 'puntos_bonificacion'] as const;
const COLUMNAS = `e.*, (SELECT count(*)::int FROM evento_usuario eu
  WHERE eu.evento_reciclaje_id = e.evento_reciclaje_id) AS inscritos`;
const verificarFechas = (inicio: string, fin: string) => {
  if (fin < inicio) throw new ErrorApi(422, 'FECHAS_INVALIDAS', 'La fecha final precede a la inicial');
};

export async function listarEventos({ pagina, por_pagina }: FiltrosEventos) {
  const [conteo, filas] = await Promise.all([
    pool.query<{ total: number }>('SELECT count(*)::int AS total FROM evento_reciclaje'),
    pool.query(`SELECT ${COLUMNAS} FROM evento_reciclaje e ORDER BY e.fecha_inicio DESC,
      e.evento_reciclaje_id DESC LIMIT $1 OFFSET $2`, [por_pagina, (pagina - 1) * por_pagina]),
  ]);
  return { datos: filas.rows, paginacion: { pagina, por_pagina, total: conteo.rows[0]!.total } };
}

export async function detalleEvento(id: number) {
  const r = await pool.query(`SELECT ${COLUMNAS} FROM evento_reciclaje e
    WHERE e.evento_reciclaje_id = $1`, [id]);
  if (!r.rowCount) return null;
  const inscritos = await pool.query(`SELECT usuario_id, fecha_inscripcion FROM evento_usuario
    WHERE evento_reciclaje_id = $1 ORDER BY fecha_inscripcion, usuario_id`, [id]);
  return { ...r.rows[0], usuarios_inscritos: inscritos.rows };
}

async function referencias(c: { query: (sql: string, params: unknown[]) => Promise<{
  rowCount: number | null;
}> }, entidad: number, punto: number | null) {
  const e = await c.query('SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1 AND activo',
    [entidad]);
  if (!e.rowCount) throw new ErrorApi(422, 'ENTIDAD_INVALIDA', 'Entidad inexistente o inactiva');
  if (punto !== null) {
    const p = await c.query(`SELECT 1 FROM punto_reciclaje
      WHERE punto_reciclaje_id = $1 AND entidad_administradora_id = $2`,
    [punto, entidad]);
    if (!p.rowCount) throw new ErrorApi(422, 'PUNTO_INVALIDO', 'El punto no pertenece a la entidad');
  }
}

export async function crearEvento(datos: NuevoEvento, actor: number) {
  return transaccion(async (c) => {
    verificarFechas(datos.fecha_inicio, datos.fecha_fin);
    await referencias(c, datos.entidad_administradora_id, datos.punto_reciclaje_id);
    const r = await c.query(`INSERT INTO evento_reciclaje(${CAMPOS.join(',')})
      VALUES (${CAMPOS.map((_, i) => `$${i + 1}`).join(',')})
      RETURNING *`, CAMPOS.map((campo) => datos[campo]));
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,despues)
      VALUES ($1,'crear','evento_reciclaje',$2,$3::jsonb)`,
    [actor, String(r.rows[0].evento_reciclaje_id), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function editarEvento(id: number, datos: EditarEvento, actor: number) {
  return transaccion(async (c) => {
    const anterior = await c.query('SELECT * FROM evento_reciclaje WHERE evento_reciclaje_id = $1 FOR UPDATE', [id]);
    if (!anterior.rowCount) return null;
    const actual = { ...anterior.rows[0], ...datos };
    verificarFechas(new Date(actual.fecha_inicio).toISOString(), new Date(actual.fecha_fin).toISOString());
    await referencias(c, actual.entidad_administradora_id, actual.punto_reciclaje_id);
    if (actual.cupos !== null) {
      const inscritos = await c.query<{ total: number }>(`SELECT count(*)::int AS total FROM evento_usuario
        WHERE evento_reciclaje_id = $1`, [id]);
      if (actual.cupos < inscritos.rows[0]!.total) {
        throw conflicto('CUPOS_INSUFICIENTES', 'El aforo no puede ser menor que los inscritos');
      }
    }
    const campos = CAMPOS.filter((campo) => datos[campo] !== undefined);
    const r = await c.query(`UPDATE evento_reciclaje SET ${campos.map((campo, i) =>
      `${campo} = $${i + 2}`).join(',')} WHERE evento_reciclaje_id = $1 RETURNING *`,
    [id, ...campos.map((campo) => datos[campo])]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,'editar','evento_reciclaje',$2,$3::jsonb,$4::jsonb)`,
    [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function eliminarEvento(id: number, actor: number) {
  return transaccion(async (c) => {
    const anterior = await c.query('SELECT * FROM evento_reciclaje WHERE evento_reciclaje_id = $1 FOR UPDATE', [id]);
    if (!anterior.rowCount) return null;
    const inscritos = await c.query('SELECT 1 FROM evento_usuario WHERE evento_reciclaje_id = $1 LIMIT 1', [id]);
    if (inscritos.rowCount) throw conflicto('EVENTO_CON_INSCRITOS', 'No se elimina un evento con inscritos');
    await c.query('DELETE FROM evento_reciclaje WHERE evento_reciclaje_id = $1', [id]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes)
      VALUES ($1,'eliminar','evento_reciclaje',$2,$3::jsonb)`,
    [actor, String(id), JSON.stringify(anterior.rows[0])]);
    return { evento_reciclaje_id: id };
  });
}
