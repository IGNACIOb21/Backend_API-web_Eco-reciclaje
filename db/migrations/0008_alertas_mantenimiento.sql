-- F3-10. En una base nueva mínima, reportes/tickets todavía no existen:
-- esperar al esquema oficial. Aplicar en la base del equipo solo tras revisión.
BEGIN;
DO $$
BEGIN
  IF to_regclass('ticket_mantenimiento') IS NOT NULL
     AND to_regclass('reporte_punto') IS NOT NULL THEN
    ALTER TABLE ticket_mantenimiento
      ADD COLUMN IF NOT EXISTS asignado_admin_id integer REFERENCES usuario(usuario_id),
      ADD COLUMN IF NOT EXISTS fecha_asignacion timestamptz,
      ADD COLUMN IF NOT EXISTS estado_previo_punto text;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ticket_reporte
      ON ticket_mantenimiento(reporte_punto_id) WHERE reporte_punto_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_ticket_admin_estado
      ON ticket_mantenimiento(asignado_admin_id, estado_ticket);
  END IF;
END
$$;
COMMIT;
