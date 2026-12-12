import { pool, transaccion } from '../db.js';
import { ErrorApi } from '../lib/errors.js';
import type { FiltrosPuntos, NuevoPunto } from '../validators/puntos.js';

// Columnas públicas de un punto (mismo formato que tenía la API con Supabase).
const COLUMNAS_PUNTO = `
  p.punto_reciclaje_id, p.nombre_punto, p.direccion_completa, p.comuna,
  p.coordenada_latitud::float8 AS coordenada_latitud, p.coordenada_longitud::float8 AS coordenada_longitud,
  p.estado_operativo::text AS estado_operativo, p.entidad_administradora_id`;

export interface Punto {
  punto_reciclaje_id: number;
  nombre_punto: string;
  direccion_completa: string | null;
  comuna: string | null;
  coordenada_latitud: number;
  coordenada_longitud: number;
  estado_operativo: string;
  entidad_administradora_id: number | null;
}

// ---------- Consultas públicas ----------

export async function listarPuntos(pagina: number, limite: number): Promise<Punto[]> {
  const r = await pool.query<Punto>(
    `SELECT ${COLUMNAS_PUNTO} FROM punto_reciclaje p ORDER BY p.punto_reciclaje_id LIMIT $1 OFFSET $2`,
    [limite, (pagina - 1) * limite],
  );
  return r.rows;
}

export async function buscarPunto(id: number): Promise<Punto | null> {
  const r = await pool.query<Punto>(`SELECT ${COLUMNAS_PUNTO} FROM punto_reciclaje p WHERE p.punto_reciclaje_id = $1`, [id]);
  return r.rows[0] ?? null;
}

/** Materiales que recibe un punto, o null si el punto no existe. */
export async function materialesDelPunto(id: number) {
  const existe = await pool.query('SELECT 1 FROM punto_reciclaje WHERE punto_reciclaje_id = $1', [id]);
  if (!existe.rowCount) return null;
  const r = await pool.query(
    `SELECT c.categoria_residuo_id, c.codigo, c.nombre_categoria, c.codigo_color
       FROM punto_categoria pc JOIN categoria_residuo c ON c.categoria_residuo_id = pc.categoria_residuo_id
      WHERE pc.punto_reciclaje_id = $1
      ORDER BY c.nombre_categoria`,
    [id],
  );
  return r.rows;
}

export async function listarMateriales() {
  const r = await pool.query(
    `SELECT categoria_residuo_id, codigo, nombre_categoria, codigo_color, descripcion_categoria, destino_reciclaje
       FROM categoria_residuo WHERE activo ORDER BY nombre_categoria LIMIT 100`,
  );
  return r.rows;
}

export async function listarEntidades() {
  const r = await pool.query(
    `SELECT entidad_administradora_id, nombre_entidad, tipo_entidad::text AS tipo_entidad
       FROM entidad_administradora WHERE activo ORDER BY nombre_entidad LIMIT 100`,
  );
  return r.rows;
}

// ---------- Escrituras (solo administradores) ----------

const datosInvalidos = () =>
  new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La entidad o uno de los materiales no existen');

export async function crearPunto(p: NuevoPunto, actor: number): Promise<Punto & { materiales: number[] }> {
  return transaccion(async (c) => {
    const entidad = await c.query('SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1 AND activo', [
      p.entidad_administradora_id,
    ]);
    const materiales = await c.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM categoria_residuo WHERE categoria_residuo_id = ANY($1::int[]) AND activo',
      [p.materiales],
    );
    if (!entidad.rowCount || materiales.rows[0]!.n !== p.materiales.length) throw datosInvalidos();

    const r = await c.query<Punto>(
      `INSERT INTO punto_reciclaje AS p
         (nombre_punto, direccion_completa, comuna, coordenada_latitud, coordenada_longitud, entidad_administradora_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${COLUMNAS_PUNTO}`,
      [p.nombre_punto, p.direccion_completa, p.comuna, p.coordenada_latitud, p.coordenada_longitud, p.entidad_administradora_id],
    );
    const punto = r.rows[0]!;
    await c.query(
      `INSERT INTO punto_categoria (punto_reciclaje_id, categoria_residuo_id)
       SELECT $1, x FROM unnest($2::int[]) AS x`,
      [punto.punto_reciclaje_id, p.materiales],
    );
    await c.query(
      `INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, despues)
       VALUES ($1, 'crear', 'punto_reciclaje', $2, $3::jsonb)`,
      [actor, String(punto.punto_reciclaje_id), JSON.stringify({ ...punto, materiales: p.materiales })],
    );
    return { ...punto, materiales: p.materiales };
  });
}

/** Deja el punto "fuera_servicio" (deja de aparecer como disponible). null si no existe. */
export async function desactivarPunto(id: number, actor: number): Promise<Punto | null> {
  return transaccion(async (c) => {
    const anterior = await c.query('SELECT * FROM punto_reciclaje WHERE punto_reciclaje_id = $1 FOR UPDATE', [id]);
    if (!anterior.rowCount) return null;
    const r = await c.query<Punto>(
      `UPDATE punto_reciclaje AS p SET estado_operativo = 'fuera_servicio', actualizado_en = now()
       WHERE p.punto_reciclaje_id = $1 RETURNING ${COLUMNAS_PUNTO}`, [id]);
    await c.query(
      `INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, 'desactivar', 'punto_reciclaje', $2, $3::jsonb, $4::jsonb)`,
      [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0]!;
  });
}

/** Vuelve a "operativo" un punto fuera de servicio. null si no existe; 409 si no estaba desactivado. */
export async function reactivarPunto(id: number, actor: number): Promise<Punto | null> {
  return transaccion(async (c) => {
    const anterior = await c.query('SELECT * FROM punto_reciclaje WHERE punto_reciclaje_id = $1 FOR UPDATE', [id]);
    if (!anterior.rowCount) return null;
    if (anterior.rows[0].estado_operativo !== 'fuera_servicio') {
      throw new ErrorApi(409, 'PUNTO_NO_DESACTIVADO', 'El punto no está fuera de servicio');
    }
    const r = await c.query<Punto>(
      `UPDATE punto_reciclaje AS p SET estado_operativo = 'operativo', actualizado_en = now()
       WHERE p.punto_reciclaje_id = $1 RETURNING ${COLUMNAS_PUNTO}`, [id]);
    await c.query(
      `INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, 'reactivar', 'punto_reciclaje', $2, $3::jsonb, $4::jsonb)`,
      [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0]!;
  });
}

// ---------- Panel de administración ----------

const ORDEN_SQL: Record<FiltrosPuntos['orden'], string> = {
  // lower(): ordena sin distinguir mayúsculas, sea cual sea la configuración regional de la base.
  nombre: 'lower(p.nombre_punto) ASC',
  '-nombre': 'lower(p.nombre_punto) DESC',
  comuna: 'lower(p.comuna) ASC NULLS LAST, lower(p.nombre_punto) ASC',
  '-comuna': 'lower(p.comuna) DESC NULLS LAST, lower(p.nombre_punto) ASC',
  actualizado_en: 'p.actualizado_en ASC',
  '-actualizado_en': 'p.actualizado_en DESC',
};

const escaparLike = (texto: string) => texto.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Lista de puntos del panel, con filtros, búsqueda, orden y total para paginar. */
export async function listarPuntosPanel(f: FiltrosPuntos) {
  const parametros = [
    f.estado_operativo ?? null,
    f.comuna ?? null,
    f.categoria_residuo_id ?? null,
    f.buscar ? `%${escaparLike(f.buscar)}%` : null,
    f.entidad_administradora_id ?? null,
  ];
  const filtro = `
    WHERE ($1::text IS NULL OR p.estado_operativo::text = $1)
      AND ($2::text IS NULL OR p.comuna = $2)
      AND ($3::int IS NULL OR EXISTS (SELECT 1 FROM punto_categoria pc
                                       WHERE pc.punto_reciclaje_id = p.punto_reciclaje_id AND pc.categoria_residuo_id = $3))
       AND ($4::text IS NULL OR (p.nombre_punto || ' ' || coalesce(p.direccion_completa, '')) ILIKE $4)
       AND ($5::int IS NULL OR p.entidad_administradora_id = $5)`;

  // Las tres consultas son independientes: van en paralelo (cada una usa su propia conexión del pool).
  const total = pool.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM punto_reciclaje p ${filtro}`,
    parametros,
  );
  const filas = pool.query(
    `SELECT p.punto_reciclaje_id,
            p.nombre_punto AS nombre,
            coalesce(p.direccion_completa, '') AS direccion,
            coalesce(p.comuna, '') AS comuna,
            p.coordenada_latitud::float8 AS latitud,
            p.coordenada_longitud::float8 AS longitud,
            p.estado_operativo::text AS estado_operativo,
            p.entidad_administradora_id,
            e.nombre_entidad AS entidad_nombre,
            coalesce((SELECT json_agg(json_build_object('categoria_residuo_id', c.categoria_residuo_id,
                                                        'nombre', c.nombre_categoria) ORDER BY c.nombre_categoria)
                        FROM punto_categoria pc JOIN categoria_residuo c ON c.categoria_residuo_id = pc.categoria_residuo_id
                       WHERE pc.punto_reciclaje_id = p.punto_reciclaje_id), '[]'::json) AS categorias,
            p.actualizado_en
       FROM punto_reciclaje p
       LEFT JOIN entidad_administradora e ON e.entidad_administradora_id = p.entidad_administradora_id
       ${filtro}
      ORDER BY ${ORDEN_SQL[f.orden]}, p.punto_reciclaje_id
       LIMIT $6 OFFSET $7`,
    [...parametros, f.por_pagina, (f.pagina - 1) * f.por_pagina],
  );
  // Totales de toda la red (sin filtros) para las tarjetas de resumen del panel.
  const resumen = pool.query<{ total: number; operativos: number; desactivados: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE estado_operativo::text = 'operativo')::int AS operativos,
            count(*) FILTER (WHERE estado_operativo::text = 'fuera_servicio')::int AS desactivados
       FROM punto_reciclaje`,
  );
  const [t, r, s] = await Promise.all([total, filas, resumen]);
  return {
    datos: r.rows,
    paginacion: { pagina: f.pagina, por_pagina: f.por_pagina, total: t.rows[0]!.total },
    resumen: s.rows[0]!,
  };
}

export async function listarCategoriasPanel() {
  const r = await pool.query(
    `SELECT categoria_residuo_id, nombre_categoria AS nombre, codigo, icono, activo,
            descripcion_categoria, destino_reciclaje, coalesce(codigo_color, '#888888') AS codigo_color
       FROM categoria_residuo ORDER BY nombre_categoria`,
  );
  return r.rows;
}

export async function listarEntidadesPanel(pagina: number, porPagina: number, buscar?: string) {
  const filtro = `WHERE ($1::text IS NULL OR e.nombre_entidad ILIKE $1 ESCAPE '\\')`;
  const parametros = [buscar ? `%${escaparLike(buscar)}%` : null];
  const totalP = pool.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM entidad_administradora e ${filtro}`, parametros);
  const filas = pool.query(
    `SELECT e.entidad_administradora_id, e.nombre_entidad AS nombre, e.tipo_entidad::text AS tipo_entidad,
             e.correo_contacto, e.activo
       FROM entidad_administradora e
       ${filtro}
       ORDER BY e.nombre_entidad, e.entidad_administradora_id
       LIMIT $2 OFFSET $3`,
     [...parametros, porPagina, (pagina - 1) * porPagina],
  );
  const [total, r] = await Promise.all([totalP, filas]);
  return { datos: r.rows, paginacion: { pagina, por_pagina: porPagina, total: total.rows[0]!.total } };
}
