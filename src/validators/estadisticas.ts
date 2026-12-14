import { z } from 'zod';
import { idSchema } from './puntos.js';
import { fechaSchema } from './reglas.js';

/**
 * Filtros comunes de /admin/estadisticas/*: periodo (fechas de Chile, ambas incluidas), entidad y formato.
 * Sin fechas: los últimos 30 días. El panel tiene un solo rol (administrador), que ve todas las entidades;
 * el filtro por entidad es opcional.
 */
export const filtrosEstadisticasSchema = z
  .object({
    desde: fechaSchema.optional(),
    hasta: fechaSchema.optional(),
    entidad_administradora_id: idSchema.optional(),
    agrupar: z.enum(['dia', 'semana', 'mes']).default('dia'),
    formato: z.enum(['json', 'csv']).default('json'),
    limite: z.coerce.number().int().min(1).max(50).default(10),
  })
  .refine((f) => !f.desde || !f.hasta || f.desde <= f.hasta, { message: '"desde" debe ser anterior o igual a "hasta"', path: ['desde'] })
  .refine(
    (f) => {
      if (!f.desde || !f.hasta) return true;
      const dias = (Date.parse(f.hasta) - Date.parse(f.desde)) / 86400000;
      return dias <= (f.agrupar === 'dia' ? 366 : 3660);
    },
    { message: 'El periodo es demasiado largo (por día, máximo un año)', path: ['hasta'] },
  );

export type FiltrosEstadisticas = z.infer<typeof filtrosEstadisticasSchema>;
