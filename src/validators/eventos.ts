import { z } from 'zod';

const fecha = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString());
const positivo = z.number().int().min(1).max(2147483647);
const campos = z.object({
  entidad_administradora_id: positivo,
  punto_reciclaje_id: positivo.nullable(),
  nombre_evento: z.string().trim().min(1).max(100),
  descripcion: z.string().trim().max(3000).nullable(),
  lugar: z.string().trim().min(1).max(200).nullable(),
  fecha_inicio: fecha,
  fecha_fin: fecha,
  cupos: positivo.nullable(),
  puntos_bonificacion: z.number().int().min(0).max(2147483647),
}).strict();
const fechasValidas = (v: { fecha_inicio?: string; fecha_fin?: string }) =>
  !v.fecha_inicio || !v.fecha_fin || v.fecha_fin >= v.fecha_inicio;
export const nuevoEventoSchema = campos.extend({
  punto_reciclaje_id: campos.shape.punto_reciclaje_id.default(null),
  descripcion: campos.shape.descripcion.default(null),
  lugar: campos.shape.lugar.default(null),
  cupos: campos.shape.cupos.default(null),
  puntos_bonificacion: campos.shape.puntos_bonificacion.default(0),
}).refine(fechasValidas, 'La fecha final no puede preceder a la inicial');
export const editarEventoSchema = campos.partial().refine(
  (v) => Object.keys(v).length > 0 && fechasValidas(v),
  'Indica cambios y fechas en orden');
export const filtrosEventosSchema = z.object({
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
  por_pagina: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export type NuevoEvento = z.infer<typeof nuevoEventoSchema>;
export type EditarEvento = z.infer<typeof editarEventoSchema>;
export type FiltrosEventos = z.infer<typeof filtrosEventosSchema>;
