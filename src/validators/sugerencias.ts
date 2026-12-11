import { z } from 'zod';
import { nuevoPuntoSchema } from './puntos.js';

export const filtrosSugerenciasSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'aprobada', 'rechazada']).default('pendiente'),
}).strict();
export const aprobarSugerenciaSchema = nuevoPuntoSchema;
export const rechazarSugerenciaSchema = z.object({
  motivo: z.string().trim().min(1).max(500),
}).strict();
export type FiltrosSugerencias = z.infer<typeof filtrosSugerenciasSchema>;
