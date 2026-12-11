-- F3-16: esquema mínimo de desarrollo. En la base oficial aplicar
-- 21_eventos_cupos.sql para añadir lugar y cupos sin borrar inscripciones.
CREATE TABLE IF NOT EXISTS evento_reciclaje (
  evento_reciclaje_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entidad_administradora_id integer NOT NULL REFERENCES entidad_administradora(entidad_administradora_id),
  punto_reciclaje_id integer REFERENCES punto_reciclaje(punto_reciclaje_id),
  nombre_evento varchar(100) NOT NULL,
  descripcion text,
  fecha_inicio timestamptz NOT NULL,
  fecha_fin timestamptz NOT NULL CHECK (fecha_fin >= fecha_inicio),
  puntos_bonificacion integer DEFAULT 0 CHECK (puntos_bonificacion >= 0)
);
CREATE TABLE IF NOT EXISTS evento_usuario (
  evento_reciclaje_id integer NOT NULL REFERENCES evento_reciclaje(evento_reciclaje_id) ON DELETE CASCADE,
  usuario_id integer NOT NULL REFERENCES usuario(usuario_id) ON DELETE CASCADE,
  fecha_inscripcion timestamptz DEFAULT now(),
  PRIMARY KEY (evento_reciclaje_id, usuario_id)
);
ALTER TABLE evento_reciclaje ADD COLUMN IF NOT EXISTS lugar varchar(200);
ALTER TABLE evento_reciclaje ADD COLUMN IF NOT EXISTS cupos integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'evento_reciclaje'::regclass
    AND conname = 'chk_evento_cupos') THEN
    ALTER TABLE evento_reciclaje ADD CONSTRAINT chk_evento_cupos CHECK (cupos IS NULL OR cupos > 0);
  END IF;
END
$$;
