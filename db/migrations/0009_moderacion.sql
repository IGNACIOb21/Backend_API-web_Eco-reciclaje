-- F3-11: alertas de comentarios. La base nueva mínima aún no tiene calificaciones.
BEGIN;
DO $$
BEGIN
  IF to_regclass('calificacion_punto') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS alerta_calificacion (
      alerta_calificacion_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      calificacion_punto_id integer NOT NULL REFERENCES calificacion_punto(calificacion_punto_id) ON DELETE CASCADE,
      usuario_id integer NOT NULL REFERENCES usuario(usuario_id),
      motivo varchar(500) NOT NULL CHECK (length(btrim(motivo)) > 0),
      fecha timestamptz NOT NULL DEFAULT now(),
      UNIQUE (calificacion_punto_id, usuario_id)
    );
    CREATE INDEX IF NOT EXISTS idx_alerta_calificacion
      ON alerta_calificacion(calificacion_punto_id);
  END IF;
END
$$;
COMMIT;
