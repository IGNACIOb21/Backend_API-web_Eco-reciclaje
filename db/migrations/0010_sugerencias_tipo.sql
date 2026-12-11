-- Separada de 0011: PostgreSQL no permite usar un valor nuevo de enum
-- hasta que termine la transacción que lo crea.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_notificacion_enum'
    AND typnamespace = current_schema()::regnamespace) THEN
    CREATE TYPE tipo_notificacion_enum AS ENUM ('sugerencia_punto');
  ELSE
    ALTER TYPE tipo_notificacion_enum ADD VALUE IF NOT EXISTS 'sugerencia_punto';
  END IF;
END
$$;
