import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.CANJES_DATABASE_URL_TEST;
const oficial = process.env.F309_SQL_OFICIAL;
const esquema = `misiones_app_${randomUUID().replaceAll('-', '')}`;
let admin: pg.Pool;
let pool: pg.Pool;

describe.skipIf(!url || !oficial)('F3-13: SQL de misiones de la app en base aislada', () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url!, ssl: false });
    await admin.query(`CREATE SCHEMA ${esquema}`);
    for (const rol of ['anon', 'authenticated']) {
      try { await admin.query(`CREATE ROLE ${rol}`); }
      catch (error) {
        if ((error as { code?: string }).code !== '42710') throw error;
      }
    }
    const prueba = new URL(url!);
    prueba.searchParams.set('options', `-c search_path=${esquema}`);
    pool = new pg.Pool({ connectionString: prueba.toString(), ssl: false });
    await pool.query(`CREATE TABLE usuario (usuario_id integer PRIMARY KEY, comuna varchar(60));
      CREATE TABLE mision (
        mision_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        codigo text NOT NULL, titulo text NOT NULL, detalle text,
        metrica text NOT NULL, meta integer NOT NULL, puntos integer NOT NULL,
        bonus integer NOT NULL, activa boolean NOT NULL);
      CREATE TABLE reciclaje (
        usuario_id integer, categoria_residuo_id integer,
        punto_reciclaje_id integer, estado_validacion text, fecha_reciclaje timestamptz,
        cantidad_articulos integer);
      CREATE TABLE punto_reciclaje (punto_reciclaje_id integer PRIMARY KEY, comuna varchar(60));
      CREATE TABLE meta_comuna (comuna varchar(60), mes date, objetivo integer,
        PRIMARY KEY (comuna, mes));
      CREATE TABLE reporte_punto (usuario_id integer, fecha_reporte timestamptz);
      CREATE TABLE sugerencia_punto (usuario_id integer, fecha_sugerencia timestamptz);
      CREATE TABLE calificacion_punto (usuario_id integer, fecha_calificacion timestamptz);
      CREATE TYPE tipo_movimiento_enum AS ENUM ('reciclaje_personal');
      CREATE TABLE movimiento_punto (
        usuario_id integer, tipo_movimiento tipo_movimiento_enum,
        cantidad_puntos integer NOT NULL CHECK (cantidad_puntos <> 0),
        id_referencia integer);
      CREATE FUNCTION app_usuario_id() RETURNS integer LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('app.test_usuario', true), '')::integer $$;
      INSERT INTO usuario VALUES (1), (2);`);
    for (const archivo of ['22_tipo_recompensa_mision.sql', '23_misiones_app.sql',
      '24_config_gamificacion.sql', '26_meta_comuna_app.sql']) {
      const sql = (await readFile(path.join(oficial!, archivo), 'utf8'))
        .replaceAll('public.', `${esquema}.`);
      await pool.query(sql);
    }
    await admin.query(`GRANT USAGE ON SCHEMA ${esquema} TO authenticated`);
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA ${esquema} CASCADE`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    await pool.query(`TRUNCATE movimiento_punto, mision_reclamo, mision, reciclaje,
      reporte_punto, sugerencia_punto, calificacion_punto, punto_reciclaje, meta_comuna
      RESTART IDENTITY CASCADE;
      UPDATE usuario SET comuna = null;
      UPDATE config_gamificacion SET valor = CASE clave
        WHEN 'max_misiones_semana' THEN '10'::jsonb ELSE 'true'::jsonb END`);
  });

  it('misión nueva del panel aparece en la app y el progreso cuenta solo aprobados de la semana', async () => {
    await pool.query(`INSERT INTO mision(codigo,titulo,detalle,metrica,meta,puntos,bonus,activa)
      VALUES ('depositar_2','Deposita dos veces','Dos depósitos','depositos',2,20,5,true),
      ('oculta','No ver',null,'depositos',1,5,0,false)`);
    await pool.query(`INSERT INTO reciclaje
      (usuario_id,categoria_residuo_id,punto_reciclaje_id,estado_validacion,fecha_reciclaje)
      VALUES (1,1,3,'aprobado',now()), (1,1,3,'en_revision',now()),
        (2,1,3,'aprobado',now()), (1,1,3,'aprobado',now()-interval '9 days')`);
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '1'`);
      const inicial = (await c.query(`SELECT ${esquema}.app_misiones_semana() AS datos`)).rows[0].datos;
      expect(inicial).toMatchObject([{
        codigo: 'depositar_2', progreso: 1, meta: 2, puntos: 25,
        bonus: true, reclamada: false,
      }]);
      await expect(c.query(`SELECT ${esquema}.app_reclamar_mision(1)`))
        .rejects.toMatchObject({ message: 'mision_no_alcanzada' });
      await c.query(`INSERT INTO reciclaje
        (usuario_id,categoria_residuo_id,punto_reciclaje_id,estado_validacion,fecha_reciclaje)
        VALUES (1,2,3,'aprobado',now())`);
      expect((await c.query(`SELECT ${esquema}.app_reclamar_mision(1) AS datos`)).rows[0].datos)
        .toEqual({ puntos: 25 });
      await expect(c.query(`SELECT ${esquema}.app_reclamar_mision(1)`))
        .rejects.toMatchObject({ message: 'mision_ya_reclamada' });
      expect((await c.query(`SELECT ${esquema}.app_misiones_semana() AS datos`)).rows[0]
        .datos[0].reclamada).toBe(true);
      expect((await c.query('SELECT * FROM movimiento_punto')).rows)
        .toMatchObject([{ usuario_id: 1, cantidad_puntos: 25, id_referencia: 1 }]);
    } finally {
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
  it('dos reclamaciones concurrentes pagan una sola vez', async () => {
    await pool.query(`INSERT INTO mision(codigo,titulo,metrica,meta,puntos,bonus,activa)
      VALUES ('reportar_1','Reporta','reportes',1,10,0,true);
      INSERT INTO reporte_punto(usuario_id,fecha_reporte) VALUES (1,now())`);
    const clientes = await Promise.all([pool.connect(), pool.connect()]);
    try {
      await Promise.all(clientes.map((c) => c.query(`SET app.test_usuario = '1'`)));
      const resultados = await Promise.allSettled(
        clientes.map((c) => c.query(`SELECT ${esquema}.app_reclamar_mision(1)`)));
      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((await pool.query('SELECT * FROM movimiento_punto')).rows).toHaveLength(1);
      expect((await pool.query('SELECT * FROM mision_reclamo')).rows).toHaveLength(1);
    } finally {
      await Promise.all(clientes.map((c) => c.query('RESET app.test_usuario')));
      clientes.forEach((c) => c.release());
    }
  });
  it('sin sesión no revela misiones ni permite reclamar', async () => {
    await expect(pool.query(`SELECT ${esquema}.app_misiones_semana()`))
      .rejects.toMatchObject({ message: 'sesion_requerida' });
  });
  it('rol authenticated usa las funciones sin acceso directo a reclamos ni progreso interno', async () => {
    await pool.query(`INSERT INTO mision(codigo,titulo,metrica,meta,puntos,bonus,activa)
      VALUES ('calificar_1','Califica','calificaciones',1,3,0,true);
      INSERT INTO calificacion_punto(usuario_id,fecha_calificacion) VALUES (1,now())`);
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '1'`);
      await c.query('SET ROLE authenticated');
      expect((await c.query(`SELECT ${esquema}.app_misiones_semana() AS datos`)).rows[0].datos)
        .toMatchObject([{ codigo: 'calificar_1', progreso: 1 }]);
      await expect(c.query(`SELECT * FROM ${esquema}.mision_reclamo`))
        .rejects.toMatchObject({ code: '42501' });
      await expect(c.query(`SELECT ${esquema}._progreso_mision_semana(1,'calificaciones',now(),now())`))
        .rejects.toMatchObject({ code: '42501' });
      expect((await c.query(`SELECT ${esquema}.app_reclamar_mision(1) AS datos`)).rows[0].datos)
        .toEqual({ puntos: 3 });
    } finally {
      await c.query('RESET ROLE');
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
  it('aplica el límite visible y desactiva bonus tanto en lista como en pago', async () => {
    await pool.query(`INSERT INTO mision(codigo,titulo,metrica,meta,puntos,bonus,activa)
      VALUES ('reportar_1','Reporta','reportes',1,10,5,true),
        ('reportar_2','Otro reporte','reportes',1,20,4,true);
      INSERT INTO reporte_punto(usuario_id,fecha_reporte) VALUES (1,now());
      UPDATE config_gamificacion SET valor = '1'::jsonb
        WHERE clave = 'max_misiones_semana';
      UPDATE config_gamificacion SET valor = 'false'::jsonb
        WHERE clave = 'bonus_misiones_habilitado'`);
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '1'`);
      expect((await c.query(`SELECT ${esquema}.app_misiones_semana() AS datos`)).rows[0].datos)
        .toMatchObject([{ codigo: 'reportar_1', puntos: 10, bonus: false }]);
      await expect(c.query(`SELECT ${esquema}.app_reclamar_mision(2)`))
        .rejects.toMatchObject({ message: 'mision_no_encontrada' });
      expect((await c.query(`SELECT ${esquema}.app_reclamar_mision(1) AS datos`)).rows[0].datos)
        .toEqual({ puntos: 10 });
      expect((await pool.query('SELECT cantidad_puntos FROM movimiento_punto')).rows[0])
        .toMatchObject({ cantidad_puntos: 10 });
    } finally {
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
  it('la app ve la meta del mes y solo artículos aprobados de la comuna', async () => {
    await pool.query(`INSERT INTO meta_comuna VALUES
      ('Santiago', (date_trunc('month', now() at time zone 'America/Santiago'))::date, 12);
      INSERT INTO punto_reciclaje VALUES (1, 'Santiago'), (2, 'Otra');
      UPDATE usuario SET comuna = 'Otra' WHERE usuario_id = 2;
      INSERT INTO reciclaje(usuario_id,punto_reciclaje_id,cantidad_articulos,
        estado_validacion,fecha_reciclaje) VALUES
        (1, 1, 2, 'aprobado', now()),
        (2, 1, 3, 'aprobado', now()),
        (1, 1, 9, 'en_revision', now()),
        (1, 1, 8, 'aprobado', now() - interval '40 days')`);
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '1'`);
      await c.query('SET ROLE authenticated');
      const hoy = (await c.query(`SELECT ${esquema}.app_comunidad_hoy('Santiago') AS datos`))
        .rows[0].datos;
      expect(hoy).toMatchObject({
        comuna: 'Santiago', objetivo: 12, actual: 5, vecinos: 2, tu_aporte: 2,
      });
      expect((await pool.query('SELECT comuna FROM usuario WHERE usuario_id = 1')).rows[0].comuna)
        .toBe('Santiago');
      const sinMeta = (await c.query(`SELECT ${esquema}.app_comunidad_hoy('Otra') AS datos`))
        .rows[0].datos;
      expect(sinMeta.objetivo).toBeNull();
    } finally {
      await c.query('RESET ROLE');
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
  it('prueba estructural oficial con rollback', async () => {
    const c = await pool.connect();
    try {
      for (const archivo of ['prueba_misiones_app.sql', 'prueba_config_gamificacion.sql',
        'prueba_meta_comuna_app.sql']) {
        const sql = (await readFile(path.join(oficial!, 'pruebas', archivo), 'utf8'))
          .replaceAll('public.', `${esquema}.`);
        await c.query(sql);
      }
    } finally { await c.query('ROLLBACK'); c.release(); }
  });
});
