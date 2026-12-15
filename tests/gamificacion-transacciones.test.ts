import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.CANJES_DATABASE_URL_TEST;
const esquema = `gamificacion_${randomUUID().replaceAll('-', '')}`;
let admin: pg.Pool;
let pool: pg.Pool;
let servicio: typeof import('../src/services/gamificacion-admin.service.js');
const mision = {
  codigo: 'semana_verde', titulo: 'Semana verde', detalle: null,
  metrica: 'escaneos' as const, meta: 3, puntos: 15, bonus: 0, activa: true,
};

describe.skipIf(!url)('F3-13: misiones y metas aisladas', () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url!, ssl: false });
    await admin.query(`CREATE SCHEMA ${esquema}`);
    const prueba = new URL(url!);
    prueba.searchParams.set('options', `-c search_path=${esquema}`);
    process.env.DATABASE_URL = prueba.toString();
    process.env.DB_SSL = 'false';
    ({ pool } = await import('../src/db.js'));
    servicio = await import('../src/services/gamificacion-admin.service.js');
    await pool.query(`CREATE TABLE auditoria (
      auditoria_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      usuario_id integer, accion text, tabla text, registro_id text, antes jsonb, despues jsonb
    )`);
    const sql = await readFile(new URL('../db/migrations/0012_gamificacion.sql', import.meta.url), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    const ajustes = await readFile(new URL('../db/migrations/0015_config_gamificacion.sql', import.meta.url), 'utf8');
    await pool.query(ajustes);
    await pool.query(ajustes);
    await pool.query(`CREATE TABLE usuario (usuario_id integer PRIMARY KEY, comuna varchar(60));
      CREATE TABLE punto_reciclaje (punto_reciclaje_id integer PRIMARY KEY, comuna varchar(60));
      CREATE TABLE reciclaje (usuario_id integer, punto_reciclaje_id integer,
        cantidad_articulos integer, fecha_reciclaje timestamptz, estado_validacion varchar(12))`);
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA ${esquema} CASCADE`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE mision, meta_comuna, logro, auditoria, usuario, punto_reciclaje, reciclaje RESTART IDENTITY');
    await pool.query(`UPDATE config_gamificacion SET valor = CASE clave
      WHEN 'max_misiones_semana' THEN '10'::jsonb ELSE 'true'::jsonb END`);
  });

  it('crea, lista y edita una misión con auditoría', async () => {
    const creada = await servicio.crearMision(mision, 1);
    expect(creada).toMatchObject({ codigo: 'semana_verde', meta: 3 });
    expect(await servicio.listarMisiones()).toHaveLength(1);
    expect(await servicio.editarMision(creada.mision_id, { activa: false, meta: 5 }, 1))
      .toMatchObject({ activa: false, meta: 5 });
    expect((await pool.query('SELECT accion FROM auditoria ORDER BY auditoria_id'))
      .rows.map((r) => r.accion)).toEqual(['crear', 'editar']);
    expect(await servicio.editarMision(999, { meta: 4 }, 1)).toBeNull();
  });
  it('impide códigos duplicados y revierte si falla la auditoría', async () => {
    await servicio.crearMision(mision, 1);
    await expect(servicio.crearMision(mision, 1)).rejects.toMatchObject({ status: 409 });
    await pool.query(`CREATE FUNCTION fallar_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'auditoria imposible'; END $$;
      CREATE TRIGGER trg_fallar BEFORE INSERT ON auditoria
        FOR EACH ROW EXECUTE FUNCTION fallar_auditoria()`);
    await expect(servicio.editarMision(1, { meta: 8 }, 1)).rejects.toThrow('auditoria imposible');
    expect((await pool.query('SELECT meta FROM mision WHERE mision_id = 1')).rows[0].meta).toBe(3);
    await pool.query('DROP TRIGGER trg_fallar ON auditoria');
  });
  it('crea y actualiza una meta mensual sin duplicados', async () => {
    const datos = { comuna: 'Santiago', mes: '2027-01-01', objetivo: 100 };
    expect(await servicio.guardarMeta(datos, 1, true)).toBeNull();
    expect(await servicio.guardarMeta(datos, 1)).toMatchObject(datos);
    await expect(servicio.guardarMeta(datos, 1)).rejects.toMatchObject({ status: 409 });
    expect(await servicio.guardarMeta({ ...datos, objetivo: 120 }, 1, true))
      .toMatchObject({ objetivo: 120 });
    expect(await servicio.listarMetas('2027-01-01')).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int AS total FROM meta_comuna')).rows[0].total).toBe(1);
  });
  it('calcula artículos aprobados y vecinos en el mes de Chile sin duplicar usuario y punto', async () => {
    await servicio.guardarMeta({ comuna: 'Santiago', mes: '2027-01-01', objetivo: 20 }, 1);
    await servicio.guardarMeta({ comuna: 'Santiago', mes: '2027-02-01', objetivo: 30 }, 1);
    await servicio.guardarMeta({ comuna: 'Valparaíso', mes: '2027-01-01', objetivo: 10 }, 1);
    await pool.query(`INSERT INTO usuario VALUES (1, 'Santiago'), (2, 'Valparaíso');
      INSERT INTO punto_reciclaje VALUES (1, 'Santiago'), (2, 'Valparaíso');
      INSERT INTO reciclaje VALUES
        (1, 1, 2, '2027-01-01T03:00:00Z', 'aprobado'),
        (1, null, null, '2027-02-01T02:59:59Z', 'aprobado'),
        (2, 1, 3, '2027-01-15T15:00:00Z', 'aprobado'),
        (2, 2, 9, '2027-01-10T15:00:00Z', 'en_revision'),
        (1, 1, 8, '2027-01-01T02:59:59Z', 'aprobado'),
        (1, 1, 7, '2027-02-01T03:00:00Z', 'rechazado')`);
    expect(await servicio.listarMetas('2027-01-01')).toMatchObject([
      { comuna: 'Santiago', objetivo: 20, actual: 6, vecinos: 2 },
      { comuna: 'Valparaíso', objetivo: 10, actual: 3, vecinos: 1 },
    ]);
    expect(await servicio.listarMetas('2027-02-01')).toMatchObject([
      { comuna: 'Santiago', actual: 0, vecinos: 0 },
    ]);
  });
  it('crea una familia con niveles crecientes y edita todos los nombres', async () => {
    const datos = { codigo: 'explorador', nombre: 'Explorador', descripcion: 'Reciclar',
      metrica: 'reciclajes' as const,
      niveles: [{ umbral_logro: 1, puntos_recompensa: 10 },
        { umbral_logro: 5, puntos_recompensa: 20 }] };
    expect(await servicio.crearFamilia(datos, 1)).toHaveLength(2);
    await expect(servicio.crearFamilia(datos, 1)).rejects.toMatchObject({ status: 409 });
    const familias = await servicio.listarFamilias();
    expect(familias[0]).toMatchObject({ codigo: 'explorador', niveles: [
      { umbral_logro: 1 }, { umbral_logro: 5 },
    ] });
    expect(await servicio.editarFamilia('explorador', { nombre: 'Reciclador' }, 1))
      .toHaveLength(2);
    expect((await servicio.listarFamilias())[0]).toMatchObject({ nombre: 'Reciclador' });
  });
  it('limita a cinco niveles y mantiene el orden al editar', async () => {
    await servicio.crearFamilia({ codigo: 'racha', nombre: 'Constancia', descripcion: null,
      metrica: 'racha', niveles: [
        { umbral_logro: 1, puntos_recompensa: 5 },
        { umbral_logro: 3, puntos_recompensa: 10 },
      ] }, 1);
    const niveles = (await pool.query(`SELECT logro_id FROM logro ORDER BY umbral_logro`)).rows;
    await expect(servicio.editarNivel('racha', niveles[0].logro_id, { umbral_logro: 3 }, 1))
      .rejects.toMatchObject({ status: 409 });
    expect(await servicio.crearNivel('racha', { umbral_logro: 4, puntos_recompensa: 20 }, 1))
      .toMatchObject({ umbral_logro: 4 });
    await servicio.crearNivel('racha', { umbral_logro: 5, puntos_recompensa: 30 }, 1);
    await servicio.crearNivel('racha', { umbral_logro: 6, puntos_recompensa: 40 }, 1);
    await expect(servicio.crearNivel('racha', { umbral_logro: 7, puntos_recompensa: 50 }, 1))
      .rejects.toMatchObject({ status: 409 });
    expect(await servicio.editarNivel('racha', niveles[1].logro_id,
      { umbral_logro: 2, puntos_recompensa: 11 }, 1))
      .toMatchObject({ umbral_logro: 2, puntos_recompensa: 11 });
  });
  it('lee y modifica ajustes auditados sin afectar los otros valores', async () => {
    expect(await servicio.listarConfig()).toMatchObject([
      { clave: 'bonus_misiones_habilitado', valor: true },
      { clave: 'max_misiones_semana', valor: 10 },
    ]);
    expect(await servicio.cambiarConfig('max_misiones_semana', 5, 1))
      .toMatchObject({ clave: 'max_misiones_semana', valor: 5 });
    expect(await servicio.cambiarConfig('bonus_misiones_habilitado', false, 1))
      .toMatchObject({ valor: false });
    expect((await pool.query(`SELECT accion, tabla FROM auditoria WHERE tabla = 'config_gamificacion'`))
      .rows).toHaveLength(2);
    expect((await pool.query(`SELECT valor FROM config_gamificacion
      WHERE clave = 'max_misiones_semana'`)).rows[0].valor).toBe(5);
  });
});
