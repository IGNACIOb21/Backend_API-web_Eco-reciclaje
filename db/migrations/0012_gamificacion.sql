-- F3-13: compatibilidad de la base mínima de desarrollo.
-- Las tablas oficiales provienen de 12_tablas_panel.sql.
CREATE TABLE IF NOT EXISTS mision (
  mision_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo varchar(40) NOT NULL UNIQUE,
  titulo varchar(100) NOT NULL,
  detalle text,
  metrica varchar(30) NOT NULL CHECK (metrica IN
    ('materiales_distintos', 'escaneos', 'depositos', 'reportes', 'sugerencias', 'calificaciones')),
  meta integer NOT NULL CHECK (meta > 0),
  puntos integer NOT NULL CHECK (puntos >= 0),
  bonus integer NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  activa boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS meta_comuna (
  comuna varchar(60) NOT NULL,
  mes date NOT NULL CHECK (extract(day from mes) = 1),
  objetivo integer NOT NULL CHECK (objetivo > 0),
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comuna, mes)
);
-- En el esquema oficial `logro` y `logro_usuario` ya existen (06_logros.sql).
CREATE TABLE IF NOT EXISTS logro (
  logro_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre varchar(100) NOT NULL,
  descripcion text,
  umbral_logro integer NOT NULL CHECK (umbral_logro > 0),
  icono varchar(255),
  elemento_personalizado_id integer,
  codigo varchar(40),
  metrica varchar(30),
  puntos_recompensa integer NOT NULL DEFAULT 20 CHECK (puntos_recompensa >= 0)
);
