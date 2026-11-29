// Crear cuenta (Joaquín, FrontEndRebinLogin).
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthLayout, AvisoLento, Campo, CampoClave, detallesDe, useLento } from '../components/AuthUI'
import { ErrorApi } from '../services/api'
import { recordarContrasenaPendiente, registrar } from '../services/auth'

type Campos = { nombre_usuario?: string; correo_electronico?: string; contrasena?: string }

// Mismas reglas que valida la API (así el error aparece antes de enviar).
function validar(nombre: string, correo: string, clave: string): Campos {
  const f: Campos = {}
  if (nombre.length < 3) f.nombre_usuario = 'Mínimo 3 caracteres'
  else if (nombre.length > 50) f.nombre_usuario = 'Máximo 50 caracteres'
  else if (!/^[\p{L}\p{N}_.-]+$/u.test(nombre)) f.nombre_usuario = 'Solo letras, números, punto, guion y guion bajo'
  if (!/^\S+@\S+\.\S+$/.test(correo)) f.correo_electronico = 'Escribe un correo válido'
  if (clave.length < 8) f.contrasena = 'La contraseña debe tener al menos 8 caracteres'
  else if (clave.length > 128) f.contrasena = 'La contraseña es demasiado larga'
  return f
}

export function Registro() {
  const navigate = useNavigate()
  const [nombre, setNombre] = useState('')
  const [correo, setCorreo] = useState('')
  const [clave, setClave] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [campos, setCampos] = useState<Campos>({})
  const lento = useLento(enviando)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (enviando) return
    const faltas = validar(nombre.trim(), correo.trim(), clave)
    setCampos(faltas)
    setError(null)
    if (Object.keys(faltas).length) return

    setEnviando(true)
    try {
      const r = await registrar(nombre.trim(), correo.trim(), clave)
      recordarContrasenaPendiente(r.correo_electronico, clave)
      navigate('/verificar-correo', {
        state: { correo: r.correo_electronico, enviado: r.codigo_enviado, minutos: r.codigo_valido_minutos, espera: r.reenvio_en_segundos },
      })
    } catch (err) {
      if (!(err instanceof ErrorApi)) {
        setError('Ocurrió un error inesperado. Inténtalo otra vez.')
      } else if (err.codigo === 'CORREO_SIN_VERIFICAR') {
        recordarContrasenaPendiente(correo, clave)
        navigate('/verificar-correo', { state: { correo: correo.trim(), aviso: 'Ese correo ya tiene una cuenta pendiente. Escribe el código que te enviamos o pide uno nuevo.' } })
      } else if (err.codigo === 'CORREO_EN_USO') {
        setCampos({ correo_electronico: 'Ese correo ya está registrado. Inicia sesión.' })
      } else if (err.codigo === 'NOMBRE_USUARIO_EN_USO') {
        setCampos({ nombre_usuario: 'Ese nombre de usuario ya está en uso' })
      } else if (err.estado === 422) {
        const d = detallesDe(err)
        setCampos({
          nombre_usuario: d.nombre_usuario?.[0],
          correo_electronico: d.correo_electronico?.[0],
          contrasena: d.contrasena?.[0],
        })
      } else {
        setError(err.message)
      }
    } finally {
      setEnviando(false)
    }
  }

  return (
    <AuthLayout>
      <form className="form" onSubmit={enviar} noValidate>
        <h1>Crear cuenta</h1>
        <p className="lead">Te enviaremos un código a tu correo para confirmar que es tuyo.</p>

        <Campo id="nombre" etiqueta="Nombre de usuario" error={campos.nombre_usuario}>
          <input id="nombre" type="text" autoComplete="username" autoFocus value={nombre}
            onChange={(e) => setNombre(e.target.value)} aria-invalid={!!campos.nombre_usuario}
            aria-describedby={campos.nombre_usuario ? 'err-nombre' : undefined} />
        </Campo>
        <Campo id="correo" etiqueta="Correo electrónico" error={campos.correo_electronico}>
          <input id="correo" type="email" inputMode="email" autoComplete="email" value={correo}
            onChange={(e) => setCorreo(e.target.value)} aria-invalid={!!campos.correo_electronico}
            aria-describedby={campos.correo_electronico ? 'err-correo' : undefined} />
        </Campo>
        <CampoClave id="clave" etiqueta="Contraseña (mínimo 8 caracteres)" valor={clave} onCambio={setClave}
          error={campos.contrasena} autoComplete="new-password" />

        {error && <div className="alert" role="alert">{error}</div>}
        {enviando && lento && <AvisoLento />}

        <button className="btn" type="submit" disabled={enviando}>
          {enviando ? 'Creando cuenta…' : 'Crear cuenta'}
        </button>
        <p className="cambio">
          ¿Ya tienes cuenta? <Link to="/login">Iniciar sesión</Link>
        </p>
      </form>
    </AuthLayout>
  )
}
