import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import type { Alcance } from '../services/auth'

// Sin sesión → /login. Con sesión pero sin rol de personal → /cuenta. Sin permiso para la sección → Resumen.
// Ojo: esto solo oculta pantallas; la API igual valida el rol en cada endpoint.
export function RutaProtegida({ children, alcances }: { children: ReactNode; alcances?: Alcance[] }) {
  const { usuario, sesion, cargando } = useAuth()
  const ubicacion = useLocation()

  if (cargando) return <div className="cargando">Cargando…</div>
  if (!usuario) return <Navigate to="/login" replace state={{ desde: ubicacion.pathname }} />
  if (!sesion) return <Navigate to="/cuenta" replace />
  if (alcances && !alcances.includes(sesion.alcance)) return <Navigate to="/" replace />
  return <>{children}</>
}

/** Adónde va cada persona al iniciar sesión o confirmar su correo. */
export const INICIO_PERSONAL = '/puntos' // administrar los puntos de reciclaje
export const INICIO_CIUDADANO = '/cuenta'

/** Pantallas para quien NO ha iniciado sesión (login, registro, verificación). Con sesión, va a su inicio:
 *  el personal, a administrar los puntos (o a la página que intentaba abrir); el resto, a su cuenta. */
export function SoloVisitantes({ children }: { children: ReactNode }) {
  const { usuario, sesion, cargando } = useAuth()
  const ubicacion = useLocation()
  if (cargando) return <div className="cargando">Cargando…</div>
  if (usuario) {
    const desde = (ubicacion.state as { desde?: string } | null)?.desde
    return <Navigate to={sesion ? desde ?? INICIO_PERSONAL : INICIO_CIUDADANO} replace />
  }
  return <>{children}</>
}

/** Cualquier persona con sesión (por ejemplo, la página de su cuenta). */
export function RequiereUsuario({ children }: { children: ReactNode }) {
  const { usuario, cargando } = useAuth()
  if (cargando) return <div className="cargando">Cargando…</div>
  if (!usuario) return <Navigate to="/login" replace />
  return <>{children}</>
}
