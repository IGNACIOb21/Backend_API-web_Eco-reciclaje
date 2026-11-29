// Pantallas de acceso de Joaquín (login, crear cuenta, verificar correo), traídas de FrontEndRebinLogin.
// Sus estilos están en src/auth/auth.css y solo se aplican dentro de .auth.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { ErrorApi } from '../services/api';

// Los contenedores y colores de la tabla categorias_residuo. `texto` es el color legible sobre cada fondo.
const TINTA = '#14231C';
const CONTENEDORES = [
  { nombre: 'Latas', color: '#E07B39', texto: TINTA, alto: 70 },
  { nombre: 'Pilas', color: '#E0483F', texto: TINTA, alto: 56 },
  { nombre: 'Tetra Pak', color: '#7C4DBE', texto: '#fff', alto: 84 },
  { nombre: 'Vidrio', color: '#2E9E5B', texto: TINTA, alto: 64 },
  { nombre: 'Metal', color: '#8C8F94', texto: TINTA, alto: 52 },
  { nombre: 'Plástico', color: '#F2B705', texto: TINTA, alto: 78 }, // aquí cae el envase
  { nombre: 'Papel y cartón', color: '#2E7DD1', texto: '#fff', alto: 82 },
  { nombre: 'Aceite usado', color: '#8B5E3C', texto: '#fff', alto: 60 },
];
const CONTENEDOR_DESTINO = 5;

/** Pantalla dividida: marca a la izquierda, formulario a la derecha. La usan login, registro y verificación. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth login">
      <aside className="brand">
        <div className="wordmark">
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#1B7A46" />
            <rect x="7" y="9" width="18" height="4" rx="2" fill="#fff" />
            <circle cx="16" cy="21" r="3" fill="#fff" />
          </svg>
          Rebin
        </div>
        <h2>Recicla, suma puntos y canjéalos por beneficios.</h2>
        <p>Una red de puntos de reciclaje con una sola cuenta: la misma para la app y para este sitio.</p>

        <div className="stage" aria-hidden="true">
          {CONTENEDORES.map((c, i) => (
            <div
              key={c.nombre}
              className={`bin${i === CONTENEDOR_DESTINO ? ' bin-destino' : ''}`}
              style={{ '--c': c.color, '--t': c.texto, '--h': `${c.alto}%`, '--i': i } as CSSProperties}
            >
              {i === CONTENEDOR_DESTINO && <i className="item" />}
              <span>{c.nombre}</span>
            </div>
          ))}
        </div>
      </aside>
      <main className="auth-panel">{children}</main>
    </div>
  );
}

/** Campo con etiqueta y mensaje de error enlazados para lectores de pantalla. */
export function Campo({ id, etiqueta, error, children }: { id: string; etiqueta: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{etiqueta}</label>
      {children}
      {error && (
        <p className="field-error" id={`err-${id}`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function CampoClave({
  id, etiqueta, valor, onCambio, error, autoComplete,
}: { id: string; etiqueta: string; valor: string; onCambio: (v: string) => void; error?: string; autoComplete: string }) {
  const [ver, setVer] = useState(false);
  return (
    <Campo id={id} etiqueta={etiqueta} error={error}>
      <div className="input-wrap">
        <input
          id={id}
          type={ver ? 'text' : 'password'}
          autoComplete={autoComplete}
          className="con-boton"
          value={valor}
          onChange={(e) => onCambio(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? `err-${id}` : undefined}
        />
        <button type="button" className="toggle" onClick={() => setVer((v) => !v)} aria-pressed={ver}>
          {ver ? 'Ocultar' : 'Mostrar'}
        </button>
      </div>
    </Campo>
  );
}

/** Verdadero si una petición lleva más de 4 s: el servidor gratuito puede estar despertando. */
export function useLento(activo: boolean) {
  const [lento, setLento] = useState(false);
  useEffect(() => {
    if (!activo) return setLento(false);
    const t = setTimeout(() => setLento(true), 4000);
    return () => clearTimeout(t);
  }, [activo]);
  return lento;
}

export const AvisoLento = () => (
  <div className="notice" role="status">
    El servidor está despertando. La primera vez puede tardar hasta un minuto.
  </div>
);

/** Mensajes por campo que devuelve la API en un 422: { detalles: { campo: [mensajes] } }. */
export function detallesDe(err: unknown): Record<string, string[] | undefined> {
  return err instanceof ErrorApi && err.detalles && typeof err.detalles === 'object'
    ? (err.detalles as Record<string, string[]>)
    : {};
}
