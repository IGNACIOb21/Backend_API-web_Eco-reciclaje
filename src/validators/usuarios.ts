import { z } from 'zod';

export const ORDENES_USUARIOS = ['nombre', '-nombre', 'correo', '-correo', 'id', '-id'] as const;

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);

/** Filtros del listado: /admin/usuarios */
export const filtrosUsuariosSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
  orden: z.enum(ORDENES_USUARIOS).default('nombre'),
  buscar: textoOpcional(100),
  rol: textoOpcional(50),
  activo: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

export type FiltrosUsuarios = z.infer<typeof filtrosUsuariosSchema>;

/** Rol que se puede dar o quitar desde el panel. Los demás roles (ciudadano, trabajador) no se gestionan aquí. */
export const ROL_GESTIONABLE = 'administrador';

/** POST /admin/usuarios/:id/roles — se indica el rol por nombre o por su número (rol_id). */
export const darRolSchema = z
  .object({ rol: z.string().trim().min(1).max(50).optional(), rol_id: z.number().int().positive().optional() })
  .refine((v) => (v.rol === undefined) !== (v.rol_id === undefined), { message: 'Indica el rol (rol) o su número (rol_id), solo uno', path: ['rol'] });
