-- F3-13: estructura mínima de desarrollo. En la base oficial, aplicar
-- 24_config_gamificacion.sql para sincronizar estos ajustes con la app.
CREATE TABLE IF NOT EXISTS config_gamificacion (
  clave text PRIMARY KEY CHECK (clave IN
    ('max_misiones_semana', 'bonus_misiones_habilitado')),
  valor jsonb NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_config_gamificacion_valor CHECK (
    (clave = 'max_misiones_semana' AND jsonb_typeof(valor) = 'number'
      AND valor::text ~ '^[0-9]+$'
      AND (valor::text)::integer BETWEEN 1 AND 50)
    OR (clave = 'bonus_misiones_habilitado'
      AND jsonb_typeof(valor) = 'boolean')
  )
);
INSERT INTO config_gamificacion(clave, valor)
VALUES ('max_misiones_semana', '10'::jsonb),
  ('bonus_misiones_habilitado', 'true'::jsonb)
ON CONFLICT (clave) DO NOTHING;
