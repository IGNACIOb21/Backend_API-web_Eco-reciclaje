import { pool, transaccion } from '../db.js';
import { ErrorApi } from '../lib/errors.js';
import type { EditarPunto } from '../validators/puntos.js';

const COLUMNAS = ['nombre_punto', 'direccion_completa', 'comuna', 'coordenada_latitud',
  'coordenada_longitud', 'entidad_administradora_id', 'horario', 'contacto'] as const;

/** Detalle completo para editar sin perder horario, contacto ni categorías. Nunca incluye secreto QR. */
export async function detallePunto(id: number) {
  const r = await pool.query(
    `SELECT p.punto_reciclaje_id, p.nombre_punto, p.direccion_completa, p.comuna,
            p.coordenada_latitud::float8 AS coordenada_latitud,
            p.coordenada_longitud::float8 AS coordenada_longitud,
            p.entidad_administradora_id, p.horario, p.contacto,
            coalesce(array_agg(pc.categoria_residuo_id ORDER BY pc.categoria_residuo_id)
              FILTER (WHERE pc.categoria_residuo_id IS NOT NULL), '{}'::integer[]) AS materiales
     FROM punto_reciclaje p LEFT JOIN punto_categoria pc USING (punto_reciclaje_id)
     WHERE p.punto_reciclaje_id = $1
     GROUP BY p.punto_reciclaje_id`, [id]);
  return r.rows[0] ?? null;
}

/** Todo en una transacción: actualización, categorías y auditoría. */
export async function editarPunto(id: number, datos: EditarPunto, actor: number) {
  return transaccion(async (cliente) => {
    const anterior = await cliente.query('SELECT * FROM punto_reciclaje WHERE punto_reciclaje_id = $1 FOR UPDATE', [id]);
    if (!anterior.rows[0]) return null;

    if (datos.entidad_administradora_id !== undefined) {
      const entidad = await cliente.query('SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1', [datos.entidad_administradora_id]);
      if (!entidad.rowCount) throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La entidad no existe');
    }
    if (datos.materiales) {
      const categorias = await cliente.query<{ cantidad: number }>(
        'SELECT count(*)::int AS cantidad FROM categoria_residuo WHERE categoria_residuo_id = ANY($1::int[])', [datos.materiales]);
      if (categorias.rows[0]?.cantidad !== datos.materiales.length) {
        throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'Uno de los materiales no existe');
      }
    }

    const presentes = COLUMNAS.filter((campo) => Object.hasOwn(datos, campo));
    const valores = presentes.map((campo) => campo === 'horario' ? JSON.stringify(datos.horario) : datos[campo]);
    const cambios = presentes.map((campo, indice) => `${campo} = $${indice + 1}${campo === 'horario' ? '::jsonb' : ''}`);
    const actualizado = presentes.length
      ? (await cliente.query(
        `UPDATE punto_reciclaje SET ${cambios.join(', ')}, actualizado_en = now()
         WHERE punto_reciclaje_id = $${valores.length + 1} RETURNING *`, [...valores, id])).rows[0]
      : anterior.rows[0];

    if (datos.materiales) {
      await cliente.query('DELETE FROM punto_categoria WHERE punto_reciclaje_id = $1', [id]);
      await cliente.query(
        'INSERT INTO punto_categoria(punto_reciclaje_id, categoria_residuo_id) SELECT $1, unnest($2::int[])',
        [id, datos.materiales]);
      if (!presentes.length) {
        await cliente.query('UPDATE punto_reciclaje SET actualizado_en = now() WHERE punto_reciclaje_id = $1', [id]);
      }
    }
    await cliente.query(
      `INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, 'editar', 'punto_reciclaje', $2, $3::jsonb, $4::jsonb)`,
      [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify({ ...actualizado, materiales: datos.materiales })]);
    return { ...actualizado, ...(datos.materiales ? { materiales: datos.materiales } : {}) };
  });
}

interface Qr {
  punto_reciclaje_id: number;
  codigo: string;
  secreto: string;
  actualizado_en: Date;
}
const formatoQr = (qr: Qr) => ({
  codigo: qr.codigo,
  contenido: `rebin://punto/${qr.codigo}?s=${encodeURIComponent(qr.secreto)}&id=${qr.punto_reciclaje_id}`,
  actualizado_en: qr.actualizado_en,
});

/** Nunca usar estas operaciones fuera de rutas administrativas. */
export async function obtenerQr(id: number) {
  const r = await pool.query<Qr>(
    `SELECT q.punto_reciclaje_id, q.codigo, q.secreto, q.actualizado_en
     FROM punto_reciclaje p LEFT JOIN punto_qr q USING (punto_reciclaje_id)
     WHERE p.punto_reciclaje_id = $1`, [id]);
  if (!r.rowCount) return null;
  if (!r.rows[0]?.codigo) throw new ErrorApi(409, 'QR_FALTANTE', 'El punto no tiene QR; hay que completar la migración');
  return formatoQr(r.rows[0]);
}

export async function rotarQr(id: number, actor: number) {
  return transaccion(async (cliente) => {
    const punto = await cliente.query('SELECT 1 FROM punto_reciclaje WHERE punto_reciclaje_id = $1 FOR UPDATE', [id]);
    if (!punto.rowCount) return null;
    const r = await cliente.query<Qr>(
      `INSERT INTO punto_qr AS q(punto_reciclaje_id) VALUES ($1)
       ON CONFLICT (punto_reciclaje_id) DO UPDATE
       SET secreto = replace(gen_random_uuid()::text, '-', ''), actualizado_en = now()
       RETURNING punto_reciclaje_id, codigo, secreto, actualizado_en`, [id]);
    const qr = r.rows[0]!;
    // Auditar solo el código y la fecha; jamás el secreto ni la URL que lo contiene.
    await cliente.query(
      `INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, despues)
       VALUES ($1, 'rotar_qr', 'punto_qr', $2, $3::jsonb)`,
      [actor, String(id), JSON.stringify({ codigo: qr.codigo, actualizado_en: qr.actualizado_en })]);
    return formatoQr(qr);
  });
}
