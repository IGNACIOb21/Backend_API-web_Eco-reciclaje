-- F3-09: compatibilidad de desarrollo y nuevos campos de beneficios.
-- En la base oficial, 17_beneficios_vigencia.sql agrega además las reglas de la app.
-- No modifica precios, stock ni canjes existentes.
BEGIN;

CREATE TABLE IF NOT EXISTS canjeo_beneficio (
  canjeo_beneficio_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre_beneficio varchar(100) NOT NULL,
  descripcion text,
  costo_puntos integer NOT NULL CHECK (costo_puntos > 0),
  cantidad_disponible integer CHECK (cantidad_disponible >= 0),
  entidad_administradora_id integer NOT NULL REFERENCES entidad_administradora (entidad_administradora_id),
  activo boolean DEFAULT true
);

ALTER TABLE canjeo_beneficio
  ADD COLUMN IF NOT EXISTS imagen_url text,
  ADD COLUMN IF NOT EXISTS vigencia_inicio timestamptz,
  ADD COLUMN IF NOT EXISTS vigencia_fin timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'canjeo_beneficio'::regclass AND conname = 'chk_beneficio_vigencia') THEN
    ALTER TABLE canjeo_beneficio ADD CONSTRAINT chk_beneficio_vigencia
      CHECK (vigencia_inicio IS NULL OR vigencia_fin IS NULL OR vigencia_fin >= vigencia_inicio);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'canjeo_beneficio'::regclass AND conname = 'chk_beneficio_imagen_url') THEN
    ALTER TABLE canjeo_beneficio ADD CONSTRAINT chk_beneficio_imagen_url
      CHECK (imagen_url IS NULL OR (length(imagen_url) <= 2048 AND imagen_url ~* '^https?://[^[:space:]]+$'));
  END IF;
END;
$$;

COMMIT;
