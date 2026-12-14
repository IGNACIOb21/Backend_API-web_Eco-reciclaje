import type pg from 'pg';
import { pool, transaccion, type Consulta } from '../db.js';
import { auditar, type ContextoAuditoria } from '../lib/auditoria.js';
import { ErrorApi, conflicto } from '../lib/errors.js';
import type { EditarNivel, EditarRegla, FiltrosReglas, NuevaRegla, VistaPrevia } from '../validators/reglas.js';

/** "Hoy" en Chile: las vigencias son fechas sin hora y se cuentan en la hora de Santiago. */
export const HOY_SQL = `(now() AT TIME ZONE 'America/Santiago')::date`;

/** Cerrojo para que dos cambios de reglas al mismo tiempo no creen un traslape entre los dos. */
const CERROJO_REGLAS = 7340002;

export interface Regla {
  regla_puntuacion_id: number;
  categoria_residuo_id: number;
  nombre_categoria: string;
  entidad_administradora_id: number | null;
  nombre_entidad: string | null;
  puntos_unitarios: number;
  fecha_inicio_vigencia: string;
  fecha_fin_vigencia: string | null;
  activa: boolean;
  vigente: boolean;
  reemplaza_a: number | null;
  depositos: number;
}

const COLUMNAS = `
  r.regla_puntuacion_id, r.categoria_residuo_id, c.nombre_categoria,
  r.entidad_administradora_id, e.nombre_entidad,
  r.puntos_unitarios,
  to_char(r.fecha_inicio_vigencia, 'YYYY-MM-DD') AS fecha_inicio_vigencia,
  to_char(r.fecha_fin_vigencia, 'YYYY-MM-DD') AS fecha_fin_vigencia,
  r.activa,
  (r.activa AND r.fecha_inicio_vigencia <= ${HOY_SQL} AND (r.fecha_fin_vigencia IS NULL OR r.fecha_fin_vigencia >= ${HOY_SQL})) AS vigente,
  r.reemplaza_a,
  (SELECT count(*)::int FROM reciclaje d WHERE d.regla_puntuacion_id = r.regla_puntuacion_id) AS depositos`;

const DESDE = `
  FROM regla_puntuacion r
  JOIN categoria_residuo c ON c.categoria_residuo_id = r.categoria_residuo_id
  LEFT JOIN entidad_administradora e ON e.entidad_administradora_id = r.entidad_administradora_id`;

// ---------- Consultas ----------

export async function listarReglas(f: FiltrosReglas) {
  const general = f.entidad_administradora_id === 'general';
  const parametros = [
    f.categoria_residuo_id ?? null,
    typeof f.entidad_administradora_id === 'number' ? f.entidad_administradora_id : null,
    general,
    f.activa ?? null,
    f.vigente_en ?? null,
  ];
  const filtro = `
    WHERE ($1::int IS NULL OR r.categoria_residuo_id = $1)
      AND ($2::int IS NULL OR r.entidad_administradora_id = $2)
      AND (NOT $3::boolean OR r.entidad_administradora_id IS NULL)
      AND ($4::boolean IS NULL OR r.activa = $4)
      AND ($5::date IS NULL OR (r.fecha_inicio_vigencia <= $5 AND (r.fecha_fin_vigencia IS NULL OR r.fecha_fin_vigencia >= $5)))`;
  const [t, r] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${DESDE} ${filtro}`, parametros),
    pool.query<Regla>(
      `SELECT ${COLUMNAS} ${DESDE} ${filtro}
        ORDER BY c.nombre_categoria, e.nombre_entidad NULLS FIRST, r.fecha_inicio_vigencia DESC, r.regla_puntuacion_id DESC
        LIMIT $6 OFFSET $7`,
      [...parametros, f.por_pagina, (f.pagina - 1) * f.por_pagina],
    ),
  ]);
  return { datos: r.rows, paginacion: { pagina: f.pagina, por_pagina: f.por_pagina, total: t.rows[0]!.total } };
}

export async function buscarRegla(id: number, db: Consulta = pool): Promise<Regla | null> {
  const r = await db.query<Regla>(`SELECT ${COLUMNAS} ${DESDE} WHERE r.regla_puntuacion_id = $1`, [id]);
  return r.rows[0] ?? null;
}

/**
 * La regla que se aplica a un depósito: la de la entidad del punto si tiene una vigente; si no, la general.
 * Es la misma regla que usa la vista previa del panel.
 */
export async function reglaVigente(
  db: Consulta,
  categoriaId: number,
  entidadId: number | null,
  fecha: string | null = null,
): Promise<{ regla_puntuacion_id: number; puntos_unitarios: number; entidad_administradora_id: number | null } | null> {
  const r = await db.query(
    `SELECT regla_puntuacion_id, puntos_unitarios, entidad_administradora_id
       FROM regla_puntuacion
      WHERE activa AND categoria_residuo_id = $1
        AND (entidad_administradora_id = $2 OR entidad_administradora_id IS NULL)
        AND fecha_inicio_vigencia <= coalesce($3::date, ${HOY_SQL})
        AND (fecha_fin_vigencia IS NULL OR fecha_fin_vigencia >= coalesce($3::date, ${HOY_SQL}))
      ORDER BY (entidad_administradora_id IS NULL), fecha_inicio_vigencia DESC
      LIMIT 1`,
    [categoriaId, entidadId, fecha],
  );
  return r.rows[0] ?? null;
}

/** "¿Cuántos puntos da 1 kg de plástico en la entidad X hoy?" */
export async function vistaPrevia(v: VistaPrevia) {
  const [regla, fecha] = await Promise.all([
    reglaVigente(pool, v.categoria_residuo_id, v.entidad_administradora_id ?? null, v.fecha ?? null),
    v.fecha ? Promise.resolve(v.fecha) : pool.query<{ hoy: string }>(`SELECT to_char(${HOY_SQL}, 'YYYY-MM-DD') AS hoy`).then((r) => r.rows[0]!.hoy),
  ]);
  return {
    categoria_residuo_id: v.categoria_residuo_id,
    entidad_administradora_id: v.entidad_administradora_id ?? null,
    fecha,
    cantidad: v.cantidad,
    regla: regla ? await buscarRegla(regla.regla_puntuacion_id) : null,
    /** true si se usa la regla general porque la entidad no tiene una propia. */
    usa_regla_general: !!regla && regla.entidad_administradora_id === null && v.entidad_administradora_id !== undefined,
    puntos: regla ? Math.floor(regla.puntos_unitarios * v.cantidad) : 0,
  };
}

// ---------- Cambios ----------

async function conCerrojo<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return transaccion(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [CERROJO_REGLAS]);
    return fn(c);
  });
}

const hoy = async (c: Consulta) => (await c.query<{ hoy: string }>(`SELECT to_char(${HOY_SQL}, 'YYYY-MM-DD') AS hoy`)).rows[0]!.hoy;

/** Suma o resta días a una fecha "AAAA-MM-DD". */
const sumarDias = (fecha: string, dias: number) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

/** 409 si otra regla ACTIVA de la misma categoría y entidad cubre algún día de [inicio, fin]. */
async function exigirSinTraslape(
  c: Consulta,
  r: { categoria: number; entidad: number | null; inicio: string; fin: string | null; excluir: number[] },
) {
  const choques = await c.query<{ regla_puntuacion_id: number; fecha_inicio_vigencia: string; fecha_fin_vigencia: string | null }>(
    `SELECT regla_puntuacion_id,
            to_char(fecha_inicio_vigencia, 'YYYY-MM-DD') AS fecha_inicio_vigencia,
            to_char(fecha_fin_vigencia, 'YYYY-MM-DD') AS fecha_fin_vigencia
       FROM regla_puntuacion
      WHERE activa AND categoria_residuo_id = $1 AND entidad_administradora_id IS NOT DISTINCT FROM $2
        AND regla_puntuacion_id <> ALL($5::int[])
        AND daterange(fecha_inicio_vigencia, fecha_fin_vigencia, '[]') && daterange($3::date, $4::date, '[]')
      ORDER BY fecha_inicio_vigencia`,
    [r.categoria, r.entidad, r.inicio, r.fin, r.excluir],
  );
  if (choques.rowCount) {
    const lista = choques.rows.map(
      (x) => `Regla ${x.regla_puntuacion_id} (${x.fecha_inicio_vigencia} a ${x.fecha_fin_vigencia ?? 'sin fin'})`,
    );
    throw new ErrorApi(409, 'REGLA_TRASLAPADA', `Ya hay una regla activa para esa categoría y entidad en esas fechas: ${lista.join(', ')}`, {
      traslapa_con: choques.rows.map((x) => String(x.regla_puntuacion_id)),
    });
  }
}

const enElPasado = () => new ErrorApi(422, 'VIGENCIA_EN_EL_PASADO', 'La vigencia no puede empezar ni terminar en el pasado: solo se cambian los depósitos futuros', {
  fecha_inicio_vigencia: ['Debe ser hoy o una fecha futura'],
});

export async function crearRegla(n: NuevaRegla, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const ref = await c.query<{ categoria: boolean; entidad: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM categoria_residuo WHERE categoria_residuo_id = $1) AS categoria,
              ($2::int IS NULL OR EXISTS (SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $2)) AS entidad`,
      [n.categoria_residuo_id, n.entidad_administradora_id],
    );
    if (!ref.rows[0]!.categoria || !ref.rows[0]!.entidad) {
      throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La categoría o la entidad no existen');
    }
    const h = await hoy(c);
    const inicio = n.fecha_inicio_vigencia ?? h;
    if (inicio < h) throw enElPasado();
    if (n.fecha_fin_vigencia && n.fecha_fin_vigencia < inicio) {
      throw new ErrorApi(422, 'DATOS_INVALIDOS', 'La vigencia no puede terminar antes de empezar', { fecha_fin_vigencia: ['Debe ser igual o posterior al inicio'] });
    }
    await exigirSinTraslape(c, { categoria: n.categoria_residuo_id, entidad: n.entidad_administradora_id, inicio, fin: n.fecha_fin_vigencia, excluir: [] });
    const r = await c.query<{ regla_puntuacion_id: number }>(
      `INSERT INTO regla_puntuacion (categoria_residuo_id, entidad_administradora_id, puntos_unitarios, fecha_inicio_vigencia, fecha_fin_vigencia)
       VALUES ($1, $2, $3, $4, $5) RETURNING regla_puntuacion_id`,
      [n.categoria_residuo_id, n.entidad_administradora_id, n.puntos_unitarios, inicio, n.fecha_fin_vigencia],
    );
    const id = r.rows[0]!.regla_puntuacion_id;
    const regla = (await buscarRegla(id, c))!;
    await auditar(c, ctx, 'regla_creada', 'regla_puntuacion', id, fotoRegla(regla));
    return regla;
  });
}

const fotoRegla = (r: Regla) => ({
  categoria_residuo_id: r.categoria_residuo_id,
  entidad_administradora_id: r.entidad_administradora_id,
  puntos_unitarios: r.puntos_unitarios,
  fecha_inicio_vigencia: r.fecha_inicio_vigencia,
  fecha_fin_vigencia: r.fecha_fin_vigencia,
  activa: r.activa,
});

/**
 * Edita una regla sin cambiar el pasado:
 * - Si la regla todavía no empieza, se edita tal cual.
 * - Si ya empezó y cambian los puntos, NO se toca: se cierra (vigente hasta ayer, o se desactiva si empezó hoy)
 *   y se crea una versión nueva desde hoy con los puntos nuevos. Los depósitos ya hechos guardan sus puntos.
 * - Si ya empezó y solo cambia la fecha de término, se acepta mientras no quede en el pasado.
 * Devuelve { regla, versionada } o null si no existe.
 */
export async function editarRegla(id: number, e: EditarRegla, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const actual = await buscarRegla(id, c);
    if (!actual) return null;
    await c.query('SELECT 1 FROM regla_puntuacion WHERE regla_puntuacion_id = $1 FOR UPDATE', [id]);
    if (!actual.activa) throw conflicto('REGLA_INACTIVA', 'La regla está desactivada: reactívala antes de editarla');
    const h = await hoy(c);
    const yaEmpezo = actual.fecha_inicio_vigencia <= h;
    const fin = e.fecha_fin_vigencia !== undefined ? e.fecha_fin_vigencia : actual.fecha_fin_vigencia;
    if (yaEmpezo && actual.fecha_fin_vigencia !== null && actual.fecha_fin_vigencia < h) {
      throw conflicto('REGLA_VENCIDA', 'La regla ya terminó su vigencia: crea una regla nueva');
    }

    const cambiaPuntos = e.puntos_unitarios !== undefined && e.puntos_unitarios !== actual.puntos_unitarios;

    if (!yaEmpezo || (!cambiaPuntos && e.fecha_inicio_vigencia === undefined)) {
      // Edición directa: regla futura, o regla en curso a la que solo se le cambia el término.
      const inicio = yaEmpezo ? actual.fecha_inicio_vigencia : e.fecha_inicio_vigencia ?? actual.fecha_inicio_vigencia;
      if (!yaEmpezo && inicio < h) throw enElPasado();
      if (fin !== null && fin < (yaEmpezo ? h : inicio)) {
        throw new ErrorApi(422, 'DATOS_INVALIDOS', 'La fecha de término no puede quedar en el pasado ni antes del inicio', {
          fecha_fin_vigencia: ['Revisa la fecha de término'],
        });
      }
      await exigirSinTraslape(c, { categoria: actual.categoria_residuo_id, entidad: actual.entidad_administradora_id, inicio, fin, excluir: [id] });
      await c.query(
        `UPDATE regla_puntuacion SET puntos_unitarios = $2, fecha_inicio_vigencia = $3, fecha_fin_vigencia = $4 WHERE regla_puntuacion_id = $1`,
        [id, e.puntos_unitarios ?? actual.puntos_unitarios, inicio, fin],
      );
      const regla = (await buscarRegla(id, c))!;
      await auditar(c, ctx, 'regla_editada', 'regla_puntuacion', id, fotoRegla(regla), fotoRegla(actual));
      return { regla, versionada: false };
    }

    // Versión nueva desde hoy (o desde la fecha futura indicada). La regla anterior se cierra.
    const inicioNueva = e.fecha_inicio_vigencia ?? h;
    if (inicioNueva < h) throw enElPasado();
    if (fin !== null && fin < inicioNueva) {
      throw new ErrorApi(422, 'DATOS_INVALIDOS', 'La vigencia no puede terminar antes de empezar', { fecha_fin_vigencia: ['Revisa la fecha de término'] });
    }
    const finAnterior = sumarDias(inicioNueva, -1);
    if (finAnterior < actual.fecha_inicio_vigencia) {
      // Empezó hoy mismo: no se puede cerrar "ayer", así que la anterior se desactiva (queda en el historial).
      await c.query('UPDATE regla_puntuacion SET activa = false WHERE regla_puntuacion_id = $1', [id]);
    } else {
      await c.query('UPDATE regla_puntuacion SET fecha_fin_vigencia = $2 WHERE regla_puntuacion_id = $1', [id, finAnterior]);
    }
    await exigirSinTraslape(c, {
      categoria: actual.categoria_residuo_id,
      entidad: actual.entidad_administradora_id,
      inicio: inicioNueva,
      fin,
      excluir: [id],
    });
    const r = await c.query<{ regla_puntuacion_id: number }>(
      `INSERT INTO regla_puntuacion (categoria_residuo_id, entidad_administradora_id, puntos_unitarios, fecha_inicio_vigencia, fecha_fin_vigencia, reemplaza_a)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING regla_puntuacion_id`,
      [actual.categoria_residuo_id, actual.entidad_administradora_id, e.puntos_unitarios ?? actual.puntos_unitarios, inicioNueva, fin, id],
    );
    const nuevaId = r.rows[0]!.regla_puntuacion_id;
    const anterior = (await buscarRegla(id, c))!;
    const regla = (await buscarRegla(nuevaId, c))!;
    await auditar(c, ctx, 'regla_cerrada', 'regla_puntuacion', id, fotoRegla(anterior), fotoRegla(actual));
    await auditar(c, ctx, 'regla_creada', 'regla_puntuacion', nuevaId, { ...fotoRegla(regla), reemplaza_a: id });
    return { regla, versionada: true };
  });
}

export async function desactivarRegla(id: number, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const actual = await buscarRegla(id, c);
    if (!actual) return null;
    if (!actual.activa) throw conflicto('REGLA_YA_DESACTIVADA', 'La regla ya está desactivada');
    await c.query('UPDATE regla_puntuacion SET activa = false WHERE regla_puntuacion_id = $1', [id]);
    await auditar(c, ctx, 'regla_desactivada', 'regla_puntuacion', id, { activa: false }, { activa: true });
    return buscarRegla(id, c);
  });
}

export async function reactivarRegla(id: number, ctx: ContextoAuditoria) {
  return conCerrojo(async (c) => {
    const actual = await buscarRegla(id, c);
    if (!actual) return null;
    if (actual.activa) throw conflicto('REGLA_YA_ACTIVA', 'La regla ya está activa');
    await exigirSinTraslape(c, {
      categoria: actual.categoria_residuo_id,
      entidad: actual.entidad_administradora_id,
      inicio: actual.fecha_inicio_vigencia,
      fin: actual.fecha_fin_vigencia,
      excluir: [id],
    });
    await c.query('UPDATE regla_puntuacion SET activa = true WHERE regla_puntuacion_id = $1', [id]);
    await auditar(c, ctx, 'regla_reactivada', 'regla_puntuacion', id, { activa: true }, { activa: false });
    return buscarRegla(id, c);
  });
}

// ---------- Niveles ----------

const COLUMNAS_NIVEL = 'nivel_id, nombre, puntos_minimos, descripcion';

export async function listarNiveles() {
  const r = await pool.query(`SELECT ${COLUMNAS_NIVEL} FROM nivel ORDER BY puntos_minimos`);
  return r.rows;
}

export async function editarNivel(id: number, e: EditarNivel, ctx: ContextoAuditoria) {
  return transaccion(async (c) => {
    const previo = await c.query(`SELECT ${COLUMNAS_NIVEL} FROM nivel WHERE nivel_id = $1 FOR UPDATE`, [id]);
    const antes = previo.rows[0];
    if (!antes) return null;
    // El primer nivel debe partir en 0: si no, quien recién empieza no tendría nivel.
    if (e.puntos_minimos !== undefined && e.puntos_minimos !== 0) {
      const primero = await c.query<{ nivel_id: number }>('SELECT nivel_id FROM nivel ORDER BY puntos_minimos LIMIT 1');
      const otroEnCero = await c.query('SELECT 1 FROM nivel WHERE puntos_minimos = 0 AND nivel_id <> $1', [id]);
      if (primero.rows[0]?.nivel_id === id && !otroEnCero.rowCount) {
        throw new ErrorApi(422, 'DATOS_INVALIDOS', 'El primer nivel debe partir en 0 puntos', { puntos_minimos: ['El primer nivel debe ser 0'] });
      }
    }
    try {
      await c.query('SAVEPOINT nivel');
      const r = await c.query(
        `UPDATE nivel SET nombre = coalesce($2, nombre), puntos_minimos = coalesce($3, puntos_minimos),
                          descripcion = CASE WHEN $5::boolean THEN $4 ELSE descripcion END
          WHERE nivel_id = $1 RETURNING ${COLUMNAS_NIVEL}`,
        [id, e.nombre ?? null, e.puntos_minimos ?? null, e.descripcion ?? null, e.descripcion !== undefined],
      );
      const despues = r.rows[0];
      await auditar(c, ctx, 'nivel_editado', 'nivel', id, despues, antes);
      return despues;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw conflicto('NIVEL_DUPLICADO', 'Ya hay otro nivel con ese nombre o con esos puntos mínimos');
      }
      throw err;
    }
  });
}
