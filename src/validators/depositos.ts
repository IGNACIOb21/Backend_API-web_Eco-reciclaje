import { z } from 'zod';
import { idSchema } from './puntos.js';
import { fechaSchema } from './reglas.js';

/** Los mismos valores que reciclaje.estado_validacion en la nube. */
export const ESTADOS_DEPOSITO = ['en_revision', 'aprobado', 'rechazado'] as const;
export type EstadoDeposito = (typeof ESTADOS_DEPOSITO)[number];

/** GET /admin/depositos. Por defecto, la cola (en_revision), los más antiguos primero. 'por_revisar' = 'en_revision'. */
export const filtrosDepositosSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  estado: z.enum([...ESTADOS_DEPOSITO, 'por_revisar', 'todos']).default('por_revisar'),
  punto_reciclaje_id: idSchema.optional(),
  usuario_id: idSchema.optional(),
  categoria_residuo_id: idSchema.optional(),
  desde: fechaSchema.optional(),
  hasta: fechaSchema.optional(),
  /** true = solo los que tienen al menos una señal de sospecha. */
  con_senales: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

const motivo = z.string().trim().min(3, 'Escribe el motivo (al menos 3 letras)').max(500);

/** POST /admin/depositos/:id/rechazar */
export const rechazarSchema = z.object({ motivo }).strict();

/** POST /admin/depositos/lote: aprobar o rechazar varios de una vez (el motivo es obligatorio al rechazar). */
export const loteSchema = z
  .object({
    ids: z
      .array(z.number().int().positive().max(2147483647))
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, 'No repitas depósitos'),
    accion: z.enum(['aprobar', 'rechazar']),
    motivo: motivo.optional(),
  })
  .strict()
  .refine((l) => l.accion === 'aprobar' || !!l.motivo, { message: 'Escribe el motivo del rechazo', path: ['motivo'] });

export type FiltrosDepositos = z.infer<typeof filtrosDepositosSchema>;
export type Lote = z.infer<typeof loteSchema>;
