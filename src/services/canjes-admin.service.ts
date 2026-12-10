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
              b.imagen_url, b.vigencia_inicio, b.vigencia_fin,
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
  'cantidad_disponible', 'entidad_administradora_id', 'imagen_url', 'vigencia_inicio', 'vigencia_fin'] as const;

function comprobarVigencia(inicio: string | Date | null, fin: string | Date | null) {
  if (inicio && fin && new Date(fin).getTime() < new Date(inicio).getTime()) {
    throw new ErrorApi(422, 'VIGENCIA_INVALIDA', 'El fin no puede ser anterior al inicio',
      { vigencia_fin: ['Revisa la vigencia completa del beneficio'] });
  }
}

export async function crearBeneficio(datos: NuevoBeneficio, actor: number) {
  comprobarVigencia(datos.vigencia_inicio, datos.vigencia_fin);
  return transaccion(async (cliente) => {
    const entidad = await cliente.query(
      'SELECT 1 FROM entidad_administradora WHERE entidad_administradora_id = $1',
      [datos.entidad_administradora_id],
    );
    if (!entidad.rowCount) throw new ErrorApi(422, 'REFERENCIA_INVALIDA', 'La entidad no existe');
    const r = await cliente.query(
      `INSERT INTO canjeo_beneficio (${CAMPOS_BENEFICIO.join(', ')})
       VALUES (${CAMPOS_BENEFICIO.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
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
    // Un PATCH puede incluir solo una fecha: se valida contra la otra guardada,
    // dentro del bloqueo, para evitar invalidar la vigencia con cambios simultáneos.
    const actual = anterior.rows[0];
    comprobarVigencia(
      datos.vigencia_inicio !== undefined ? datos.vigencia_inicio : actual.vigencia_inicio,
      datos.vigencia_fin !== undefined ? datos.vigencia_fin : actual.vigencia_fin,
    );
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

interface Canje {
  canjeo_id: number;
  usuario_id: number;
  canjeo_beneficio_id: number;
  estado_canje: string | null;
  codigo_canje: string | null;
  fecha: Date;
  fecha_validacion: Date | null;
  validado_por: number | null;
  motivo_cancelacion: string | null;
}

const esCanjePendiente = (canje: Canje) =>
  canje.estado_canje === 'pendiente' || canje.estado_canje === 'aprobado';

/** JWT propio: replica la transición de api_validar_canje con el actor autenticado. */
export async function validarCanje(id: number, codigo: string, actor: number) {
  return transaccion(async (cliente) => {
    const anterior = await cliente.query<Canje>(
      'SELECT * FROM canjeo WHERE canjeo_id = $1 FOR UPDATE', [id],
    );
    const canje = anterior.rows[0];
    if (!canje) return null;
    // Se exige que el código corresponda al id solicitado, nunca a otro canje.
    if (!canje.codigo_canje || canje.codigo_canje !== codigo.trim().toUpperCase()) {
      throw new ErrorApi(422, 'CODIGO_INCORRECTO', 'El código no corresponde a este canje');
    }
    if (!esCanjePendiente(canje)) {
      throw new ErrorApi(409, 'CANJE_NO_VALIDO', 'Solo se puede entregar un canje pendiente o aprobado');
    }
    const r = await cliente.query<Canje>(
      `UPDATE canjeo SET estado_canje = 'entregado', fecha_validacion = now(), validado_por = $2
       WHERE canjeo_id = $1 RETURNING *`, [id, actor],
    );
    await cliente.query(
      `INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, 'validar', 'canjeo', $2, $3::jsonb, $4::jsonb)`,
      [actor, String(id), JSON.stringify(canje), JSON.stringify(r.rows[0])],
    );
    return r.rows[0]!;
  });
}

/** El bloqueo compartido por validar/cancelar permite una sola transición final. */
export async function cancelarCanje(id: number, motivo: string, actor: number) {
  if (!motivo.trim()) throw new ErrorApi(422, 'MOTIVO_REQUERIDO', 'Indica el motivo de cancelación');
  return transaccion(async (cliente) => {
    const anterior = await cliente.query<Canje>(
      'SELECT * FROM canjeo WHERE canjeo_id = $1 FOR UPDATE', [id],
    );
    const canje = anterior.rows[0];
    if (!canje) return null;
    if (!esCanjePendiente(canje)) {
      throw new ErrorApi(409, 'CANJE_NO_CANCELABLE', 'Solo se puede cancelar un canje pendiente o aprobado');
    }
    // Se devuelve el cargo histórico, no el precio actual del beneficio.
    const movimientos = await cliente.query<{ cobrado: number; devoluciones: number }>(
      `SELECT greatest(-coalesce(sum(cantidad_puntos)
                FILTER (WHERE tipo_movimiento = 'canje_beneficio'), 0), 0)::int AS cobrado,
              count(*) FILTER (WHERE tipo_movimiento = 'devolucion_canje')::int AS devoluciones
         FROM movimiento_punto
        WHERE usuario_id = $1 AND id_referencia = $2
          AND tipo_movimiento IN ('canje_beneficio', 'devolucion_canje')`,
      [canje.usuario_id, id],
    );
    const { cobrado, devoluciones } = movimientos.rows[0]!;
    if (devoluciones > 0) {
      throw new ErrorApi(409, 'CANJE_YA_REEMBOLSADO', 'El canje ya tiene una devolución registrada');
    }
    const r = await cliente.query<Canje>(
      `UPDATE canjeo SET estado_canje = 'cancelado', motivo_cancelacion = $2, validado_por = $3
       WHERE canjeo_id = $1 RETURNING *`, [id, motivo.trim(), actor],
    );
    if (cobrado > 0) {
      await cliente.query(
        `INSERT INTO movimiento_punto (usuario_id, tipo_movimiento, cantidad_puntos, id_referencia)
         VALUES ($1, 'devolucion_canje', $2, $3)`, [canje.usuario_id, cobrado, id],
      );
    }
    // El stock de la app se calcula contando canjes no cancelados/rechazados:
    // cambiar el estado libera el cupo; no incrementar cantidad_disponible.
    const resultado = { ...r.rows[0]!, puntos_devueltos: cobrado };
    await cliente.query(
      `INSERT INTO auditoria (usuario_id, accion, tabla, registro_id, antes, despues)
       VALUES ($1, 'cancelar', 'canjeo', $2, $3::jsonb, $4::jsonb)`,
      [actor, String(id), JSON.stringify(canje), JSON.stringify(resultado)],
    );
    return resultado;
  });
}
