-- F3-19: tabla de desarrollo. La base oficial ya la tiene en esquema_base.sql.
CREATE TABLE IF NOT EXISTS servicio_tercero (
  servicio_tercero_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id integer REFERENCES usuario(usuario_id) ON DELETE SET NULL,
  nombre varchar(100) NOT NULL,
  contacto varchar(150) NOT NULL,
  descripcion text,
  comunas text[] NOT NULL,
  materiales text[] NOT NULL,
  retira_a_domicilio boolean NOT NULL DEFAULT false,
  horario jsonb,
  estado varchar(20) NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'activo', 'rechazado', 'inactivo')),
  motivo_rechazo text,
  fecha_registro timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_servicio_estado ON servicio_tercero(estado, fecha_registro DESC);
