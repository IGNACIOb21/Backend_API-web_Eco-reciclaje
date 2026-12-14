import type pg from 'pg';
import { pool, transaccion, type Consulta } from '../db.js';
import { auditar, type ContextoAuditoria } from '../lib/auditoria.js';
import { ErrorApi, conflicto } from '../lib/errors.js';
import { urlFirmadaFoto } from '../lib/fotos.js';
import type { EstadoDeposito, FiltrosDepositos, Lote } from '../validators/depositos.js';
import { reglaVigente } from './reglas.service.js';

// ---------- Umbrales de las señales de sospecha ----------
/** Distancia entre el teléfono y el punto al depositar, en metros. */
export const DISTANCIA_MAXIMA_M = 200;
/** Depósitos del mismo usuario en las 24 horas anteriores (contando este). */
export const FRECUENCIA_MAXIMA_24H = 10;
/** Cantidad atípica: más de N veces la mediana de su categoría (solo si hay al menos MUESTRA_MINIMA depósitos). */
export const FACTOR_CANTIDAD_ATIPICA = 3;
const MUESTRA_MINIMA = 5;

const ZONA = `'America/Santiago'`;

export type Senal = 'distancia' | 'frecuencia' | 'foto_duplicada' | 'cantidad_atipica';

interface FilaDeposito {
  reciclaje_id: number;
  usuario_id: number;
  nombre_usuario: string;
  punto_reciclaje_id: number | null;
  nombre_punto: string | null;
  entidad_administradora_id: number | null;
  categoria_residuo_id: number;
  nombre_categoria: string;
  cantidad_articulos: number;
  peso_kg: number | null;
  puntos_obtenidos: number;
  fecha_reciclaje: string;
  estado_validacion: EstadoDeposito;
  motivo_rechazo: string | null;
  revisado_por: number | null;
  revisado_por_nombre: string | null;
  revisado_en: string | null;
  foto_url: string | null;
  latitud_captura: number | null;
  longitud_captura: number | null;
  distancia_m: number | null;
  depositos_24h: number;
  fotos_repetidas: number;
  mediana_categoria: number | null;
}

// La distancia es la fórmula del haversine (metros) entre donde estaba el teléfono y el punto.
const CONSULTA_BASE = `
  SELECT d.reciclaje_id, d.usuario_id, u.nombre_usuario,
         d.punto_reciclaje_id, p.nombre_punto, p.entidad_administradora_id,
         d.categoria_residuo_id, c.nombre_categoria,
         d.cantidad_articulos, d.peso_kg::float8 AS peso_kg, d.puntos_obtenidos, d.fecha_reciclaje,
         d.estado_validacion, d.motivo_rechazo, d.revisado_por, rv.nombre_usuario AS revisado_por_nombre, d.revisado_en,
         d.foto_url,
         d.latitud_captura::float8 AS latitud_captura, d.longitud_captura::float8 AS longitud_captura,
         s.distancia_m, s.depositos_24h, s.fotos_repetidas, s.mediana_categoria
    FROM reciclaje d
    JOIN usuario u ON u.usuario_id = d.usuario_id
    JOIN categoria_residuo c ON c.categoria_residuo_id = d.categoria_residuo_id
    LEFT JOIN punto_reciclaje p ON p.punto_reciclaje_id = d.punto_reciclaje_id
    LEFT JOIN usuario rv ON rv.usuario_id = d.revisado_por
    CROSS JOIN LATERAL (
      SELECT
        CASE WHEN d.latitud_captura IS NULL OR d.longitud_captura IS NULL OR p.punto_reciclaje_id IS NULL THEN NULL
             ELSE round(6371000 * 2 * asin(sqrt(
                    power(sin(radians((p.coordenada_latitud - d.latitud_captura)::float8) / 2), 2)
                  + cos(radians(d.latitud_captura::float8)) * cos(radians(p.coordenada_latitud::float8))
                  * power(sin(radians((p.coordenada_longitud - d.longitud_captura)::float8) / 2), 2))))::int
        END AS distancia_m,
        (SELECT count(*)::int FROM reciclaje o
          WHERE o.usuario_id = d.usuario_id
            AND o.fecha_reciclaje > d.fecha_reciclaje - interval '24 hours' AND o.fecha_reciclaje <= d.fecha_reciclaje) AS depositos_24h,
        (SELECT count(*)::int FROM reciclaje o
          WHERE d.foto_hash IS NOT NULL AND o.foto_hash = d.foto_hash AND o.reciclaje_id <> d.reciclaje_id) AS fotos_repetidas,
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY o.cantidad_articulos)
           FROM reciclaje o WHERE o.categoria_residuo_id = d.categoria_residuo_id
          HAVING count(*) >= ${MUESTRA_MINIMA})::float8 AS mediana_categoria
    ) s`;

function senalesDe(f: FilaDeposito): Senal[] {
  const s: Senal[] = [];
  if (f.distancia_m !== null && f.distancia_m > DISTANCIA_MAXIMA_M) s.push('distancia');
  if (f.depositos_24h > FRECUENCIA_MAXIMA_24H) s.push('frecuencia');
  if (f.fotos_repetidas > 0) s.push('foto_duplicada');
  if (f.mediana_categoria !== null && f.cantidad_articulos > FACTOR_CANTIDAD_ATIPICA * f.mediana_categoria) s.push('cantidad_atipica');
  return s;
}

/** Lo que ve el panel: sin foto_hash (señal interna) y con la lista de señales ya calculada. */
function aDeposito(f: FilaDeposito) {
  const { foto_url, mediana_categoria, ...resto } = f;
  return {
    ...resto,
    tiene_foto: !!foto_url,
    mediana_categoria,
    senales: senalesDe(f),
  };
}

const FILTRO_SENALES = `(
     (s.distancia_m IS NOT NULL AND s.distancia_m > ${DISTANCIA_MAXIMA_M})
  OR s.depositos_24h > ${FRECUENCIA_MAXIMA_24H}
  OR s.fotos_repetidas > 0
  OR (s.mediana_categoria IS NOT NULL AND d.cantidad_articulos > ${FACTOR_CANTIDAD_ATIPICA} * s.mediana_categoria))`;

// ---------- Consultas ----------

export async function listarDepositos(f: FiltrosDepositos) {
  const estados: EstadoDeposito[] | null =
    f.estado === 'todos' ? null : f.estado === 'por_revisar' ? ['en_revision'] : [f.estado];
  const parametros = [
    estados,
    f.punto_reciclaje_id ?? null,
    f.usuario_id ?? null,
    f.categoria_residuo_id ?? null,
    f.desde ?? null,
    f.hasta ?? null,
  ];
  const filtro = `
    WHERE ($1::text[] IS NULL OR d.estado_validacion = ANY($1))
      AND ($2::int IS NULL OR d.punto_reciclaje_id = $2)
      AND ($3::int IS NULL OR d.usuario_id = $3)
      AND ($4::int IS NULL OR d.categoria_residuo_id = $4)
      AND ($5::date IS NULL OR (d.fecha_reciclaje AT TIME ZONE ${ZONA})::date >= $5)
      AND ($6::date IS NULL OR (d.fecha_reciclaje AT TIME ZONE ${ZONA})::date <= $6)
      ${f.con_senales === true ? `AND ${FILTRO_SENALES}` : f.con_senales === false ? `AND NOT ${FILTRO_SENALES}` : ''}`;
  // La cola se despacha de lo más antiguo a lo más nuevo; el historial, al revés.
  const orden = f.estado === 'por_revisar' || f.estado === 'en_revision' ? 'ASC' : 'DESC';
  const [t, r] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM (${CONSULTA_BASE} ${filtro}) x`, parametros),
    pool.query<FilaDeposito>(
      `${CONSULTA_BASE} ${filtro} ORDER BY d.fecha_reciclaje ${orden}, d.reciclaje_id ${orden} LIMIT $7 OFFSET $8`,
      [...parametros, f.por_pagina, (f.pagina - 1) * f.por_pagina],
    ),
  ]);
  return {
    datos: r.rows.map(aDeposito),
    paginacion: { pagina: f.pagina, por_pagina: f.por_pagina, total: t.rows[0]!.total },
    umbrales: {
      distancia_maxima_m: DISTANCIA_MAXIMA_M,
      frecuencia_maxima_24h: FRECUENCIA_MAXIMA_24H,
      factor_cantidad_atipica: FACTOR_CANTIDAD_ATIPICA,
    },
  };
}

async function filaDeposito(id: number, db: Consulta = pool) {
  const r = await db.query<FilaDeposito>(`${CONSULTA_BASE} WHERE d.reciclaje_id = $1`, [id]);
  return r.rows[0] ?? null;
}

/** Resumen e historial reciente de un usuario, para detectar patrones. */
export async function historialUsuario(usuarioId: number, limite = 20) {
  const existe = await pool.query('SELECT 1 FROM usuario WHERE usuario_id = $1', [usuarioId]);
  if (!existe.rowCount) return null;
  const [resumen, saldo, ultimos] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE estado_validacion = 'aprobado')::int AS aprobados,
              count(*) FILTER (WHERE estado_validacion = 'rechazado')::int AS rechazados,
              count(*) FILTER (WHERE estado_validacion = 'en_revision')::int AS por_revisar,
              count(*) FILTER (WHERE fecha_reciclaje > now() - interval '24 hours')::int AS ultimas_24h,
              count(*) FILTER (WHERE fecha_reciclaje > now() - interval '7 days')::int AS ultimos_7_dias
         FROM reciclaje WHERE usuario_id = $1`,
      [usuarioId],
    ),
    saldoDe(pool, usuarioId),
    pool.query<FilaDeposito>(`${CONSULTA_BASE} WHERE d.usuario_id = $1 ORDER BY d.fecha_reciclaje DESC, d.reciclaje_id DESC LIMIT $2`, [
      usuarioId,
      limite,
    ]),
  ]);
  return { resumen: { ...resumen.rows[0], saldo_puntos: saldo }, datos: ultimos.rows.map(aDeposito) };
}

/** Detalle con la foto (URL firmada temporal) y el historial del usuario. null si no existe. */
export async function detalleDeposito(id: number) {
  const f = await filaDeposito(id);
  if (!f) return null;
  const [foto, historial] = await Promise.all([urlFirmadaFoto(f.foto_url), historialUsuario(f.usuario_id, 10)]);
  return { ...aDeposito(f), foto_url_firmada: foto, historial_usuario: historial };
}

export async function saldoDe(db: Consulta, usuarioId: number): Promise<number> {
  const r = await db.query<{ saldo: number }>(
    'SELECT coalesce(sum(cantidad_puntos), 0)::int AS saldo FROM movimiento_punto WHERE usuario_id = $1',
    [usuarioId],
  );
  return r.rows[0]!.saldo;
}

// ---------- Registrar un depósito (lo usa la app; aquí queda la regla de cálculo) ----------

export interface NuevoDeposito {
  usuario_id: number;
  punto_reciclaje_id: number;
  categoria_residuo_id: number;
  cantidad_articulos: number;
  peso_kg?: number | null;
  foto_url?: string | null;
  foto_hash?: string | null;
  latitud_captura?: number | null;
  longitud_captura?: number | null;
  /** 'en_revision' si la validación automática lo marcó para revisión. */
  estado_validacion?: 'aprobado' | 'en_revision';
}

/**
 * Registra un depósito con los puntos de la regla vigente HOY (la de la entidad del punto, o la general)
 * y los acredita. Los puntos quedan guardados en el depósito: si después cambia la regla, este depósito no cambia.
 * Un depósito dudoso también se acredita; si el revisor lo rechaza, se descuenta (una sola vez).
 */
export async function registrarDeposito(n: NuevoDeposito) {
  return transaccion(async (c) => {
    const p = await c.query<{ entidad_administradora_id: number | null }>(
      'SELECT entidad_administradora_id FROM punto_reciclaje WHERE punto_reciclaje_id = $1',
      [n.punto_reciclaje_id],
    );
    if (!p.rows[0]) throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'El punto no existe');
    const regla = await reglaVigente(c, n.categoria_residuo_id, p.rows[0].entidad_administradora_id);
    const puntos = regla ? Math.floor(regla.puntos_unitarios * n.cantidad_articulos) : 0;
    const r = await c.query<{ reciclaje_id: number }>(
      `INSERT INTO reciclaje (usuario_id, punto_reciclaje_id, categoria_residuo_id, cantidad_articulos, peso_kg, puntos_obtenidos,
                              regla_puntuacion_id, estado_validacion, foto_url, foto_hash, latitud_captura, longitud_captura)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING reciclaje_id`,
      [
        n.usuario_id, n.punto_reciclaje_id, n.categoria_residuo_id, n.cantidad_articulos, n.peso_kg ?? null, puntos,
        regla?.regla_puntuacion_id ?? null, n.estado_validacion ?? 'aprobado', n.foto_url ?? null, n.foto_hash ?? null,
        n.latitud_captura ?? null, n.longitud_captura ?? null,
      ],
    );
    const id = r.rows[0]!.reciclaje_id;
    if (puntos > 0) {
      await c.query(
        `INSERT INTO movimiento_punto (usuario_id, tipo_movimiento, cantidad_puntos, id_referencia) VALUES ($1, 'reciclaje_personal', $2, $3)`,
        [n.usuario_id, puntos, id],
      );
    }
    return { reciclaje_id: id, puntos_obtenidos: puntos, regla_puntuacion_id: regla?.regla_puntuacion_id ?? null };
  });
}

// ---------- Revisión (aprobar / rechazar) ----------

const POR_REVISAR: EstadoDeposito[] = ['en_revision'];

/**
 * Aprueba o rechaza un depósito en revisión, dentro de una transacción con la fila bloqueada:
 * dos revisores a la vez no pueden revisarlo dos veces. Hace lo mismo que api_revisar_reciclaje de la nube
 * (que no se puede llamar desde aquí porque usa auth.uid()):
 * - Aprobar: si sus puntos aún no estaban acreditados, se acreditan.
 * - Rechazar: se descuentan los puntos acreditados con un movimiento 'reciclaje_personal' negativo
 *   y el mismo id_referencia (una sola vez: hay un índice único para los negativos).
 * Queda quién lo revisó, cuándo, y el registro en auditoría. null si no existe.
 */
async function revisarEn(c: pg.PoolClient, id: number, aprobar: boolean, motivo: string | null, ctx: ContextoAuditoria) {
  const r = await c.query<{ usuario_id: number; estado_validacion: EstadoDeposito; puntos_obtenidos: number }>(
    'SELECT usuario_id, estado_validacion, puntos_obtenidos FROM reciclaje WHERE reciclaje_id = $1 FOR UPDATE',
    [id],
  );
  const d = r.rows[0];
  if (!d) return null;
  if (!POR_REVISAR.includes(d.estado_validacion)) {
    throw conflicto('DEPOSITO_YA_REVISADO', `El depósito ya fue revisado (estado: ${d.estado_validacion})`);
  }

  const acreditado = await c.query<{ puntos: number }>(
    `SELECT coalesce(sum(cantidad_puntos), 0)::int AS puntos FROM movimiento_punto
      WHERE tipo_movimiento = 'reciclaje_personal' AND id_referencia = $1 AND cantidad_puntos > 0`,
    [id],
  );
  const puntosAcreditados = acreditado.rows[0]!.puntos;
  let ajuste = 0;

  if (aprobar) {
    if (puntosAcreditados === 0 && d.puntos_obtenidos > 0) {
      await c.query(
        `INSERT INTO movimiento_punto (usuario_id, tipo_movimiento, cantidad_puntos, id_referencia) VALUES ($1, 'reciclaje_personal', $2, $3)`,
        [d.usuario_id, d.puntos_obtenidos, id],
      );
      ajuste = d.puntos_obtenidos;
    }
    await c.query(
      `UPDATE reciclaje SET estado_validacion = 'aprobado', motivo_rechazo = NULL, revisado_por = $2, revisado_en = now()
        WHERE reciclaje_id = $1`,
      [id, ctx.usuarioId],
    );
  } else {
    if (puntosAcreditados > 0) {
      const rev = await c.query(
        `INSERT INTO movimiento_punto (usuario_id, tipo_movimiento, cantidad_puntos, id_referencia)
         VALUES ($1, 'reciclaje_personal', $2, $3)
         ON CONFLICT (id_referencia) WHERE tipo_movimiento = 'reciclaje_personal' AND cantidad_puntos < 0 DO NOTHING`,
        [d.usuario_id, -puntosAcreditados, id],
      );
      if (rev.rowCount) ajuste = -puntosAcreditados;
    }
    await c.query(
      `UPDATE reciclaje SET estado_validacion = 'rechazado', motivo_rechazo = $3, revisado_por = $2, revisado_en = now()
        WHERE reciclaje_id = $1`,
      [id, ctx.usuarioId, motivo],
    );
  }

  const nuevoEstado = aprobar ? 'aprobado' : 'rechazado';
  await auditar(
    c,
    ctx,
    aprobar ? 'deposito_aprobado' : 'deposito_rechazado',
    'reciclaje',
    id,
    { estado_validacion: nuevoEstado, ajuste_puntos: ajuste, ...(motivo ? { motivo } : {}) },
    { estado_validacion: d.estado_validacion },
  );
  return { reciclaje_id: id, estado_validacion: nuevoEstado, ajuste_puntos: ajuste, saldo_usuario: await saldoDe(c, d.usuario_id) };
}

export const aprobarDeposito = (id: number, ctx: ContextoAuditoria) => transaccion((c) => revisarEn(c, id, true, null, ctx));
export const rechazarDeposito = (id: number, motivo: string, ctx: ContextoAuditoria) =>
  transaccion((c) => revisarEn(c, id, false, motivo, ctx));

/**
 * Revisa varios depósitos. Cada uno va en su propia transacción: si uno ya estaba revisado o no existe,
 * los demás se procesan igual y la respuesta dice qué pasó con cada uno.
 */
export async function revisarLote(l: Lote, ctx: ContextoAuditoria) {
  const resultados: { reciclaje_id: number; ok: boolean; estado_validacion?: string; ajuste_puntos?: number; error?: string }[] = [];
  for (const id of l.ids) {
    try {
      const r = await transaccion((c) => revisarEn(c, id, l.accion === 'aprobar', l.motivo ?? null, ctx));
      if (!r) resultados.push({ reciclaje_id: id, ok: false, error: 'NO_ENCONTRADO' });
      else resultados.push({ reciclaje_id: id, ok: true, estado_validacion: r.estado_validacion, ajuste_puntos: r.ajuste_puntos });
    } catch (e) {
      if (e instanceof ErrorApi) resultados.push({ reciclaje_id: id, ok: false, error: e.codigo });
      else throw e;
    }
  }
  return { procesados: resultados.filter((r) => r.ok).length, con_error: resultados.filter((r) => !r.ok).length, resultados };
}
