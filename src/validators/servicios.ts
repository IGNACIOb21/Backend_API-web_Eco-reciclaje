import { z } from 'zod';

const lista = z.array(z.string().trim().min(1).max(80)).min(1).max(30).refine(
  (v) => new Set(v.map((x) => x.toLowerCase())).size === v.length,
  'No repitas valores');
const campos = z.object({
  nombre: z.string().trim().min(1).max(100),
  contacto: z.string().trim().min(1).max(150),
  descripcion: z.string().trim().max(3000).nullable(),
  comunas: lista,
  materiales: lista,
  retira_a_domicilio: z.boolean(),
  horario: z.record(z.string(), z.unknown()).nullable(),
}).strict();
export const nuevoServicioSchema = campos.extend({
  descripcion: campos.shape.descripcion.default(null),
  retira_a_domicilio: campos.shape.retira_a_domicilio.default(false),
  horario: campos.shape.horario.default(null),
});
export const editarServicioSchema = campos.partial().refine(
  (v) => Object.keys(v).length > 0, 'Indica al menos un cambio');
export const filtrosServiciosSchema = z.object({
  estado: z.enum(['pendiente', 'activo', 'rechazado', 'inactivo']).optional(),
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export const rechazoServicioSchema = z.object({
  motivo: z.string().trim().min(1).max(500),
}).strict();
export type NuevoServicio = z.infer<typeof nuevoServicioSchema>;
export type EditarServicio = z.infer<typeof editarServicioSchema>;
export type FiltrosServicios = z.infer<typeof filtrosServiciosSchema>;
