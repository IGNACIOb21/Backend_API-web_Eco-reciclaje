-- Compatibilidad de la base de desarrollo con los campos de fase 1.
ALTER TABLE categoria_residuo ADD COLUMN IF NOT EXISTS icono varchar(40);
ALTER TABLE entidad_administradora ADD COLUMN IF NOT EXISTS correo_contacto varchar(150);
-- Equivalente para la base de desarrollo; el esquema oficial se versiona en
-- Eco_Reciclaje/backend/eco_reciclaje/16_estado_catalogos.sql.
ALTER TABLE categoria_residuo ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
ALTER TABLE entidad_administradora ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
