// Puntos de reciclaje: lista con filtros, orden y paginación (Johanh, F4-01) y las funciones
// del panel anterior: tarjetas de resumen, agregar punto, desactivar/reactivar y actualizar lista.
import { useState } from 'react'
import { useCambiarEstadoPunto, useCategorias, usePuntos } from '../api/consultas'
import { ESTADOS_OPERATIVOS, type EstadoOperativo, type FiltrosPuntos, type PuntoReciclaje } from '../api/tipos'
import { useAuth } from '../auth/AuthContext'
import { FormularioPunto } from '../components/FormularioPunto'
import { ErrorApi } from '../services/api'

const POR_PAGINA = 10
const ETIQUETA_ESTADO: Record<EstadoOperativo, string> = {
  operativo: 'Operativo',
  lleno: 'Lleno',
  mantenimiento: 'En mantenimiento',
  fuera_servicio: 'Desactivado',
}
const fecha = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'America/Santiago' })

// Roles que pueden crear y cambiar puntos (la API lo valida igual en cada escritura).
const ROLES_EDICION = ['administrador', 'super_admin']

type Mensaje = { texto: string; tipo: 'exito' | 'error' } | null

export function Puntos() {
  const { sesion } = useAuth()
  const [filtros, setFiltros] = useState<FiltrosPuntos>({ pagina: 1, por_pagina: POR_PAGINA, orden: 'nombre' })
  const [formularioAbierto, setFormularioAbierto] = useState(false)
  const [mensaje, setMensaje] = useState<Mensaje>(null)
  const puntos = usePuntos(filtros)
  const categorias = useCategorias()
  const cambiarEstado = useCambiarEstadoPunto()

  const puedeEditar = !!sesion?.roles.some((r) => ROLES_EDICION.includes(r))
  const cambiar = (cambio: Partial<FiltrosPuntos>) => setFiltros((f) => ({ ...f, pagina: 1, ...cambio }))
  const total = puntos.data?.paginacion.total ?? 0
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA))
  const resumen = puntos.data?.resumen

  async function alternarEstado(p: PuntoReciclaje) {
    const desactivar = p.estado_operativo !== 'fuera_servicio'
    const accion = desactivar ? 'Desactivar' : 'Reactivar'
    if (cambiarEstado.isPending || !window.confirm(`¿${accion} el punto “${p.nombre}”? El cambio puede reflejarse en la aplicación.`)) return
    setMensaje(null)
    try {
      await cambiarEstado.mutateAsync({ id: p.punto_reciclaje_id, accion: desactivar ? 'desactivar' : 'reactivar' })
      setMensaje({ texto: `Punto ${desactivar ? 'desactivado' : 'reactivado'} correctamente.`, tipo: 'exito' })
    } catch (err) {
      setMensaje({ texto: err instanceof ErrorApi ? err.message : 'La operación no pudo completarse.', tipo: 'error' })
    }
  }

  return (
    <>
      <div className="fila-titulo">
        <div>
          <div className="eyebrow">Gestión de la red</div>
          <h1>Puntos de reciclaje</h1>
          <p className="subtitulo">
            {sesion?.alcance === 'entidad' ? 'Puntos de tu entidad.' : 'Consulta y organiza los puntos de reciclaje.'}
          </p>
        </div>
        {puedeEditar && (
          <button className="boton" type="button" onClick={() => { setMensaje(null); setFormularioAbierto(true) }}>
            + &nbsp;Agregar punto
          </button>
        )}
      </div>

      {mensaje && (
        <div className={`mensaje ${mensaje.tipo === 'exito' ? 'mensaje-exito' : 'mensaje-error'}`} role="status">
          {mensaje.texto}
        </div>
      )}

      <section className="resumen" aria-label="Resumen de puntos">
        <div className="resumen-tarjeta">
          <div className="resumen-etiqueta">Puntos en la red</div>
          <div className="resumen-numero">{resumen?.total ?? '—'}</div>
          <small>Todos los puntos registrados</small>
        </div>
        <div className="resumen-tarjeta">
          <div className="resumen-etiqueta">Operativos</div>
          <div className="resumen-numero">{resumen?.operativos ?? '—'}</div>
          <small>Disponibles para reciclar</small>
        </div>
        <div className="resumen-tarjeta">
          <div className="resumen-etiqueta">Desactivados</div>
          <div className="resumen-numero">{resumen?.desactivados ?? '—'}</div>
          <small>Fuera de servicio</small>
        </div>
      </section>

      <section className="contenido-caja" aria-labelledby="directorio">
        <div className="contenido-cabecera">
          <div>
            <h2 id="directorio">Directorio de puntos</h2>
            <p>Datos consultados directamente a la API.</p>
          </div>
          <button className="boton-enlace" type="button" onClick={() => void puntos.refetch()} disabled={puntos.isFetching}>
            {puntos.isFetching ? 'Actualizando…' : 'Actualizar lista'}
          </button>
        </div>

        <div className="filtros">
          <input type="search" placeholder="Buscar por nombre o dirección" aria-label="Buscar"
            onChange={(e) => cambiar({ buscar: e.target.value || undefined })} />
          <select aria-label="Estado" onChange={(e) => cambiar({ estado_operativo: (e.target.value || undefined) as EstadoOperativo | undefined })}>
            <option value="">Todos los estados</option>
            {ESTADOS_OPERATIVOS.map((e) => <option key={e} value={e}>{ETIQUETA_ESTADO[e]}</option>)}
          </select>
          <select aria-label="Material" onChange={(e) => cambiar({ categoria_residuo_id: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">Todos los materiales</option>
            {categorias.data?.map((c) => <option key={c.categoria_residuo_id} value={c.categoria_residuo_id}>{c.nombre}</option>)}
          </select>
          <select aria-label="Orden" value={filtros.orden} onChange={(e) => cambiar({ orden: e.target.value })}>
            <option value="nombre">Nombre (A-Z)</option>
            <option value="-actualizado_en">Actualizado recientemente</option>
            <option value="comuna">Comuna</option>
          </select>
        </div>

        {puntos.isError ? (
          <div className="alerta alerta-error" role="alert">{puntos.error.message}</div>
        ) : (
          <div className={`tabla-envoltura ${puntos.isFetching ? 'actualizando' : ''}`}>
            <table className="tabla">
              <thead>
                <tr>
                  <th>Punto</th><th>Comuna</th><th>Materiales</th><th>Estado</th><th>Entidad</th><th>Actualizado</th>
                  {puedeEditar && <th>Acción</th>}
                </tr>
              </thead>
              <tbody>
                {puntos.isPending && <tr><td colSpan={7} className="celda-vacia">Cargando puntos…</td></tr>}
                {puntos.data?.datos.length === 0 && <tr><td colSpan={7} className="celda-vacia">No encontramos puntos con esos filtros.</td></tr>}
                {puntos.data?.datos.map((p) => {
                  const activo = p.estado_operativo !== 'fuera_servicio'
                  return (
                    <tr key={p.punto_reciclaje_id}>
                      <td><strong>{p.nombre}</strong><div className="secundario">{p.direccion || 'Sin dirección'}</div></td>
                      <td>{p.comuna || 'Sin comuna'}</td>
                      <td>{p.categorias.map((c) => c.nombre).join(', ')}</td>
                      <td><span className={`insignia estado-${p.estado_operativo}`}>{ETIQUETA_ESTADO[p.estado_operativo]}</span></td>
                      <td>{p.entidad_nombre ?? '—'}</td>
                      <td>{fecha.format(new Date(p.actualizado_en))}</td>
                      {puedeEditar && (
                        <td>
                          <button type="button" className="accion" disabled={cambiarEstado.isPending}
                            aria-label={`${activo ? 'Desactivar' : 'Reactivar'} ${p.nombre}`}
                            onClick={() => void alternarEstado(p)}>
                            {activo ? 'Desactivar' : 'Reactivar'}
                          </button>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="paginacion">
          <span>{total} puntos · página {filtros.pagina} de {paginas}</span>
          <button disabled={filtros.pagina === 1} onClick={() => setFiltros((f) => ({ ...f, pagina: (f.pagina ?? 1) - 1 }))}>Anterior</button>
          <button disabled={(filtros.pagina ?? 1) >= paginas} onClick={() => setFiltros((f) => ({ ...f, pagina: (f.pagina ?? 1) + 1 }))}>Siguiente</button>
        </div>
      </section>

      <p className="pie">Rebin · Panel de administración</p>

      <FormularioPunto
        abierto={formularioAbierto}
        alCerrar={() => setFormularioAbierto(false)}
        alGuardar={(texto) => {
          setFormularioAbierto(false)
          setFiltros((f) => ({ ...f, pagina: 1 }))
          setMensaje({ texto, tipo: 'exito' })
        }}
      />
    </>
  )
}
