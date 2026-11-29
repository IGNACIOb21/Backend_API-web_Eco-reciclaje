// Página de la cuenta para quien no es personal (Joaquín, FrontEndRebinLogin).
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'

export function Cuenta() {
  const { usuario, sesion, salir } = useAuth()
  if (!usuario) return null

  return (
    <div className="auth">
      <main className="home">
        <h1>Hola, {usuario.nombre_usuario}</h1>
        <p>
          Tu cuenta está verificada ({usuario.correo_electronico}). Desde aquí vas a poder ver tus puntos, tus
          agrupaciones y tus canjes.
        </p>
        {sesion && (
          <p>
            <Link to="/">Ir al panel de administración</Link>
          </p>
        )}
        <button className="btn btn-outline" onClick={() => salir()}>
          Cerrar sesión
        </button>
      </main>
    </div>
  )
}
