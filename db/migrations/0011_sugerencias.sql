-- Compatibilidad de la base mínima de desarrollo. En la oficial las tablas
-- de sugerencias y notificaciones ya existen desde fase 1.
BEGIN;
CREATE TABLE IF NOT EXISTS sugerencia_punto (
  sugerencia_punto_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id integer REFERENCES usuario(usuario_id) ON DELETE SET NULL,
  nombre_punto varchar(100) NOT NULL,
  direccion_completa text,
  comuna varchar(60),
  coordenada_latitud numeric NOT NULL CHECK (coordenada_latitud BETWEEN -90 AND 90),
  coordenada_longitud numeric NOT NULL CHECK (coordenada_longitud BETWEEN -180 AND 180),
  categorias integer[] NOT NULL DEFAULT '{}',
  ruta_foto text,
  comentario text,
  estado varchar(10) NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
  motivo_rechazo text,
  punto_reciclaje_id integer REFERENCES punto_reciclaje(punto_reciclaje_id) ON DELETE SET NULL,
  revisado_por integer REFERENCES usuario(usuario_id) ON DELETE SET NULL,
  revisado_en timestamptz,
  fecha_sugerencia timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notificacion (
  notificacion_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id integer NOT NULL REFERENCES usuario(usuario_id),
  tipo_notificacion tipo_notificacion_enum NOT NULL,
  mensaje text NOT NULL,
  fecha_envio timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sugerencia_estado
  ON sugerencia_punto(estado, fecha_sugerencia DESC);
COMMIT;
