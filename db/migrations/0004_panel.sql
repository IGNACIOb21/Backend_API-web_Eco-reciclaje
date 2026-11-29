-- Lo que necesita el panel de administración. Se aplica siempre y se puede repetir.

-- Fecha de la última modificación de cada punto (columna "Actualizado" del panel).
ALTER TABLE punto_reciclaje ADD COLUMN IF NOT EXISTS actualizado_en timestamptz NOT NULL DEFAULT now();
