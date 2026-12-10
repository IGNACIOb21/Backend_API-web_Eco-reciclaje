import { z } from 'zod';

/** Campos de categoría compatibles con el esquema oficial de la fase 1. */
export const nuevaCategoriaSchema = z.object({
  nombre_categoria: z.string().trim().min(1).max(50),
  codigo: z.string().trim().min(1).max(30),
  codigo_color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color en formato #RRGGBB'),
  icono: z.string().trim().min(1).max(40).nullable().optional(),
  descripcion_categoria: z.string().trim().max(1000).nullable().optional(),
  destino_reciclaje: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const editarCategoriaSchema = nuevaCategoriaSchema.partial().refine(
  (datos) => Object.keys(datos).length > 0,
  'Indica al menos un campo para actualizar',
);

export const nuevaEntidadSchema = z.object({
  nombre_entidad: z.string().trim().min(1).max(100),
  tipo_entidad: z.enum(['municipalidad', 'empresa', 'organizacion', 'centro_reciclaje', 'otra']),
  correo_contacto: z.email().max(150).nullable().optional(),
}).strict();

export const editarEntidadSchema = nuevaEntidadSchema.partial().refine(
  (datos) => Object.keys(datos).length > 0,
  'Indica al menos un campo para actualizar',
);
