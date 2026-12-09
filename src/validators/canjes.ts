import { z } from 'zod';

export const filtrosCanjesSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum(['pendiente', 'aprobado', 'entregado', 'cancelado', 'rechazado']).optional(),
});

export const paginaBeneficiosSchema = filtrosCanjesSchema.omit({ estado: true });
export type FiltrosCanjes = z.infer<typeof filtrosCanjesSchema>;
export type PaginaBeneficios = z.infer<typeof paginaBeneficiosSchema>;
