import { z } from 'zod';

export const filtrosReportesSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'en_revision', 'resuelto', 'rechazado']).optional(),
}).strict();

export const filtrosAlertasSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'en_proceso', 'resuelto', 'cancelado']).optional(),
  urgente: z.enum(['true', 'false']).optional(),
}).strict();

export const filtrosAdministradoresSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  buscar: z.string().trim().max(100).default(''),
}).strict();

export const asignarAlertaSchema = z.object({
  administrador_id: z.number().int().positive(),
}).strict();

export const notaAlertaSchema = z.object({
  nota: z.string().trim().min(1).max(2000),
}).strict();

export const editarAlertaSchema = z.object({
  notas_mantenimiento: z.string().trim().max(2000),
}).strict();

export type FiltrosReportes = z.infer<typeof filtrosReportesSchema>;
export type FiltrosAlertas = z.infer<typeof filtrosAlertasSchema>;
export type FiltrosAdministradores = z.infer<typeof filtrosAdministradoresSchema>;
