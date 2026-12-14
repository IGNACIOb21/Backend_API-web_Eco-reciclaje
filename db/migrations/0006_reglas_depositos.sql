-- F3-07, F3-08, F3-18: reglas de puntuación, niveles, revisión de depósitos y datos para estadísticas.
-- Se aplica siempre y se puede repetir. Solo AGREGA lo que falta: no borra ni cambia datos existentes.
--
-- En la base de la nube (Supabase del equipo) estas tablas YA existen: aquí se crean solo si faltan (base local
-- nueva o de pruebas), con la misma forma que allá (revisado contra la nube el 2026-12-13):
--   - reciclaje.estado_validacion: 'aprobado' | 'en_revision' | 'rechazado' (CHECK chk_reciclaje_estado_validacion).
--   - movimiento_punto.tipo_movimiento es el enum tipo_movimiento_enum. Rechazar un depósito descuenta con un
--     movimiento 'reciclaje_personal' NEGATIVO con el mismo id_referencia (igual que api_revisar_reciclaje).
--   - nivel: Novato, Aprendiz, Pro, Experto, Maestro.
-- Sobre la nube solo agrega columnas e índices que faltan; no cambia tipos, restricciones ni datos.

-- ---------- Niveles (5 niveles por puntos acumulados) ----------
CREATE TABLE IF NOT EXISTS nivel (
  nivel_id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre         varchar NOT NULL UNIQUE,
  puntos_minimos integer NOT NULL UNIQUE CHECK (puntos_minimos >= 0)
);
-- En la nube no existe: la agrega (texto opcional que muestra el panel).
ALTER TABLE nivel ADD COLUMN IF NOT EXISTS descripcion text;

INSERT INTO nivel (nombre, puntos_minimos, descripcion)
SELECT v.nombre, v.puntos_minimos, v.descripcion
FROM (VALUES
  ('Novato',   0,    'Recién empieza a reciclar'),
  ('Aprendiz', 200,  'Recicla con frecuencia'),
  ('Pro',      600,  'Recicla de forma constante'),
  ('Experto',  1500, 'Referente de su comunidad'),
  ('Maestro',  3000, 'Máximo nivel')
) AS v (nombre, puntos_minimos, descripcion)
WHERE NOT EXISTS (SELECT 1 FROM nivel);

-- ---------- Reglas de puntuación (categoría + entidad, con vigencia) ----------
CREATE TABLE IF NOT EXISTS regla_puntuacion (
  regla_puntuacion_id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  categoria_residuo_id      integer NOT NULL REFERENCES categoria_residuo (categoria_residuo_id),
  entidad_administradora_id integer REFERENCES entidad_administradora (entidad_administradora_id), -- NULL = regla general
  puntos_unitarios          integer NOT NULL CHECK (puntos_unitarios >= 0),
  fecha_inicio_vigencia     date    NOT NULL DEFAULT CURRENT_DATE,
  fecha_fin_vigencia        date,
  CONSTRAINT regla_puntuacion_vigencia_check CHECK (fecha_fin_vigencia IS NULL OR fecha_fin_vigencia >= fecha_inicio_vigencia)
);
-- Desactivar / reactivar sin borrar (la regla queda en el historial).
ALTER TABLE regla_puntuacion ADD COLUMN IF NOT EXISTS activa      boolean     NOT NULL DEFAULT true;
ALTER TABLE regla_puntuacion ADD COLUMN IF NOT EXISTS creado_en   timestamptz NOT NULL DEFAULT now();
-- Si una regla reemplaza a otra (editar una regla ya usada crea una versión nueva), aquí queda cuál.
ALTER TABLE regla_puntuacion ADD COLUMN IF NOT EXISTS reemplaza_a integer REFERENCES regla_puntuacion (regla_puntuacion_id);
CREATE INDEX IF NOT EXISTS regla_puntuacion_busqueda ON regla_puntuacion (categoria_residuo_id, entidad_administradora_id) WHERE activa;

-- ---------- Depósitos (reciclajes) ----------
CREATE TABLE IF NOT EXISTS reciclaje (
  reciclaje_id         integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id           integer     NOT NULL REFERENCES usuario (usuario_id),
  punto_reciclaje_id   integer     REFERENCES punto_reciclaje (punto_reciclaje_id),
  categoria_residuo_id integer     NOT NULL REFERENCES categoria_residuo (categoria_residuo_id),
  cantidad_articulos   integer     CHECK (cantidad_articulos IS NULL OR cantidad_articulos >= 1),
  puntos_obtenidos     integer     NOT NULL DEFAULT 0,
  fecha_reciclaje      timestamptz NOT NULL DEFAULT now()
);
-- Revisión antifraude (fase 1): estado, motivo y quién revisó. Ya existen en la nube.
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS estado_validacion   varchar NOT NULL DEFAULT 'aprobado';
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS motivo_rechazo      text;
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS revisado_por        integer REFERENCES usuario (usuario_id);
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS revisado_en         timestamptz;
-- Señales: foto (ruta en Storage o URL), su hash (fotos repetidas) y dónde estaba el teléfono al depositar.
-- NO existen en la nube y la app (app_registrar_reciclaje) todavía no las llena: mientras tanto esas señales
-- quedan vacías y solo funcionan "frecuencia" y "cantidad atípica".
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS foto_url            text;
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS foto_hash           text;
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS latitud_captura     numeric(9, 6);
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS longitud_captura    numeric(9, 6);
-- Kilos (para las estadísticas) y la regla con la que se calcularon los puntos. Tampoco existen en la nube
-- ni los llena la app: hasta que lo haga, los kilos salen en 0.
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS peso_kg             numeric(10, 3);
ALTER TABLE reciclaje ADD COLUMN IF NOT EXISTS regla_puntuacion_id integer REFERENCES regla_puntuacion (regla_puntuacion_id);
DO $$
BEGIN
  -- Mismo nombre y valores que en la nube: allá ya existe y no se toca.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_reciclaje_estado_validacion') THEN
    ALTER TABLE reciclaje ADD CONSTRAINT chk_reciclaje_estado_validacion
      CHECK (estado_validacion IN ('aprobado', 'en_revision', 'rechazado'));
  END IF;
END $$;
-- Mismos nombres que en la nube, para no duplicar índices.
CREATE INDEX IF NOT EXISTS idx_reciclaje_en_revision   ON reciclaje (fecha_reciclaje) WHERE estado_validacion = 'en_revision';
CREATE INDEX IF NOT EXISTS idx_reciclaje_usuario_fecha ON reciclaje (usuario_id, fecha_reciclaje);
CREATE INDEX IF NOT EXISTS idx_reciclaje_fecha         ON reciclaje (fecha_reciclaje);
CREATE INDEX IF NOT EXISTS idx_reciclaje_foto          ON reciclaje (foto_hash) WHERE foto_hash IS NOT NULL;

-- ---------- Movimientos de puntos (el saldo de cada usuario es la suma) ----------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_movimiento_enum') THEN
    CREATE TYPE tipo_movimiento_enum AS ENUM ('reciclaje_personal', 'aporte_comunidad', 'canje_beneficio',
      'recompensa_logro', 'reporte_punto', 'calificacion_punto', 'devolucion_canje');
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS movimiento_punto (
  movimiento_punto_id bigint               GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id          integer              REFERENCES usuario (usuario_id),
  comunidad_id        integer,
  tipo_movimiento     tipo_movimiento_enum NOT NULL,
  cantidad_puntos     integer              NOT NULL CHECK (cantidad_puntos <> 0),
  id_referencia       integer,
  fecha_movimiento    timestamptz          DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_movimiento_un_dueno CHECK (num_nonnulls(usuario_id, comunidad_id) = 1)
);
-- Un depósito se acredita una sola vez (movimiento positivo) y se descuenta una sola vez (negativo).
-- En la nube no había duplicados al revisarlo (2026-12-13), así que se pueden crear.
CREATE UNIQUE INDEX IF NOT EXISTS movimiento_punto_reciclaje_credito
  ON movimiento_punto (id_referencia) WHERE tipo_movimiento = 'reciclaje_personal' AND cantidad_puntos > 0;
CREATE UNIQUE INDEX IF NOT EXISTS movimiento_punto_reciclaje_descuento
  ON movimiento_punto (id_referencia) WHERE tipo_movimiento = 'reciclaje_personal' AND cantidad_puntos < 0;
CREATE INDEX IF NOT EXISTS idx_movimiento_fecha   ON movimiento_punto (fecha_movimiento);
CREATE INDEX IF NOT EXISTS idx_movimiento_usuario ON movimiento_punto (usuario_id);

-- ---------- Tablas de Johan que leen las estadísticas (F3-09 canjes, F3-10 reportes) ----------
CREATE TABLE IF NOT EXISTS canjeo_beneficio (
  canjeo_beneficio_id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre_beneficio          text    NOT NULL,
  descripcion               text,
  costo_puntos              integer NOT NULL CHECK (costo_puntos > 0),
  cantidad_disponible       integer NOT NULL DEFAULT 0 CHECK (cantidad_disponible >= 0),
  entidad_administradora_id integer NOT NULL REFERENCES entidad_administradora (entidad_administradora_id),
  activo                    boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS canjeo (
  canjeo_id           integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id          integer     NOT NULL REFERENCES usuario (usuario_id),
  canjeo_beneficio_id integer     NOT NULL REFERENCES canjeo_beneficio (canjeo_beneficio_id),
  estado_canje        text        NOT NULL DEFAULT 'pendiente'
    CHECK (estado_canje IN ('pendiente', 'aprobado', 'entregado', 'cancelado', 'rechazado')),
  fecha               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reporte_punto (
  reporte_punto_id    integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  punto_reciclaje_id  integer     NOT NULL REFERENCES punto_reciclaje (punto_reciclaje_id),
  usuario_id          integer     REFERENCES usuario (usuario_id),
  tipo_reporte        text        NOT NULL,
  descripcion_reporte text,
  estado_reporte      text        NOT NULL DEFAULT 'pendiente',
  fecha_reporte       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ticket_mantenimiento (
  ticket_mantenimiento_id integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reporte_punto_id        integer     NOT NULL REFERENCES reporte_punto (reporte_punto_id),
  trabajador_id           integer     REFERENCES usuario (usuario_id),
  estado_ticket           text        NOT NULL DEFAULT 'pendiente'
    CHECK (estado_ticket IN ('pendiente', 'en_proceso', 'resuelto', 'cancelado')),
  fecha_creacion          timestamptz NOT NULL DEFAULT now(),
  fecha_resolucion        timestamptz,
  notas_mantenimiento     text
);
