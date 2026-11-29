-- Esquema base de Rebin, SOLO para una base NUEVA (desarrollo o pruebas).
-- scripts/migrar.ts salta este archivo si la tabla "usuario" ya existe (por ejemplo, el Supabase del equipo).

CREATE TABLE IF NOT EXISTS rol (
  rol_id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre      text NOT NULL UNIQUE,
  descripcion text
);

CREATE TABLE IF NOT EXISTS usuario (
  usuario_id     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  auth_id        uuid UNIQUE,            -- cuentas antiguas de Supabase Auth; las nuevas no lo usan
  nombre_usuario text NOT NULL,
  activo         boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS usuario_rol (
  usuario_id integer NOT NULL REFERENCES usuario (usuario_id) ON DELETE CASCADE,
  rol_id     integer NOT NULL REFERENCES rol (rol_id),
  PRIMARY KEY (usuario_id, rol_id)
);

CREATE TABLE IF NOT EXISTS entidad_administradora (
  entidad_administradora_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre_entidad            text NOT NULL,
  tipo_entidad              text NOT NULL DEFAULT 'otra'
    CHECK (tipo_entidad IN ('municipalidad', 'empresa', 'organizacion', 'centro_reciclaje', 'otra'))
);

CREATE TABLE IF NOT EXISTS categoria_residuo (
  categoria_residuo_id  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo                text UNIQUE,
  nombre_categoria      text NOT NULL,
  codigo_color          text,
  descripcion_categoria text,
  destino_reciclaje     text
);

CREATE TABLE IF NOT EXISTS punto_reciclaje (
  punto_reciclaje_id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre_punto              text NOT NULL,
  direccion_completa        text,
  comuna                    text,
  coordenada_latitud        numeric(9, 6) NOT NULL,
  coordenada_longitud       numeric(9, 6) NOT NULL,
  estado_operativo          text NOT NULL DEFAULT 'operativo'
    CHECK (estado_operativo IN ('operativo', 'lleno', 'mantenimiento', 'fuera_servicio')),
  entidad_administradora_id integer NOT NULL REFERENCES entidad_administradora (entidad_administradora_id)
);

CREATE TABLE IF NOT EXISTS punto_categoria (
  punto_reciclaje_id   integer NOT NULL REFERENCES punto_reciclaje (punto_reciclaje_id) ON DELETE CASCADE,
  categoria_residuo_id integer NOT NULL REFERENCES categoria_residuo (categoria_residuo_id),
  PRIMARY KEY (punto_reciclaje_id, categoria_residuo_id)
);
