// Login de Joaquín (F4-02), traído de FrontEndRebinLogin. Reemplaza al login provisorio.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { AuthLayout, AvisoLento, Campo, CampoClave, detallesDe, useLento } from '../components/AuthUI'
import { API_SIMULADA } from '../config'
import { ErrorApi } from '../services/api'
import { recordarContrasenaPendiente } from '../services/auth'

type Campos = { correo_electronico?: string; contrasena?: string }

export function Login() {
  const { entrar, aviso } = useAuth()
  const navigate = useNavigate()
  const [correo, setCorreo] = useState('')
  const [contrasena, setContrasena] = useState('')
  const [recordar, setRecordar] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [campos, setCampos] = useState<Campos>({})
  const lento = useLento(enviando)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (enviando) return
    const faltas: Campos = {}
    if (!/^\S+@\S+\.\S+$/.test(correo.trim())) faltas.correo_electronico = 'Escribe un correo válido'
    if (!contrasena) faltas.contrasena = 'Escribe tu contraseña'
    setCampos(faltas)
    setError(null)
    if (Object.keys(faltas).length) return

    setEnviando(true)
    try {
      // Al iniciar sesión, SoloVisitantes lleva al panel (personal) o a /cuenta (ciudadanos).
      await entrar(correo.trim(), contrasena, recordar)
    } catch (err) {
      if (err instanceof ErrorApi && err.codigo === 'CORREO_NO_VERIFICADO') {
        // La contraseña era correcta: se lleva a la persona a escribir el código (sin volver a pedirla).
        recordarContrasenaPendiente(correo, contrasena)
        navigate('/verificar-correo', { state: { correo: correo.trim(), aviso: err.message } })
      } else if (err instanceof ErrorApi && err.estado === 422) {
        const d = detallesDe(err)
        setCampos({ correo_electronico: d.correo_electronico?.[0], contrasena: d.contrasena?.[0] })
      } else {
        setError(err instanceof ErrorApi ? err.message : 'Ocurrió un error inesperado. Inténtalo otra vez.')
      }
    } finally {
      setEnviando(false)
    }
  }

  return (
    <AuthLayout>
      <form className="form" onSubmit={enviar} noValidate>
        <h1>Iniciar sesión</h1>
        <p className="lead">Entra con tu correo y tu contraseña.</p>

        {aviso && <div className="notice" role="status">{aviso}</div>}

        <Campo id="correo" etiqueta="Correo electrónico" error={campos.correo_electronico}>
          <input
            id="correo" type="email" inputMode="email" autoComplete="username" autoFocus
            value={correo} onChange={(e) => setCorreo(e.target.value)}
            aria-invalid={!!campos.correo_electronico}
            aria-describedby={campos.correo_electronico ? 'err-correo' : undefined}
          />
        </Campo>
        <CampoClave id="clave" etiqueta="Contraseña" valor={contrasena} onCambio={setContrasena}
          error={campos.contrasena} autoComplete="current-password" />

        <label className="check">
          <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} />
          Mantener la sesión iniciada en este equipo
        </label>

        {error && <div className="alert" role="alert">{error}</div>}
        {enviando && lento && <AvisoLento />}

        <button className="btn" type="submit" disabled={enviando}>
          {enviando ? 'Entrando…' : 'Entrar'}
        </button>
        <p className="cambio">
          ¿No tienes cuenta? <Link to="/crear-cuenta">Crear cuenta</Link>
        </p>
        {API_SIMULADA && (
          <div className="notice" role="note">
            Modo simulado (contraseña rebin1234): superadmin@rebin.cl, entidad@rebin.cl, operador@rebin.cl, ciudadano@rebin.cl
          </div>
        )}
      </form>
    </AuthLayout>
  )
}
