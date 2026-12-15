import { z } from 'zod';

export const ESTADOS_OPERATIVOS = ['operativo', 'lleno', 'mantenimiento', 'fuera_servicio'] as const;

const MAX_INT = 2147483647;
// Solo dígitos ("12"); rechaza "1e2", " 1", "1.0", etc.
const id = z
  .string()
  .regex(/^[1-9]\d{0,9}$/, 'Debe ser un entero positivo')
  .transform(Number)
  .pipe(z.number().max(MAX_INT));

/** Número de la URL (/puntos/:id). */
export const idSchema = id;

/** Lista pública: ?pagina=1&limite=25 */
export const paginaPublicaSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(25),
});

/** Alta de un punto: requiere una entidad y al menos un material, sin repetir. */
export const nuevoPuntoSchema = z
  .object({
    nombre_punto: z.string().trim().min(1).max(100),
    direccion_completa: z.string().trim().min(1).max(200),
    comuna: z.string().trim().min(1).max(60),
    coordenada_latitud: z.number().finite().min(-90).max(90),
    coordenada_longitud: z.number().finite().min(-180).max(180),
    entidad_administradora_id: z.number().int().positive().max(MAX_INT),
    materiales: z
      .array(z.number().int().positive().max(MAX_INT))
      .min(1)
      .max(25)
      .refine((ids) => new Set(ids).size === ids.length, 'No se pueden repetir materiales'),
  })
  .strict();

const horarioSchema = z.record(z.string().max(40), z.unknown())
  .refine((valor) => JSON.stringify(valor).length <= 4096, 'El horario es demasiado largo');

/** Edición parcial; las categorías se reemplazan solo si se incluyen. */
export const editarPuntoSchema = z.object({
  nombre_punto: z.string().trim().min(1).max(100).optional(),
  direccion_completa: z.string().trim().min(1).max(200).optional(),
  comuna: z.string().trim().min(1).max(60).optional(),
  coordenada_latitud: z.number().finite().min(-90).max(90).optional(),
  coordenada_longitud: z.number().finite().min(-180).max(180).optional(),
  entidad_administradora_id: z.number().int().positive().max(MAX_INT).optional(),
  horario: horarioSchema.nullable().optional(),
  contacto: z.string().trim().max(150).nullable().optional(),
  materiales: z.array(z.number().int().positive().max(MAX_INT)).min(1).max(25)
    .refine((ids) => new Set(ids).size === ids.length, 'No se pueden repetir materiales').optional(),
}).strict().refine((datos) => Object.keys(datos).length > 0, 'Indica al menos un campo para actualizar');

export const ORDENES_PUNTOS = ['nombre', '-nombre', 'comuna', '-comuna', 'actualizado_en', '-actualizado_en'] as const;

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);

/** Filtros del panel: /admin/puntos */
export const filtrosPuntosSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(10),
  orden: z.enum(ORDENES_PUNTOS).default('nombre'),
  buscar: textoOpcional(100),
  estado_operativo: z.enum(ESTADOS_OPERATIVOS).optional(),
  comuna: textoOpcional(60),
  categoria_residuo_id: id.optional(),
  entidad_administradora_id: id.optional(),
});

/** Paginación del panel: /admin/entidades */
export const paginaPanelSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  buscar: textoOpcional(100),
});

export type NuevoPunto = z.infer<typeof nuevoPuntoSchema>;
export type EditarPunto = z.infer<typeof editarPuntoSchema>;
export type FiltrosPuntos = z.infer<typeof filtrosPuntosSchema>;
