-- F3-16: equivalente en desarrollo a 25_eventos_aforo.sql (base oficial).
-- Requiere 0013_eventos.sql. El bloqueo en la fila del evento serializa
-- las inscripciones concurrentes sin bloquear otros eventos.
CREATE OR REPLACE FUNCTION verificar_cupo_evento()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_cupos integer;
  v_inscritos integer;
BEGIN
  IF tg_op = 'UPDATE'
    AND new.evento_reciclaje_id = old.evento_reciclaje_id THEN
    RETURN new;
  END IF;
  SELECT cupos INTO v_cupos FROM evento_reciclaje
    WHERE evento_reciclaje_id = new.evento_reciclaje_id FOR UPDATE;
  IF NOT FOUND THEN RETURN new; END IF;
  IF v_cupos IS NOT NULL THEN
    SELECT count(*)::integer INTO v_inscritos FROM evento_usuario
      WHERE evento_reciclaje_id = new.evento_reciclaje_id;
    IF v_inscritos >= v_cupos THEN RAISE EXCEPTION 'evento_sin_cupos'; END IF;
  END IF;
  RETURN new;
END
$$;
DROP TRIGGER IF EXISTS trg_verificar_cupo_evento ON evento_usuario;
CREATE TRIGGER trg_verificar_cupo_evento
  BEFORE INSERT OR UPDATE OF evento_reciclaje_id ON evento_usuario
  FOR EACH ROW EXECUTE FUNCTION verificar_cupo_evento();

CREATE OR REPLACE FUNCTION impedir_reducir_cupos_evento()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF new.cupos IS NOT NULL AND
    (old.cupos IS DISTINCT FROM new.cupos) AND
    new.cupos < (SELECT count(*) FROM evento_usuario
      WHERE evento_reciclaje_id = new.evento_reciclaje_id) THEN
    RAISE EXCEPTION 'cupos_menores_a_inscritos';
  END IF;
  RETURN new;
END
$$;
DROP TRIGGER IF EXISTS trg_impedir_reducir_cupos_evento ON evento_reciclaje;
CREATE TRIGGER trg_impedir_reducir_cupos_evento
  BEFORE UPDATE OF cupos ON evento_reciclaje
  FOR EACH ROW EXECUTE FUNCTION impedir_reducir_cupos_evento();
