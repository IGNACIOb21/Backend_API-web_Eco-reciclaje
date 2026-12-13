import { pool, transaccion } from '../db.js';
import { conflicto, ErrorApi } from '../lib/errors.js';
import type { FamiliaEditada, FamiliaLogro, MetaComuna, MisionEditada, MisionNueva,
  NivelEditado, NivelLogro } from '../validators/gamificacion.js';

const CAMPOS_MISION = ['titulo', 'detalle', 'metrica', 'meta', 'puntos', 'bonus', 'activa'] as const;

export async function listarMisiones() {
  const r = await pool.query('SELECT * FROM mision ORDER BY mision_id');
  return r.rows;
}

export async function crearMision(datos: MisionNueva, actor: number) {
  try { return await transaccion(async (c) => {
    const r = await c.query(`INSERT INTO mision(codigo,titulo,detalle,metrica,meta,puntos,bonus,activa)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [datos.codigo, datos.titulo, datos.detalle, datos.metrica, datos.meta,
      datos.puntos, datos.bonus, datos.activa]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,despues)
      VALUES ($1,'crear','mision',$2,$3::jsonb)`,
    [actor, String(r.rows[0].mision_id), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  }); } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      throw conflicto('MISION_DUPLICADA', 'Ya existe una misión con ese código');
    }
    throw error;
  }
}

export async function editarMision(id: number, datos: MisionEditada, actor: number) {
  return transaccion(async (c) => {
    const anterior = await c.query('SELECT * FROM mision WHERE mision_id = $1 FOR UPDATE', [id]);
    if (!anterior.rowCount) return null;
    const campos = CAMPOS_MISION.filter((campo) => datos[campo] !== undefined);
    const valores = campos.map((campo) => datos[campo]);
    const r = await c.query(`UPDATE mision SET ${campos.map((campo, i) =>
      `${campo} = $${i + 2}`).join(', ')} WHERE mision_id = $1 RETURNING *`, [id, ...valores]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,'editar','mision',$2,$3::jsonb,$4::jsonb)`,
    [actor, String(id), JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function listarMetas(mes?: string) {
  const r = await pool.query(`SELECT m.comuna, to_char(m.mes, 'YYYY-MM-DD') AS mes,
      m.objetivo, m.creado_en, coalesce(avance.actual, 0)::int AS actual,
      coalesce(avance.vecinos, 0)::int AS vecinos
    FROM meta_comuna m
    LEFT JOIN LATERAL (
      SELECT sum(coalesce(r.cantidad_articulos, 1)) AS actual,
        count(DISTINCT r.usuario_id) AS vecinos
      FROM reciclaje r
      JOIN usuario u ON u.usuario_id = r.usuario_id
      LEFT JOIN punto_reciclaje p ON p.punto_reciclaje_id = r.punto_reciclaje_id
      WHERE r.estado_validacion = 'aprobado'
        AND r.fecha_reciclaje >= (m.mes::timestamp AT TIME ZONE 'America/Santiago')
        AND r.fecha_reciclaje < ((m.mes + interval '1 month')::timestamp AT TIME ZONE 'America/Santiago')
        AND (u.comuna = m.comuna OR p.comuna = m.comuna)
    ) avance ON true
    WHERE ($1::date IS NULL OR m.mes = $1::date)
    ORDER BY m.mes DESC, m.comuna`, [mes ?? null]);
  return r.rows;
}

export async function guardarMeta(datos: MetaComuna, actor: number, soloEditar = false) {
  try { return await transaccion(async (c) => {
    const anterior = await c.query(`SELECT * FROM meta_comuna WHERE comuna = $1 AND mes = $2::date
      FOR UPDATE`, [datos.comuna, datos.mes]);
    if (soloEditar && !anterior.rowCount) return null;
    if (!soloEditar && anterior.rowCount) {
      throw conflicto('META_DUPLICADA', 'Ya existe una meta para esa comuna y mes');
    }
    const r = soloEditar
      ? await c.query(`UPDATE meta_comuna SET objetivo = $3
          WHERE comuna = $1 AND mes = $2::date
          RETURNING comuna, to_char(mes, 'YYYY-MM-DD') AS mes, objetivo, creado_en`,
      [datos.comuna, datos.mes, datos.objetivo])
      : await c.query(`INSERT INTO meta_comuna(comuna,mes,objetivo)
          VALUES ($1,$2::date,$3)
          RETURNING comuna, to_char(mes, 'YYYY-MM-DD') AS mes, objetivo, creado_en`,
      [datos.comuna, datos.mes, datos.objetivo]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,$2,'meta_comuna',$3,$4::jsonb,$5::jsonb)`,
    [actor, anterior.rowCount ? 'editar' : 'crear', `${datos.comuna}:${datos.mes}`,
      anterior.rowCount ? JSON.stringify(anterior.rows[0]) : null, JSON.stringify(r.rows[0])]);
    return r.rows[0];
  }); } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      throw conflicto('META_DUPLICADA', 'Ya existe una meta para esa comuna y mes');
    }
    throw error;
  }
}

const COLUMNAS_LOGRO = `logro_id, codigo, metrica, nombre, descripcion,
  umbral_logro, puntos_recompensa, icono`;
export async function listarFamilias() {
  const r = await pool.query(`SELECT ${COLUMNAS_LOGRO} FROM logro
    WHERE codigo IS NOT NULL ORDER BY codigo, umbral_logro, logro_id`);
  return Object.values(r.rows.reduce<Record<string, {
    codigo: string; metrica: string; nombre: string; descripcion: string | null;
    niveles: unknown[];
  }>>((familias, fila) => {
    const clave = fila.codigo as string;
    const familia = familias[clave] ??= {
      codigo: clave, metrica: fila.metrica, nombre: fila.nombre,
      descripcion: fila.descripcion, niveles: [],
    };
    familia.niveles.push({
      logro_id: fila.logro_id, umbral_logro: fila.umbral_logro,
      puntos_recompensa: fila.puntos_recompensa, icono: fila.icono,
    });
    return familias;
  }, {}));
}

async function bloquearFamilia(c: { query: (sql: string, params: unknown[]) => Promise<unknown> }, codigo: string) {
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`logro:${codigo}`]);
}

export async function crearFamilia(datos: FamiliaLogro, actor: number) {
  return transaccion(async (c) => {
    await bloquearFamilia(c, datos.codigo);
    if (datos.metrica.startsWith('categoria:')) {
      const categoria = await c.query(`SELECT 1 FROM categoria_residuo
        WHERE codigo = $1 AND activo = true LIMIT 1`, [datos.metrica.slice('categoria:'.length)]);
      if (!categoria.rowCount) {
        throw new ErrorApi(422, 'CATEGORIA_INVALIDA', 'Selecciona una categoría de residuo activa');
      }
    }
    const existe = await c.query('SELECT 1 FROM logro WHERE codigo = $1 LIMIT 1', [datos.codigo]);
    if (existe.rowCount) throw conflicto('FAMILIA_DUPLICADA', 'Ya existe esa familia de logros');
    const niveles = [];
    for (const nivel of datos.niveles) {
      const r = await c.query(`INSERT INTO logro
        (codigo, metrica, nombre, descripcion, umbral_logro, puntos_recompensa)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLUMNAS_LOGRO}`,
      [datos.codigo, datos.metrica, datos.nombre, datos.descripcion,
        nivel.umbral_logro, nivel.puntos_recompensa]);
      niveles.push(r.rows[0]);
    }
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,despues)
      VALUES ($1,'crear','logro',$2,$3::jsonb)`,
    [actor, datos.codigo, JSON.stringify(niveles)]);
    return niveles;
  });
}

export async function editarFamilia(codigo: string, datos: FamiliaEditada, actor: number) {
  return transaccion(async (c) => {
    await bloquearFamilia(c, codigo);
    const anterior = await c.query(`SELECT ${COLUMNAS_LOGRO} FROM logro
      WHERE codigo = $1 ORDER BY umbral_logro FOR UPDATE`, [codigo]);
    if (!anterior.rowCount) return null;
    const campos = (['nombre', 'descripcion'] as const).filter((campo) => datos[campo] !== undefined);
    const actualizado = await c.query(`UPDATE logro SET ${campos.map((campo, i) =>
      `${campo} = $${i + 2}`).join(', ')} WHERE codigo = $1 RETURNING ${COLUMNAS_LOGRO}`,
    [codigo, ...campos.map((campo) => datos[campo])]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,'editar','logro',$2,$3::jsonb,$4::jsonb)`,
    [actor, codigo, JSON.stringify(anterior.rows), JSON.stringify(actualizado.rows)]);
    return actualizado.rows;
  });
}

export async function crearNivel(codigo: string, datos: NivelLogro, actor: number) {
  return transaccion(async (c) => {
    await bloquearFamilia(c, codigo);
    const anterior = await c.query(`SELECT ${COLUMNAS_LOGRO} FROM logro
      WHERE codigo = $1 ORDER BY umbral_logro FOR UPDATE`, [codigo]);
    if (!anterior.rowCount) return null;
    if (anterior.rowCount >= 5 || datos.umbral_logro <= anterior.rows.at(-1).umbral_logro) {
      throw conflicto('NIVEL_INVALIDO', 'Máximo cinco niveles, con metas estrictamente crecientes');
    }
    const familia = anterior.rows[0];
    const r = await c.query(`INSERT INTO logro
      (codigo,metrica,nombre,descripcion,umbral_logro,puntos_recompensa)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLUMNAS_LOGRO}`,
    [codigo, familia.metrica, familia.nombre, familia.descripcion,
      datos.umbral_logro, datos.puntos_recompensa]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,despues)
      VALUES ($1,'crear','logro',$2,$3::jsonb)`,
    [actor, String(r.rows[0].logro_id), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function editarNivel(codigo: string, id: number, datos: NivelEditado, actor: number) {
  return transaccion(async (c) => {
    await bloquearFamilia(c, codigo);
    const anterior = await c.query(`SELECT ${COLUMNAS_LOGRO} FROM logro
      WHERE codigo = $1 ORDER BY umbral_logro, logro_id FOR UPDATE`, [codigo]);
    const indice = anterior.rows.findIndex((nivel) => nivel.logro_id === id);
    if (indice < 0) return null;
    const meta = datos.umbral_logro ?? anterior.rows[indice].umbral_logro;
    if ((indice > 0 && meta <= anterior.rows[indice - 1].umbral_logro)
      || (indice < anterior.rows.length - 1 && meta >= anterior.rows[indice + 1].umbral_logro)) {
      throw conflicto('NIVEL_INVALIDO', 'La meta debe ser mayor que la anterior y menor que la siguiente');
    }
    const r = await c.query(`UPDATE logro SET umbral_logro = $2,
      puntos_recompensa = $3 WHERE logro_id = $1 RETURNING ${COLUMNAS_LOGRO}`,
    [id, meta, datos.puntos_recompensa ?? anterior.rows[indice].puntos_recompensa]);
    await c.query(`INSERT INTO auditoria(usuario_id,accion,tabla,registro_id,antes,despues)
      VALUES ($1,'editar','logro',$2,$3::jsonb,$4::jsonb)`,
    [actor, String(id), JSON.stringify(anterior.rows[indice]), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}

export async function listarConfig() {
  const r = await pool.query(`SELECT clave, valor, actualizado_en
    FROM config_gamificacion ORDER BY clave`);
  return r.rows;
}

export async function cambiarConfig(
  clave: 'max_misiones_semana' | 'bonus_misiones_habilitado',
  valor: number | boolean, actor: number,
) {
  return transaccion(async (c) => {
    const anterior = await c.query(`SELECT clave, valor, actualizado_en
      FROM config_gamificacion WHERE clave = $1 FOR UPDATE`, [clave]);
    // La migración siembra ambas claves. Un esquema sin migrar falla antes
    // que simular una configuración inexistente.
    if (!anterior.rowCount) return null;
    const r = await c.query(`UPDATE config_gamificacion
      SET valor = $2::jsonb, actualizado_en = now()
      WHERE clave = $1 RETURNING clave, valor, actualizado_en`,
    [clave, JSON.stringify(valor)]);
    await c.query(`INSERT INTO auditoria(usuario_id, accion, tabla, registro_id, antes, despues)
      VALUES ($1, 'editar', 'config_gamificacion', $2, $3::jsonb, $4::jsonb)`,
    [actor, clave, JSON.stringify(anterior.rows[0]), JSON.stringify(r.rows[0])]);
    return r.rows[0];
  });
}
