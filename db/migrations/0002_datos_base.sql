-- Datos iniciales, SOLO para una base NUEVA (se salta si la tabla "usuario" ya existe).
-- Los puntos y la entidad son de ejemplo, para que el panel muestre algo en desarrollo.

INSERT INTO rol (nombre, descripcion) VALUES
  ('ciudadano', 'Usuario de la aplicación'),
  ('administrador', 'Personal con acceso al panel')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO categoria_residuo (codigo, nombre_categoria, codigo_color, descripcion_categoria, destino_reciclaje) VALUES
  ('vidrio',   'Vidrio',           '#2E9E5B', 'Botellas y frascos',       'Reciclaje'),
  ('plastico', 'Plástico',         '#F2B705', 'Envases plásticos',        'Reciclaje'),
  ('papel',    'Papel y cartón',   '#2F6FDE', 'Diarios, cajas y revistas', 'Reciclaje'),
  ('latas',    'Latas',            '#9AA0A6', 'Latas de aluminio',        'Reciclaje')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO entidad_administradora (nombre_entidad, tipo_entidad)
SELECT 'Entidad de ejemplo', 'organizacion'
WHERE NOT EXISTS (SELECT 1 FROM entidad_administradora);

INSERT INTO punto_reciclaje (nombre_punto, direccion_completa, comuna, coordenada_latitud, coordenada_longitud, estado_operativo, entidad_administradora_id)
SELECT v.*, (SELECT min(entidad_administradora_id) FROM entidad_administradora)
FROM (VALUES
  ('Punto de ejemplo Norte', 'Dirección de ejemplo 100', 'Santiago', -33.437800, -70.650500, 'operativo'),
  ('Punto de ejemplo Sur',   'Dirección de ejemplo 200', 'Santiago', -33.450000, -70.660000, 'fuera_servicio')
) AS v
WHERE NOT EXISTS (SELECT 1 FROM punto_reciclaje);

INSERT INTO punto_categoria (punto_reciclaje_id, categoria_residuo_id)
SELECT p.punto_reciclaje_id, c.categoria_residuo_id
FROM punto_reciclaje p JOIN categoria_residuo c ON c.codigo IN ('vidrio', 'plastico')
WHERE p.nombre_punto LIKE 'Punto de ejemplo%'
ON CONFLICT DO NOTHING;
