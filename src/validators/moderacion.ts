import { z } from 'zod';

export const filtrosModeracionSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'mantenido', 'oculto']).default('pendiente'),
}).strict();

export const ocultarComentarioSchema = z.object({
  motivo: z.string().trim().min(1).max(50),
}).strict();

export const alertarComentarioSchema = z.object({
  motivo: z.string().trim().min(1).max(500),
}).strict();

export type FiltrosModeracion = z.infer<typeof filtrosModeracionSchema>;
