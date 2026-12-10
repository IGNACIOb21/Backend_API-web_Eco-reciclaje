import { z } from 'zod';

export const filtrosCanjesSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'aprobado', 'entregado', 'cancelado', 'rechazado']).optional(),
});

export const paginaBeneficiosSchema = filtrosCanjesSchema.omit({ estado: true });
export type FiltrosCanjes = z.infer<typeof filtrosCanjesSchema>;
export type PaginaBeneficios = z.infer<typeof paginaBeneficiosSchema>;

const camposBeneficio = z.object({
  nombre_beneficio: z.string().trim().min(1).max(100),
  descripcion: z.string().trim().max(5000).nullable(),
  costo_puntos: z.number().int().min(1).max(2147483647),
  cantidad_disponible: z.number().int().min(0).max(2147483647).nullable(),
  entidad_administradora_id: z.number().int().min(1).max(2147483647),
});

export const nuevoBeneficioSchema = camposBeneficio.extend({
  descripcion: camposBeneficio.shape.descripcion.default(null),
  cantidad_disponible: camposBeneficio.shape.cantidad_disponible.default(null),
}).strict();
export const editarBeneficioSchema = camposBeneficio.partial().strict().refine(
  (datos) => Object.keys(datos).length > 0, 'Debes indicar al menos un campo',
);
export type NuevoBeneficio = z.infer<typeof nuevoBeneficioSchema>;
export type EditarBeneficio = z.infer<typeof editarBeneficioSchema>;

export const validarCanjeSchema = z.object({
  codigo: z.string().trim().min(1).max(12).toUpperCase(),
}).strict();

export const cancelarCanjeSchema = z.object({
  motivo: z.string().trim().min(1).max(1000),
}).strict();
