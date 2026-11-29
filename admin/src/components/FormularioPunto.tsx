// Formulario "Agregar punto" (mismo contenido que el panel anterior, web/panel.html).
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useCategorias, useCrearPunto, useEntidades } from '../api/consultas'
import { ErrorApi } from '../services/api'

interface Props {
  abierto: boolean
  alCerrar: () => void
  alGuardar: (mensaje: string) => void
}

const VACIO = { nombre: '', direccion: '', comuna: '', entidad: '', latitud: '', longitud: '' }

/** Primer mensaje útil de un error de la API (en un 422 viene el detalle por campo). */
function mensajeDe(error: unknown) {
  if (!(error instanceof ErrorApi)) return 'Ocurrió un error inesperado. Inténtalo otra vez.'
  const detalles = error.detalles as Record<string, string[]> | null | undefined
  const primero = detalles && Object.entries(detalles)[0]
  return primero ? `${error.message}: ${primero[0]} — ${primero[1][0]}` : error.message
}

export function FormularioPunto({ abierto, alCerrar, alGuardar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const [datos, setDatos] = useState(VACIO)
  const [materiales, setMateriales] = useState<number[]>([])
  const [error, setError] = useState('')
  const categorias = useCategorias()
  const entidades = useEntidades(abierto)
  const crear = useCrearPunto()

  // Abre y cierra el <dialog> nativo (Esc también lo cierra).
  useEffect(() => {
    const d = dialogo.current
    if (!d) return
    if (abierto && !d.open) {
      setDatos(VACIO)
      setMateriales([])
      setError('')
      d.showModal()
    }
    if (!abierto && d.open) d.close()
  }, [abierto])

  const cambiar = (campo: keyof typeof VACIO) => (e: { target: { value: string } }) =>
    setDatos((d) => ({ ...d, [campo]: e.target.value }))

  const alternar = (id: number) =>
    setMateriales((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]))

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (crear.isPending) return
    setError('')
    if (!materiales.length) return setError('Selecciona al menos un material.')
    if (!datos.entidad) return setError('Selecciona una entidad.')
    try {
      await crear.mutateAsync({
        nombre_punto: datos.nombre.trim(),
        direccion_completa: datos.direccion.trim(),
        comuna: datos.comuna.trim(),
        coordenada_latitud: Number(datos.latitud),
        coordenada_longitud: Number(datos.longitud),
        entidad_administradora_id: Number(datos.entidad),
        materiales,
      })
      alGuardar('Punto guardado correctamente.')
    } catch (err) {
      setError(mensajeDe(err))
    }
  }

  const sinCatalogos = !categorias.isPending && !entidades.isPending &&
    (!categorias.data?.length || !entidades.data?.length)

  return (
    <dialog ref={dialogo} aria-labelledby="titulo-formulario" onClose={alCerrar}>
      <form className="modal" onSubmit={enviar}>
        <h2 id="titulo-formulario">Agregar punto</h2>
        <p>Completa los datos del punto. Se guardará en la base y podrá aparecer en la aplicación.</p>

        <label htmlFor="nombre">Nombre del punto</label>
        <input id="nombre" required maxLength={100} placeholder="Ej. Punto Verde Norte" value={datos.nombre} onChange={cambiar('nombre')} />

        <label htmlFor="direccion">Dirección</label>
        <input id="direccion" required maxLength={200} placeholder="Ej. Avenida Principal 123" value={datos.direccion} onChange={cambiar('direccion')} />

        <div className="grid2">
          <div>
            <label htmlFor="comuna">Comuna</label>
            <input id="comuna" required maxLength={60} placeholder="Ej. Santiago" value={datos.comuna} onChange={cambiar('comuna')} />
          </div>
          <div>
            <label htmlFor="entidad">Entidad administradora</label>
            <select id="entidad" required value={datos.entidad} onChange={cambiar('entidad')}>
              <option value="">Selecciona una entidad</option>
              {entidades.data?.map((x) => (
                <option key={x.entidad_administradora_id} value={x.entidad_administradora_id}>{x.nombre}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid2">
          <div>
            <label htmlFor="latitud">Latitud</label>
            <input id="latitud" type="number" required step="any" min={-90} max={90} placeholder="Ej. -33.45" value={datos.latitud} onChange={cambiar('latitud')} />
          </div>
          <div>
            <label htmlFor="longitud">Longitud</label>
            <input id="longitud" type="number" required step="any" min={-180} max={180} placeholder="Ej. -70.65" value={datos.longitud} onChange={cambiar('longitud')} />
          </div>
        </div>
        <p className="pista">Las coordenadas indican la ubicación que tendría el punto en el mapa.</p>

        <fieldset>
          <legend>Materiales que recibe</legend>
          <div className="checks">
            {categorias.data?.map((c) => (
              <label key={c.categoria_residuo_id} className="check">
                <input type="checkbox" checked={materiales.includes(c.categoria_residuo_id)} onChange={() => alternar(c.categoria_residuo_id)} />
                {c.nombre}
              </label>
            ))}
          </div>
        </fieldset>

        {sinCatalogos && <p className="texto-error">Faltan entidades o materiales. No es posible agregar puntos todavía.</p>}
        <p className="texto-error" role="alert">{error}</p>

        <div className="acciones">
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
          <button type="submit" className="boton" disabled={crear.isPending || sinCatalogos}>
            {crear.isPending ? 'Guardando…' : 'Guardar punto'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
