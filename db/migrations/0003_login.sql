-- Tablas y columnas del inicio de sesión propio (registro, verificación por correo y refresh tokens).
-- Se aplica SIEMPRE, también sobre la base del equipo: solo agrega lo que falta y no borra datos.
-- Se puede ejecutar varias veces.

ALTER TABLE usuario ADD COLUMN IF NOT EXISTS correo_electronico text;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS contrasena_hash text;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS correo_verificado_en timestamptz;

-- Las cuentas nuevas ya no se crean en Supabase Auth: auth_id pasa a ser opcional.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'usuario' AND column_name = 'auth_id') THEN
    ALTER TABLE usuario ALTER COLUMN auth_id DROP NOT NULL;
  END IF;
END $$;

-- Cuentas antiguas de Supabase Auth: se copia su correo (y si estaba confirmado) desde auth.users,
-- para que puedan recibir contraseña nueva con "npm run db:seed-admin" o recuperar su cuenta.
-- La contraseña de Supabase NO se copia: cada cuenta antigua necesita una contraseña nueva.
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = current_schema() AND table_name = 'usuario' AND column_name = 'auth_id') THEN
    UPDATE usuario u
       SET correo_electronico   = lower(a.email),
           correo_verificado_en = coalesce(u.correo_verificado_en, (to_jsonb(a) ->> 'email_confirmed_at')::timestamptz)
      FROM auth.users a
     WHERE u.auth_id = a.id AND u.correo_electronico IS NULL AND a.email IS NOT NULL;
  END IF;
END $$;

-- Un correo = una cuenta (sin importar mayúsculas). Si falla, hay correos repetidos que revisar a mano.
CREATE UNIQUE INDEX IF NOT EXISTS usuario_correo_unico ON usuario (lower(correo_electronico));

CREATE TABLE IF NOT EXISTS codigo_verificacion (
  codigo_verificacion_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id             integer NOT NULL REFERENCES usuario (usuario_id) ON DELETE CASCADE,
  codigo_hash            text NOT NULL,          -- HMAC del código; el código nunca se guarda
  intentos               integer NOT NULL DEFAULT 0,
  usado                  boolean NOT NULL DEFAULT false,
  expira_en              timestamptz NOT NULL,
  creado_en              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codigo_verificacion_usuario ON codigo_verificacion (usuario_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS refresh_token (
  refresh_token_id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id                integer NOT NULL REFERENCES usuario (usuario_id) ON DELETE CASCADE,
  familia_id                uuid NOT NULL,       -- todas las rotaciones de una misma sesión
  token_hash                text NOT NULL UNIQUE, -- SHA-256 del token; el token nunca se guarda
  expira_en                 timestamptz NOT NULL,
  revocado                  boolean NOT NULL DEFAULT false,
  identificador_dispositivo text,
  creado_en                 timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_token_familia ON refresh_token (familia_id);
CREATE INDEX IF NOT EXISTS refresh_token_usuario ON refresh_token (usuario_id) WHERE NOT revocado;

-- Roles que usa la API: "ciudadano" (todo usuario nuevo) y "administrador" (panel y escrituras).
INSERT INTO rol (nombre) SELECT 'ciudadano' WHERE NOT EXISTS (SELECT 1 FROM rol WHERE nombre = 'ciudadano');
INSERT INTO rol (nombre) SELECT 'administrador' WHERE NOT EXISTS (SELECT 1 FROM rol WHERE nombre = 'administrador');
