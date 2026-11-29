// Verificar el correo con el código de 6 dígitos (Joaquín, FrontEndRebinLogin).
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { AuthLayout, AvisoLento, Campo, CampoClave, useLento } from '../components/AuthUI'
import { ErrorApi } from '../services/api'
import { contrasenaRecordada, olvidarContrasenaPendiente, reenviarCodigo, verificarCorreo } from '../services/auth'

interface Estado {
  correo?: string
  enviado?: boolean
  minutos?: number
  espera?: number
  aviso?: string
}

export function Verificar() {
  const { abrirSesion } = useAuth()
  const ubicacion = useLocation()
  const inicial = (ubicacion.state ?? {}) as Estado

  const [correo, setCorreo] = useState(inicial.correo ?? '')
  const [codigo, setCodigo] = useState('')
  // La contraseña de la cuenta: se toma de memoria si viene de crear la cuenta o del login; si no, se pide.
  const [recordada] = useState(() => contrasenaRecordada(inicial.correo ?? ''))
  const [clave, setClave] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(inicial.aviso ?? null)
  const [espera, setEspera] = useState(inicial.espera ?? 0) // segundos para poder reenviar
  const [reenviando, setReenviando] = useState(false)
  const lento = useLento(enviando)

  useEffect(() => {
    if (espera <= 0) return
    const t = setTimeout(() => setEspera((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [espera])

  const correoValido = /^\S+@\S+\.\S+$/.test(correo.trim())

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (enviando) return
    setError(null)
    if (!correoValido) return setError('Escribe el correo con el que te registraste.')
    if (!/^\d{6}$/.test(codigo)) return setError('El código tiene 6 dígitos.')
    const contrasena = recordada ?? clave
    if (!contrasena) return setError('Escribe la contraseña con la que creaste la cuenta.')

    setEnviando(true)
    try {
      // Con la sesión abierta, SoloVisitantes lleva al personal a administrar los puntos y al resto a su cuenta.
      await abrirSesion(await verificarCorreo(correo.trim(), codigo, contrasena), false)
      olvidarContrasenaPendiente()
    } catch (err) {
      if (err instanceof ErrorApi && err.codigo === 'CORREO_YA_VERIFICADO') {
        setError('Ese correo ya está verificado. Puedes iniciar sesión.')
      } else {
        setError(err instanceof ErrorApi ? err.message : 'Ocurrió un error inesperado. Inténtalo otra vez.')
      }
    } finally {
      setEnviando(false)
    }
  }

  async function reenviar() {
    if (reenviando || espera > 0) return
    setError(null)
    setInfo(null)
    if (!correoValido) return setError('Escribe el correo con el que te registraste.')
    setReenviando(true)
    try {
      await reenviarCodigo(correo.trim())
      setCodigo('')
      setInfo(`Si el correo corresponde a una cuenta pendiente, enviamos un código nuevo a ${correo.trim()}.`)
      setEspera(60)
    } catch (err) {
      setError(err instanceof ErrorApi ? err.message : 'Ocurrió un error inesperado. Inténtalo otra vez.')
    } finally {
      setReenviando(false)
    }
  }

  return (
    <AuthLayout>
      <form className="form" onSubmit={enviar} noValidate>
        <h1>Verifica tu correo</h1>
        <p className="lead">
          {inicial.correo
            ? `Escribe el código de 6 dígitos que enviamos a ${inicial.correo}. Vence en ${inicial.minutos ?? 15} minutos.`
            : 'Escribe tu correo y el código de 6 dígitos que te enviamos.'}
        </p>

        {inicial.enviado === false && (
          <div className="alert" role="alert">No pudimos enviar el correo. Pulsa «Reenviar código».</div>
        )}
        {info && <div className="notice" role="status">{info}</div>}
        {import.meta.env.DEV && (
          <div className="notice" role="note">
            Modo desarrollo: con Ethereal el correo no llega a una bandeja real. Abre el enlace que la API imprime en su consola.
          </div>
        )}

        {!inicial.correo && (
          <Campo id="correo" etiqueta="Correo electrónico">
            <input id="correo" type="email" inputMode="email" autoComplete="email" value={correo}
              onChange={(e) => setCorreo(e.target.value)} />
          </Campo>
        )}

        <Campo id="codigo" etiqueta="Código de verificación">
          <input
            id="codigo" className="codigo" type="text" inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} autoFocus value={codigo} placeholder="000000"
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
          />
        </Campo>

        {!recordada && (
          <CampoClave id="clave" etiqueta="Contraseña de tu cuenta" valor={clave} onCambio={setClave}
            autoComplete="current-password" />
        )}

        {error && <div className="alert" role="alert">{error}</div>}
        {enviando && lento && <AvisoLento />}

        <button className="btn" type="submit" disabled={enviando}>
          {enviando ? 'Verificando…' : 'Verificar correo'}
        </button>
        <p className="cambio">
          <button type="button" className="enlace-texto" onClick={reenviar} disabled={reenviando || espera > 0}>
            {espera > 0 ? `Reenviar código en ${espera} s` : reenviando ? 'Enviando…' : 'Reenviar código'}
          </button>
          {' · '}
          <Link to="/login">Volver a iniciar sesión</Link>
        </p>
      </form>
    </AuthLayout>
  )
}
