// Consultas de datos con TanStack Query (caché, reintentos, estados de carga).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { pedir } from '../services/api'
import type { CategoriaResiduo, EntidadSimple, FiltrosPuntos, ListaPuntos, NuevoPunto, Paginado } from './tipos'

export const claves = {
  puntos: (f: FiltrosPuntos) => ['puntos', f] as const,
  todosLosPuntos: ['puntos'] as const,
  categorias: ['categorias'] as const,
  entidades: ['entidades'] as const,
}

export function usePuntos(filtros: FiltrosPuntos) {
  return useQuery({
    queryKey: claves.puntos(filtros),
    queryFn: () => pedir<ListaPuntos>('/admin/puntos', { consulta: { ...filtros } }),
    placeholderData: keepPreviousData,
  })
}

export function useCategorias() {
  return useQuery({
    queryKey: claves.categorias,
    queryFn: () => pedir<{ datos: CategoriaResiduo[] }>('/admin/categorias').then((r) => r.datos),
    staleTime: 10 * 60 * 1000,
  })
}

/** Entidades para el formulario de nuevo punto (hasta 100). */
export function useEntidades(activo: boolean) {
  return useQuery({
    queryKey: claves.entidades,
    queryFn: () => pedir<Paginado<EntidadSimple>>('/admin/entidades', { consulta: { por_pagina: 100 } }).then((r) => r.datos),
    staleTime: 10 * 60 * 1000,
    enabled: activo,
  })
}

/** Crea un punto (POST /puntos). Al terminar, recarga la lista. */
export function useCrearPunto() {
  const cliente = useQueryClient()
  return useMutation({
    mutationFn: (punto: NuevoPunto) =>
      pedir<{ datos: { punto_reciclaje_id: number } }>('/puntos', { method: 'POST', cuerpo: punto }).then((r) => r.datos),
    onSuccess: () => cliente.invalidateQueries({ queryKey: claves.todosLosPuntos }),
  })
}

/** Desactiva (fuera de servicio) o reactiva un punto. Al terminar, recarga la lista. */
export function useCambiarEstadoPunto() {
  const cliente = useQueryClient()
  return useMutation({
    mutationFn: ({ id, accion }: { id: number; accion: 'desactivar' | 'reactivar' }) =>
      pedir(`/puntos/${id}/${accion}`, { method: 'POST', cuerpo: {} }),
    onSuccess: () => cliente.invalidateQueries({ queryKey: claves.todosLosPuntos }),
  })
}
