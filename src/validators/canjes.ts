import { z } from 'zod';

export const filtrosCanjesSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'aprobado', 'entregado', 'cancelado', 'rechazado']).optional(),
});

export const paginaBeneficiosSchema = filtrosCanjesSchema.omit({ estado: true });
export type FiltrosCanjes = z.infer<typeof filtrosCanjesSchema>;
export type PaginaBeneficios = z.infer<typeof paginaBeneficiosSchema>;

const fechaVigencia = z.iso.datetime({ offset: true }).nullable();
const imagenBeneficio = z.string().trim().max(2048).url()
  .refine((url) => /^https?:\/\//i.test(url), 'La imagen debe tener una URL HTTP o HTTPS').nullable();

const vigenciaOrdenada = (datos: { vigencia_inicio?: string | null; vigencia_fin?: string | null }) =>
  !datos.vigencia_inicio || !datos.vigencia_fin || Date.parse(datos.vigencia_fin) >= Date.parse(datos.vigencia_inicio);

const camposBeneficio = z.object({
  nombre_beneficio: z.string().trim().min(1).max(100),
  descripcion: z.string().trim().max(5000).nullable(),
  costo_puntos: z.number().int().min(1).max(2147483647),
  cantidad_disponible: z.number().int().min(0).max(2147483647).nullable(),
  entidad_administradora_id: z.number().int().min(1).max(2147483647),
  imagen_url: imagenBeneficio,
  vigencia_inicio: fechaVigencia,
  vigencia_fin: fechaVigencia,
});

export const nuevoBeneficioSchema = camposBeneficio.extend({
  descripcion: camposBeneficio.shape.descripcion.default(null),
  cantidad_disponible: camposBeneficio.shape.cantidad_disponible.default(null),
  imagen_url: imagenBeneficio.default(null),
  vigencia_inicio: fechaVigencia.default(null),
  vigencia_fin: fechaVigencia.default(null),
}).strict().refine(vigenciaOrdenada, { path: ['vigencia_fin'], message: 'El fin no puede ser anterior al inicio' });
export const editarBeneficioSchema = camposBeneficio.partial().strict()
  .refine((datos) => Object.keys(datos).length > 0, 'Debes indicar al menos un campo')
  .refine(vigenciaOrdenada, { path: ['vigencia_fin'], message: 'El fin no puede ser anterior al inicio' });
export type NuevoBeneficio = z.infer<typeof nuevoBeneficioSchema>;
export type EditarBeneficio = z.infer<typeof editarBeneficioSchema>;

export const validarCanjeSchema = z.object({
  codigo: z.string().trim().min(1).max(12).toUpperCase(),
}).strict();

export const cancelarCanjeSchema = z.object({
  motivo: z.string().trim().min(1).max(1000),
}).strict();
