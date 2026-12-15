import { z } from 'zod';

const entero = z.number().int().min(0).max(2147483647);
export const codigoLogroSchema = z.string().regex(/^[a-z0-9_]{1,40}$/, 'Usa minúsculas, números y guiones bajos');
const codigo = codigoLogroSchema;
const camposMision = z.object({
  codigo,
  titulo: z.string().trim().min(1).max(100),
  detalle: z.string().trim().max(3000).nullable(),
  metrica: z.enum(['materiales_distintos', 'escaneos', 'depositos', 'reportes',
    'sugerencias', 'calificaciones']),
  meta: entero.min(1),
  puntos: entero,
  bonus: entero,
  activa: z.boolean(),
}).strict();
export const misionSchema = camposMision.extend({
  detalle: camposMision.shape.detalle.default(null),
  bonus: entero.default(0),
  activa: z.boolean().default(true),
});
export const editarMisionSchema = camposMision.omit({ codigo: true }).partial().refine(
  (v) => Object.keys(v).length > 0, 'Indica al menos un cambio');
export const metaComunaSchema = z.object({
  comuna: z.string().trim().min(1).max(60),
  mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, 'Usa YYYY-MM-01'),
  objetivo: entero.min(1),
}).strict();
export const editarMetaComunaSchema = metaComunaSchema.pick({ objetivo: true });
export const filtrosMetasSchema = z.object({
  mes: metaComunaSchema.shape.mes.optional(),
}).strict();
export type MisionNueva = z.infer<typeof misionSchema>;
export type MisionEditada = z.infer<typeof editarMisionSchema>;
export type MetaComuna = z.infer<typeof metaComunaSchema>;

const familiaBase = z.object({
  nombre: z.string().trim().min(1).max(100),
  descripcion: z.string().trim().max(3000).nullable(),
});
const nivelBase = z.object({
  umbral_logro: entero.min(1),
  puntos_recompensa: entero,
});
export const nivelLogroSchema = nivelBase.strict();
export const editarNivelLogroSchema = nivelBase.partial().strict().refine(
  (v) => Object.keys(v).length > 0, 'Indica al menos un cambio');
export const familiaLogroSchema = familiaBase.extend({
  codigo,
  metrica: z.union([
    z.enum(['reciclajes', 'reportes', 'calificaciones', 'racha']),
    z.string().regex(/^categoria:[a-z0-9_]{1,20}$/),
  ]),
  niveles: z.array(nivelBase.strict()).min(1).max(5).refine(
    (niveles) => niveles.every((v, i) => i === 0 || v.umbral_logro > niveles[i - 1]!.umbral_logro),
    'Las metas deben crecer entre niveles'),
}).strict();
export const editarFamiliaLogroSchema = familiaBase.partial().strict().refine(
  (v) => Object.keys(v).length > 0, 'Indica al menos un cambio');
export type FamiliaLogro = z.infer<typeof familiaLogroSchema>;
export type FamiliaEditada = z.infer<typeof editarFamiliaLogroSchema>;
export type NivelLogro = z.infer<typeof nivelLogroSchema>;
export type NivelEditado = z.infer<typeof editarNivelLogroSchema>;

export const claveConfigSchema = z.enum(['max_misiones_semana', 'bonus_misiones_habilitado']);
export const maxMisionesSchema = z.object({
  valor: z.number().int().min(1).max(50),
}).strict();
export const bonusMisionesSchema = z.object({
  valor: z.boolean(),
}).strict();
