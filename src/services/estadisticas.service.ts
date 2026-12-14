/**
 * F3-18: cifras agregadas para el dashboard. Todas las fechas se cuentan en la hora de Chile.
 *
 * Definiciones (las mismas que se verifican a mano en tests/estadisticas.test.ts):
 * - Reciclajes / artículos / kilos: depósitos del periodo que NO fueron rechazados.
 * - Usuarios activos: usuarios distintos con al menos un depósito no rechazado en el periodo.
 * - Puntos emitidos: puntos de esos depósitos (+ recompensas por logros, cuando no se filtra por entidad).
 * - Puntos canjeados: costo de los canjes aprobados o entregados en el periodo.
 * - Reportes abiertos / tickets pendientes / depósitos por revisar: lo que está abierto HOY (no dependen del periodo).
 * - Filtro por entidad: depósitos y reportes por la entidad del punto; canjes por la entidad del beneficio.
 */
import { pool } from '../db.js';
import type { FiltrosEstadisticas } from '../validators/estadisticas.js';

const ZONA = `'America/Santiago'`;
const HOY = `(now() AT TIME ZONE ${ZONA})::date`;

/** Normaliza el periodo: sin fechas, los últimos 30 días hasta hoy. */
async function periodo(f: FiltrosEstadisticas) {
  const r = await pool.query<{ desde: string; hasta: string }>(
    `SELECT to_char(coalesce($1::date, coalesce($2::date, ${HOY}) - 29), 'YYYY-MM-DD') AS desde,
            to_char(coalesce($2::date, ${HOY}), 'YYYY-MM-DD') AS hasta`,
    [f.desde ?? null, f.hasta ?? null],
  );
  return r.rows[0]!;
}

const fechaLocal = (columna: string) => `(${columna} AT TIME ZONE ${ZONA})::date`;
const enPeriodo = (columna: string) => `${fechaLocal(columna)} BETWEEN $1::date AND $2::date`;
const TRUNC: Record<FiltrosEstadisticas['agrupar'], string> = { dia: 'day', semana: 'week', mes: 'month' };

export async function resumen(f: FiltrosEstadisticas) {
  const p = await periodo(f);
  const e = f.entidad_administradora_id ?? null;
  const parametros = [p.desde, p.hasta, e];
  const [dep, canjes, abiertos, cuentas, logros] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS reciclajes,
              coalesce(sum(d.cantidad_articulos), 0)::int AS articulos,
              coalesce(sum(d.peso_kg), 0)::float8 AS kilos,
              count(DISTINCT d.usuario_id)::int AS usuarios_activos,
              coalesce(sum(d.puntos_obtenidos), 0)::int AS puntos_reciclaje
         FROM reciclaje d LEFT JOIN punto_reciclaje p ON p.punto_reciclaje_id = d.punto_reciclaje_id
        WHERE d.estado_validacion <> 'rechazado' AND ${enPeriodo('d.fecha_reciclaje')}
          AND ($3::int IS NULL OR p.entidad_administradora_id = $3)`,
      parametros,
    ),
    pool.query(
      `SELECT count(*)::int AS canjes, coalesce(sum(b.costo_puntos), 0)::int AS puntos_canjeados
         FROM canjeo k JOIN canjeo_beneficio b ON b.canjeo_beneficio_id = k.canjeo_beneficio_id
        WHERE k.estado_canje IN ('aprobado', 'entregado') AND ${enPeriodo('k.fecha')}
          AND ($3::int IS NULL OR b.entidad_administradora_id = $3)`,
      parametros,
    ),
    pool.query(
      `SELECT
         (SELECT count(*)::int FROM reporte_punto r JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
           WHERE r.estado_reporte IN ('pendiente', 'en_revision') AND ($1::int IS NULL OR p.entidad_administradora_id = $1)) AS reportes_abiertos,
         (SELECT count(*)::int FROM ticket_mantenimiento t
            JOIN reporte_punto r ON r.reporte_punto_id = t.reporte_punto_id
            JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
           WHERE t.estado_ticket IN ('pendiente', 'en_proceso') AND ($1::int IS NULL OR p.entidad_administradora_id = $1)) AS tickets_pendientes,
         (SELECT count(*)::int FROM reciclaje d LEFT JOIN punto_reciclaje p ON p.punto_reciclaje_id = d.punto_reciclaje_id
           WHERE d.estado_validacion = 'en_revision' AND ($1::int IS NULL OR p.entidad_administradora_id = $1)) AS depositos_por_revisar`,
      [e],
    ),
    pool.query(`SELECT count(*)::int AS cuentas_activas FROM usuario WHERE activo IS TRUE`),
    e === null
      ? pool.query(
          `SELECT coalesce(sum(cantidad_puntos), 0)::int AS puntos
             FROM movimiento_punto WHERE tipo_movimiento = 'recompensa_logro' AND ${enPeriodo('fecha_movimiento')}`,
          [p.desde, p.hasta],
        )
      : Promise.resolve({ rows: [{ puntos: 0 }] }),
  ]);
  const d = dep.rows[0];
  return {
    periodo: { desde: p.desde, hasta: p.hasta, entidad_administradora_id: e },
    usuarios_activos: d.usuarios_activos as number,
    cuentas_activas: cuentas.rows[0].cuentas_activas as number,
    reciclajes: d.reciclajes as number,
    articulos: d.articulos as number,
    kilos: Math.round((d.kilos as number) * 1000) / 1000,
    puntos_emitidos: (d.puntos_reciclaje as number) + (logros.rows[0]!.puntos as number),
    puntos_canjeados: canjes.rows[0].puntos_canjeados as number,
    canjes: canjes.rows[0].canjes as number,
    ...abiertos.rows[0],
  };
}

/** Reciclajes, artículos y kilos por categoría y periodo (día, semana o mes). */
export async function reciclajePorCategoria(f: FiltrosEstadisticas) {
  const p = await periodo(f);
  const r = await pool.query(
    `SELECT to_char(date_trunc('${TRUNC[f.agrupar]}', ${fechaLocal('d.fecha_reciclaje')}), 'YYYY-MM-DD') AS periodo,
            c.categoria_residuo_id, c.nombre_categoria, c.codigo_color,
            count(*)::int AS reciclajes,
            sum(d.cantidad_articulos)::int AS articulos,
            coalesce(sum(d.peso_kg), 0)::float8 AS kilos
       FROM reciclaje d
       JOIN categoria_residuo c ON c.categoria_residuo_id = d.categoria_residuo_id
       LEFT JOIN punto_reciclaje p ON p.punto_reciclaje_id = d.punto_reciclaje_id
      WHERE d.estado_validacion <> 'rechazado' AND ${enPeriodo('d.fecha_reciclaje')}
        AND ($3::int IS NULL OR p.entidad_administradora_id = $3)
      GROUP BY 1, c.categoria_residuo_id, c.nombre_categoria, c.codigo_color
      ORDER BY 1, c.nombre_categoria`,
    [p.desde, p.hasta, f.entidad_administradora_id ?? null],
  );
  return { periodo: p, agrupar: f.agrupar, datos: r.rows };
}

/** Puntos emitidos y canjeados por periodo, con los periodos sin movimiento en 0 (para el gráfico). */
export async function puntosPorPeriodo(f: FiltrosEstadisticas) {
  const p = await periodo(f);
  const t = TRUNC[f.agrupar];
  const r = await pool.query(
    `WITH periodos AS (
       SELECT generate_series(date_trunc('${t}', $1::date), date_trunc('${t}', $2::date), interval '1 ${t}')::date AS periodo
     ),
     emitidos AS (
       SELECT date_trunc('${t}', ${fechaLocal('d.fecha_reciclaje')})::date AS periodo, sum(d.puntos_obtenidos)::int AS puntos
         FROM reciclaje d LEFT JOIN punto_reciclaje p ON p.punto_reciclaje_id = d.punto_reciclaje_id
        WHERE d.estado_validacion <> 'rechazado' AND ${enPeriodo('d.fecha_reciclaje')}
          AND ($3::int IS NULL OR p.entidad_administradora_id = $3)
        GROUP BY 1
       UNION ALL
       SELECT date_trunc('${t}', ${fechaLocal('m.fecha_movimiento')})::date, sum(m.cantidad_puntos)::int
         FROM movimiento_punto m
        WHERE $3::int IS NULL AND m.tipo_movimiento = 'recompensa_logro' AND ${enPeriodo('m.fecha_movimiento')}
        GROUP BY 1
     ),
     canjeados AS (
       SELECT date_trunc('${t}', ${fechaLocal('k.fecha')})::date AS periodo, sum(b.costo_puntos)::int AS puntos
         FROM canjeo k JOIN canjeo_beneficio b ON b.canjeo_beneficio_id = k.canjeo_beneficio_id
        WHERE k.estado_canje IN ('aprobado', 'entregado') AND ${enPeriodo('k.fecha')}
          AND ($3::int IS NULL OR b.entidad_administradora_id = $3)
        GROUP BY 1
     )
     SELECT to_char(x.periodo, 'YYYY-MM-DD') AS periodo,
            coalesce((SELECT sum(puntos) FROM emitidos e WHERE e.periodo = x.periodo), 0)::int AS emitidos,
            coalesce((SELECT sum(puntos) FROM canjeados k WHERE k.periodo = x.periodo), 0)::int AS canjeados
       FROM periodos x ORDER BY x.periodo`,
    [p.desde, p.hasta, f.entidad_administradora_id ?? null],
  );
  return { periodo: p, agrupar: f.agrupar, datos: r.rows };
}

/** Beneficios más canjeados (canjes aprobados o entregados del periodo). */
export async function beneficiosMasCanjeados(f: FiltrosEstadisticas) {
  const p = await periodo(f);
  const r = await pool.query(
    `SELECT b.canjeo_beneficio_id, b.nombre_beneficio, e.nombre_entidad,
            count(*)::int AS canjes, sum(b.costo_puntos)::int AS puntos
       FROM canjeo k
       JOIN canjeo_beneficio b ON b.canjeo_beneficio_id = k.canjeo_beneficio_id
       LEFT JOIN entidad_administradora e ON e.entidad_administradora_id = b.entidad_administradora_id
      WHERE k.estado_canje IN ('aprobado', 'entregado') AND ${enPeriodo('k.fecha')}
        AND ($3::int IS NULL OR b.entidad_administradora_id = $3)
      GROUP BY b.canjeo_beneficio_id, b.nombre_beneficio, e.nombre_entidad
      ORDER BY canjes DESC, puntos DESC, b.nombre_beneficio
      LIMIT $4`,
    [p.desde, p.hasta, f.entidad_administradora_id ?? null, f.limite],
  );
  return { periodo: p, datos: r.rows };
}

/** Reportes de puntos: los abiertos hoy por estado y tipo, y los nuevos por periodo. */
export async function reportes(f: FiltrosEstadisticas) {
  const p = await periodo(f);
  const e = f.entidad_administradora_id ?? null;
  const t = TRUNC[f.agrupar];
  const [porEstado, nuevos] = await Promise.all([
    pool.query(
      `SELECT r.estado_reporte, r.tipo_reporte, count(*)::int AS reportes
         FROM reporte_punto r JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
        WHERE r.estado_reporte IN ('pendiente', 'en_revision') AND ($1::int IS NULL OR p.entidad_administradora_id = $1)
        GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
      [e],
    ),
    pool.query(
      `SELECT to_char(date_trunc('${t}', ${fechaLocal('r.fecha_reporte')}), 'YYYY-MM-DD') AS periodo, count(*)::int AS reportes
         FROM reporte_punto r JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
        WHERE ${enPeriodo('r.fecha_reporte')} AND ($3::int IS NULL OR p.entidad_administradora_id = $3)
        GROUP BY 1 ORDER BY 1`,
      [p.desde, p.hasta, e],
    ),
  ]);
  return { periodo: p, agrupar: f.agrupar, abiertos: porEstado.rows, nuevos: nuevos.rows };
}

// ---------- CSV ----------

/**
 * Convierte filas a CSV (separador ";" para que Excel en español lo abra en columnas, con BOM UTF-8).
 * Las celdas que empiezan con = + - @ se anteponen con ' para que Excel no las ejecute como fórmula.
 */
export function aCsv(filas: Record<string, unknown>[], columnas?: string[]): string {
  const cols = columnas ?? Object.keys(filas[0] ?? {});
  const celda = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${[cols.join(';'), ...filas.map((f) => cols.map((c) => celda(f[c])).join(';'))].join('\r\n')}\r\n`;
}
