-- F3-01: compatibilidad de una base nueva de desarrollo con fase 1.
-- En la base oficial estas estructuras ya existen (12_tablas_panel.sql y 11_auditoria_login.sql).
ALTER TABLE punto_reciclaje ADD COLUMN IF NOT EXISTS horario jsonb;
ALTER TABLE punto_reciclaje ADD COLUMN IF NOT EXISTS contacto varchar(150);

CREATE TABLE IF NOT EXISTS punto_qr (
  punto_reciclaje_id integer PRIMARY KEY REFERENCES punto_reciclaje(punto_reciclaje_id) ON DELETE CASCADE,
  codigo varchar(12) NOT NULL UNIQUE DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  secreto text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
INSERT INTO punto_qr(punto_reciclaje_id)
SELECT punto_reciclaje_id FROM punto_reciclaje
ON CONFLICT (punto_reciclaje_id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'punto_reciclaje'::regclass AND tgname = 'trg_crear_qr_punto') THEN
    EXECUTE $funcion$
      CREATE FUNCTION crear_qr_punto_desarrollo()
      RETURNS trigger LANGUAGE plpgsql AS $cuerpo$
      BEGIN
        INSERT INTO punto_qr(punto_reciclaje_id) VALUES (new.punto_reciclaje_id)
        ON CONFLICT (punto_reciclaje_id) DO NOTHING;
        RETURN new;
      END $cuerpo$
    $funcion$;
    CREATE TRIGGER trg_crear_qr_punto AFTER INSERT ON punto_reciclaje
    FOR EACH ROW EXECUTE FUNCTION crear_qr_punto_desarrollo();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS auditoria (
  auditoria_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id integer REFERENCES usuario(usuario_id) ON DELETE SET NULL,
  accion varchar(40) NOT NULL,
  tabla varchar(60) NOT NULL,
  registro_id text,
  antes jsonb,
  despues jsonb,
  ip text,
  fecha timestamptz NOT NULL DEFAULT now()
);
