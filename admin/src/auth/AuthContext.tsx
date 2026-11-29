import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { RespuestaTokens, UsuarioActual } from '../api/tipos'
import { guardarTokens, leerTokenRefresco, registrarAlExpirarSesion, renovarSesion } from '../services/api'
import { aSesion, alcanceDe, cerrarSesionApi, iniciarSesion, obtenerUsuarioActual, type Sesion } from '../services/auth'

interface ValorAuth {
  /** Cualquier persona con sesión iniciada (ciudadano o personal). */
  usuario: UsuarioActual | null
  /** Solo el personal del panel: null si la persona no tiene un rol de personal. */
  sesion: Sesion | null
  cargando: boolean
  aviso: string | null
  entrar: (correo: string, contrasena: string, recordar: boolean) => Promise<void>
  /** Abre la sesión con tokens ya emitidos por la API (por ejemplo, al verificar el correo). */
  abrirSesion: (tokens: RespuestaTokens, recordar: boolean) => Promise<void>
  salir: (aviso?: string) => void
}

const AuthContext = createContext<ValorAuth | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<UsuarioActual | null>(null)
  const [sesion, setSesion] = useState<Sesion | null>(null)
  const [cargando, setCargando] = useState(true)
  const [aviso, setAviso] = useState<string | null>(null)

  const olvidar = useCallback(() => {
    guardarTokens(null)
    setUsuario(null)
    setSesion(null)
  }, [])

  const salir = useCallback((motivo?: string) => {
    const refresco = leerTokenRefresco()?.token
    if (refresco) void cerrarSesionApi(refresco).catch(() => undefined)
    olvidar()
    setAviso(motivo ?? null)
  }, [olvidar])

  // Pregunta a la API quién es. El personal entra al panel; el resto, a su cuenta.
  const cargarSesion = useCallback(async () => {
    const u = await obtenerUsuarioActual()
    const alcance = alcanceDe(u.roles)
    setUsuario(u)
    setSesion(alcance ? aSesion(u, alcance) : null)
  }, [])

  // Al abrir la página: si hay token de refresco guardado, intenta recuperar la sesión.
  useEffect(() => {
    registrarAlExpirarSesion(() => {
      olvidar()
      setAviso('Tu sesión expiró. Vuelve a iniciar sesión.')
    })
    ;(async () => {
      try {
        if (leerTokenRefresco() && (await renovarSesion())) await cargarSesion()
      } catch {
        guardarTokens(null)
      } finally {
        setCargando(false)
      }
    })()
  }, [cargarSesion, olvidar])

  const abrirSesion = useCallback(async (tokens: RespuestaTokens, recordar: boolean) => {
    setAviso(null)
    guardarTokens(tokens, recordar)
    try {
      await cargarSesion()
    } catch (e) {
      salir()
      throw e
    }
  }, [cargarSesion, salir])

  const entrar = useCallback(async (correo: string, contrasena: string, recordar: boolean) => {
    await abrirSesion(await iniciarSesion({ correo_electronico: correo, contrasena }), recordar)
  }, [abrirSesion])

  return (
    <AuthContext.Provider value={{ usuario, sesion, cargando, aviso, entrar, abrirSesion, salir }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return ctx
}
