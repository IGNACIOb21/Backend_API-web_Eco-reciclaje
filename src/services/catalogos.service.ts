import { pool } from '../db.js';
import { conflicto } from '../lib/errors.js';

const CAMPOS_CATEGORIA = ['nombre_categoria', 'codigo', 'codigo_color', 'icono', 'descripcion_categoria', 'destino_reciclaje'] as const;
const CAMPOS_ENTIDAD = ['nombre_entidad', 'tipo_entidad', 'correo_contacto'] as const;

function errorCatalogo(error: unknown): never {
  if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
    throw conflicto('CATALOGO_DUPLICADO', 'Ya existe una categoría con ese código o nombre');
  }
  throw error;
}

// Los nombres SQL provienen exclusivamente de las listas fijas; los valores son parámetros.
async function crear(tabla: string, campos: readonly string[], datos: Record<string, unknown>) {
  const presentes = campos.filter((campo) => Object.hasOwn(datos, campo));
  const valores = presentes.map((campo) => datos[campo]);
  const parametros = presentes.map((_, indice) => `$${indice + 1}`);
  try {
    const resultado = await pool.query(
      `INSERT INTO ${tabla} (${presentes.join(', ')}) VALUES (${parametros.join(', ')}) RETURNING *`,
      valores,
    );
    return resultado.rows[0];
  } catch (error) {
    if (tabla === 'categoria_residuo') errorCatalogo(error);
    throw error;
  }
}

async function editar(tabla: string, clave: string, campos: readonly string[], id: number, datos: Record<string, unknown>) {
  const presentes = campos.filter((campo) => Object.hasOwn(datos, campo));
  const valores = presentes.map((campo) => datos[campo]);
  const asignaciones = presentes.map((campo, indice) => `${campo} = $${indice + 1}`);
  try {
    const resultado = await pool.query(
      `UPDATE ${tabla} SET ${asignaciones.join(', ')} WHERE ${clave} = $${valores.length + 1} RETURNING *`,
      [...valores, id],
    );
    return resultado.rows[0] ?? null;
  } catch (error) {
    if (tabla === 'categoria_residuo') errorCatalogo(error);
    throw error;
  }
}

export const crearCategoria = (datos: Record<string, unknown>) => crear('categoria_residuo', CAMPOS_CATEGORIA, datos);
export const editarCategoria = (id: number, datos: Record<string, unknown>) =>
  editar('categoria_residuo', 'categoria_residuo_id', CAMPOS_CATEGORIA, id, datos);
export const crearEntidad = (datos: Record<string, unknown>) => crear('entidad_administradora', CAMPOS_ENTIDAD, datos);
export const editarEntidad = (id: number, datos: Record<string, unknown>) =>
  editar('entidad_administradora', 'entidad_administradora_id', CAMPOS_ENTIDAD, id, datos);

export const estadoCategoria = (id: number, activo: boolean) =>
  editar('categoria_residuo', 'categoria_residuo_id', ['activo'], id, { activo });
export const estadoEntidad = (id: number, activo: boolean) =>
  editar('entidad_administradora', 'entidad_administradora_id', ['activo'], id, { activo });
