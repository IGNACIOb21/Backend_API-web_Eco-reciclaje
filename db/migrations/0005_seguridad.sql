-- F2-05, F2-03, F2-08, F3-12: auditoría, bloqueo por intentos y recuperación de contraseña.
-- Se aplica siempre y se puede repetir. Solo AGREGA lo que falta: no borra ni cambia datos existentes.
-- En la base de la nube (fase 1) usuario.intentos_fallidos, usuario.bloqueado_hasta y la tabla auditoria YA existen:
-- aquí solo se crean si faltan (base local nueva) y con la MISMA forma que tienen allá. Lo único nuevo es token_recuperacion.

-- Bloqueo por intentos fallidos de login.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS intentos_fallidos integer NOT NULL DEFAULT 0;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS bloqueado_hasta timestamptz;

-- Registro de acciones sensibles (quién, qué, sobre qué tabla y registro, antes/después, IP, fecha).
CREATE TABLE IF NOT EXISTS auditoria (
  auditoria_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id   integer REFERENCES usuario (usuario_id) ON DELETE SET NULL,
  accion       varchar NOT NULL,
  tabla        varchar NOT NULL,
  registro_id  text,
  antes        jsonb,
  despues      jsonb,
  ip           text,
  fecha        timestamptz NOT NULL DEFAULT now()
);
-- Bases locales creadas con una versión anterior de esta migración (columnas entidad/detalle): se completan.
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS tabla       varchar;
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS registro_id text;
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS antes       jsonb;
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS despues     jsonb;
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS ip          text;
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS fecha       timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS auditoria_usuario ON auditoria (usuario_id, fecha DESC);
CREATE INDEX IF NOT EXISTS auditoria_registro ON auditoria (tabla, registro_id, fecha DESC);

-- Tokens de recuperación de contraseña: de un solo uso. Solo se guarda el hash (SHA-256), nunca el token.
CREATE TABLE IF NOT EXISTS token_recuperacion (
  token_recuperacion_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id            integer NOT NULL REFERENCES usuario (usuario_id) ON DELETE CASCADE,
  token_hash            text NOT NULL UNIQUE,
  usado                 boolean NOT NULL DEFAULT false,
  expira_en             timestamptz NOT NULL,
  creado_en             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS token_recuperacion_usuario ON token_recuperacion (usuario_id, creado_en DESC);

-- Cerrada a la app pública, igual que refresh_token y codigo_verificacion: en Supabase las tablas nuevas quedan
-- expuestas a los roles anon y authenticated; aquí se les quita todo acceso. La API entra con un rol de servicio.
ALTER TABLE token_recuperacion ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE token_recuperacion FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE token_recuperacion FROM authenticated;
  END IF;
END $$;
