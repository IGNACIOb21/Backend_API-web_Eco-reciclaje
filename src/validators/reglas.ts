import { z } from 'zod';
import { idSchema } from './puntos.js';

const MAX_INT = 2147483647;
const idNumero = z.number().int().positive().max(MAX_INT);

/** Fecha "AAAA-MM-DD" que exista de verdad (rechaza 2026-02-30). */
export const fechaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'No es una fecha válida');

const puntos = z.number().int('Debe ser un número entero').min(1, 'Debe ser al menos 1').max(100000);

/** POST /admin/reglas. Sin entidad = regla general (vale para todas las entidades sin regla propia). */
export const nuevaReglaSchema = z
  .object({
    categoria_residuo_id: idNumero,
    entidad_administradora_id: idNumero.nullable().default(null),
    puntos_unitarios: puntos,
    fecha_inicio_vigencia: fechaSchema.optional(),
    fecha_fin_vigencia: fechaSchema.nullable().default(null),
  })
  .strict()
  .refine((r) => !r.fecha_inicio_vigencia || !r.fecha_fin_vigencia || r.fecha_fin_vigencia >= r.fecha_inicio_vigencia, {
    message: 'La vigencia no puede terminar antes de empezar',
    path: ['fecha_fin_vigencia'],
  });

/** PATCH /admin/reglas/:id. La categoría y la entidad no cambian (para eso se crea otra regla). */
export const editarReglaSchema = z
  .object({
    puntos_unitarios: puntos.optional(),
    fecha_inicio_vigencia: fechaSchema.optional(),
    fecha_fin_vigencia: fechaSchema.nullable().optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).length > 0, { message: 'No hay cambios', path: ['cuerpo'] })
  .refine((r) => !r.fecha_inicio_vigencia || !r.fecha_fin_vigencia || r.fecha_fin_vigencia >= r.fecha_inicio_vigencia, {
    message: 'La vigencia no puede terminar antes de empezar',
    path: ['fecha_fin_vigencia'],
  });

const booleanoQuery = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

/** GET /admin/reglas. entidad_administradora_id=general filtra las reglas sin entidad. */
export const filtrosReglasSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(50),
  categoria_residuo_id: idSchema.optional(),
  entidad_administradora_id: z.union([z.literal('general'), idSchema]).optional(),
  activa: booleanoQuery,
  vigente_en: fechaSchema.optional(),
});

/** GET /admin/reglas/vista-previa: ¿cuántos puntos da esta cantidad, en esta entidad, ese día? */
export const vistaPreviaSchema = z.object({
  categoria_residuo_id: idSchema,
  entidad_administradora_id: idSchema.optional(),
  cantidad: z.coerce.number().positive().max(100000).default(1),
  fecha: fechaSchema.optional(),
});

/** PATCH /admin/niveles/:id */
export const editarNivelSchema = z
  .object({
    nombre: z.string().trim().min(1).max(50).optional(),
    puntos_minimos: z.number().int().min(0).max(10000000).optional(),
    descripcion: z.string().trim().max(200).nullable().optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).length > 0, { message: 'No hay cambios', path: ['cuerpo'] });

export type NuevaRegla = z.infer<typeof nuevaReglaSchema>;
export type EditarRegla = z.infer<typeof editarReglaSchema>;
export type FiltrosReglas = z.infer<typeof filtrosReglasSchema>;
export type VistaPrevia = z.infer<typeof vistaPreviaSchema>;
export type EditarNivel = z.infer<typeof editarNivelSchema>;
