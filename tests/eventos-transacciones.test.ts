import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.CANJES_DATABASE_URL_TEST;
const sqlOficial = process.env.F309_SQL_OFICIAL;
const esquema = `eventos_${randomUUID().replaceAll('-', '')}`;
let admin: pg.Pool;
let pool: pg.Pool;
let servicio: typeof import('../src/services/eventos-admin.service.js');
const datos = {
  entidad_administradora_id: 1, punto_reciclaje_id: 1, nombre_evento: 'Jornada verde',
  descripcion: 'Reciclaje de barrio', lugar: 'Plaza central', cupos: 2,
  fecha_inicio: '2027-02-01T12:00:00.000Z', fecha_fin: '2027-02-01T15:00:00.000Z',
  puntos_bonificacion: 10,
};

describe.skipIf(!url)('F3-16: eventos en PostgreSQL temporal', () => {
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
    process.env.DATABASE_URL = prueba.toString();
    process.env.DB_SSL = 'false';
    ({ pool } = await import('../src/db.js'));
    servicio = await import('../src/services/eventos-admin.service.js');
    await pool.query(`CREATE TABLE usuario (usuario_id integer PRIMARY KEY);
      CREATE TABLE entidad_administradora (entidad_administradora_id integer PRIMARY KEY, activo boolean NOT NULL);
      CREATE TABLE punto_reciclaje (punto_reciclaje_id integer PRIMARY KEY,
        entidad_administradora_id integer REFERENCES entidad_administradora);
      CREATE TABLE auditoria (auditoria_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id integer, accion text, tabla text, registro_id text, antes jsonb, despues jsonb);
      CREATE FUNCTION app_usuario_id() RETURNS integer LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('app.test_usuario', true), '')::integer $$;`);
    await admin.query(`GRANT USAGE ON SCHEMA ${esquema} TO authenticated`);
    const sql = await readFile(new URL('../db/migrations/0013_eventos.sql', import.meta.url), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    const aforo = await readFile(new URL('../db/migrations/0016_eventos_aforo.sql', import.meta.url), 'utf8');
    await pool.query(aforo);
    await pool.query(aforo);
    if (sqlOficial) {
      for (const archivo of ['21_eventos_cupos.sql', '25_eventos_aforo.sql',
        '27_eventos_app.sql']) {
        const oficial = (await readFile(path.join(sqlOficial, archivo), 'utf8'))
          .replaceAll('public.', `${esquema}.`);
        await pool.query(oficial);
        await pool.query(oficial);
      }
    }
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA ${esquema} CASCADE`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    await pool.query(`TRUNCATE evento_usuario, evento_reciclaje, auditoria, punto_reciclaje,
      entidad_administradora, usuario RESTART IDENTITY CASCADE;
      INSERT INTO usuario VALUES (1), (2);
      INSERT INTO entidad_administradora VALUES (1, true), (2, false);
      INSERT INTO punto_reciclaje VALUES (1, 1);`);
  });

  it('crea, lista y detalla con inscritos y cupos disponibles', async () => {
    const creado = await servicio.crearEvento(datos, 1);
    await pool.query('INSERT INTO evento_usuario(evento_reciclaje_id, usuario_id) VALUES ($1, 2)',
      [creado.evento_reciclaje_id]);
    expect((await servicio.listarEventos({ pagina: 1, por_pagina: 10 })).datos[0])
      .toMatchObject({ inscritos: 1, cupos: 2 });
    expect(await servicio.detalleEvento(creado.evento_reciclaje_id)).toMatchObject({
      inscritos: 1, usuarios_inscritos: [{ usuario_id: 2, fecha_inscripcion: expect.any(Date) }],
    });
  });
  it('no permite entidad inactiva ni punto ajeno; preserva fechas válidas', async () => {
    await expect(servicio.crearEvento({ ...datos, entidad_administradora_id: 2 }, 1))
      .rejects.toMatchObject({ status: 422 });
    await expect(servicio.crearEvento({ ...datos, fecha_fin: '2027-01-01T00:00:00.000Z' }, 1))
      .rejects.toMatchObject({ status: 422 });
    const creado = await servicio.crearEvento(datos, 1);
    await expect(servicio.editarEvento(creado.evento_reciclaje_id,
      { fecha_inicio: '2027-03-01T12:00:00.000Z' }, 1)).rejects.toMatchObject({ status: 422 });
  });
  it('no reduce aforo debajo de inscritos ni elimina un evento inscrito', async () => {
    const creado = await servicio.crearEvento(datos, 1);
    await pool.query('INSERT INTO evento_usuario VALUES ($1,1,now()), ($1,2,now())',
      [creado.evento_reciclaje_id]);
    await expect(servicio.editarEvento(creado.evento_reciclaje_id, { cupos: 1 }, 1))
      .rejects.toMatchObject({ status: 409 });
    await expect(servicio.eliminarEvento(creado.evento_reciclaje_id, 1))
      .rejects.toMatchObject({ status: 409 });
    expect(await servicio.editarEvento(creado.evento_reciclaje_id, { cupos: 3 }, 1))
      .toMatchObject({ cupos: 3 });
    await pool.query('DELETE FROM evento_usuario');
    expect(await servicio.eliminarEvento(creado.evento_reciclaje_id, 1))
      .toMatchObject({ evento_reciclaje_id: creado.evento_reciclaje_id });
  });
  it('dos inscripciones simultáneas para el último cupo nunca sobrepasan el límite', async () => {
    const e = await servicio.crearEvento({ ...datos, cupos: 1 }, 1);
    const resultados = await Promise.allSettled([1, 2].map((usuario) => pool.query(
      `INSERT INTO evento_usuario(evento_reciclaje_id,usuario_id) VALUES ($1,$2)`,
      [e.evento_reciclaje_id, usuario],
    )));
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int AS total FROM evento_usuario')).rows[0].total).toBe(1);
  });
  it('la base prohíbe reducir cupos bajo inscritos aun sin pasar por la API', async () => {
    const e = await servicio.crearEvento({ ...datos, cupos: 3 }, 1);
    await pool.query('INSERT INTO evento_usuario VALUES ($1,1,now()), ($1,2,now())',
      [e.evento_reciclaje_id]);
    await expect(pool.query('UPDATE evento_reciclaje SET cupos = 1 WHERE evento_reciclaje_id = $1',
      [e.evento_reciclaje_id])).rejects.toMatchObject({ message: 'cupos_menores_a_inscritos' });
    expect((await pool.query('SELECT cupos FROM evento_reciclaje')).rows[0].cupos).toBe(3);
  });
  it('no permite mover una inscripción a otro evento ya lleno', async () => {
    const lleno = await servicio.crearEvento({ ...datos, cupos: 1 }, 1);
    const origen = await servicio.crearEvento({ ...datos, nombre_evento: 'Otro', cupos: 2 }, 1);
    await pool.query(`INSERT INTO evento_usuario(evento_reciclaje_id, usuario_id)
      VALUES ($1,1), ($2,2)`, [lleno.evento_reciclaje_id, origen.evento_reciclaje_id]);
    await expect(pool.query(`UPDATE evento_usuario SET evento_reciclaje_id = $1
      WHERE evento_reciclaje_id = $2 AND usuario_id = 2`,
    [lleno.evento_reciclaje_id, origen.evento_reciclaje_id]))
      .rejects.toMatchObject({ message: 'evento_sin_cupos' });
  });
  it.skipIf(!sqlOficial)('la app lista cupos e inscribe solo a su usuario, sin acceso directo', async () => {
    const futuro = new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString();
    const fin = new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString();
    const e = await servicio.crearEvento({ ...datos, cupos: 1,
      fecha_inicio: futuro, fecha_fin: fin }, 1);
    await servicio.crearEvento({ ...datos, nombre_evento: 'Pasado',
      fecha_inicio: '2020-01-01T12:00:00Z', fecha_fin: '2020-01-01T15:00:00Z' }, 1);
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '1'`);
      await c.query('SET ROLE authenticated');
      const lista = (await c.query(`SELECT ${esquema}.app_eventos_proximos() AS datos`)).rows[0].datos;
      expect(lista).toMatchObject([{
        id_evento: e.evento_reciclaje_id, cupos: 1, inscritos: 0,
        cupos_disponibles: 1, inscrito: false,
      }]);
      await expect(c.query(`INSERT INTO ${esquema}.evento_usuario(evento_reciclaje_id, usuario_id)
        VALUES ($1, 2)`, [e.evento_reciclaje_id])).rejects.toMatchObject({ code: '42501' });
      expect((await c.query(`SELECT ${esquema}.app_inscribirse_evento($1) AS datos`,
        [e.evento_reciclaje_id])).rows[0].datos).toEqual({
        id_evento: e.evento_reciclaje_id, inscrito: true,
      });
      const despues = (await c.query(`SELECT ${esquema}.app_eventos_proximos() AS datos`)).rows[0].datos;
      expect(despues).toMatchObject([{ inscritos: 1, cupos_disponibles: 0, inscrito: true }]);
      await expect(c.query(`SELECT ${esquema}.app_inscribirse_evento($1)`,
        [e.evento_reciclaje_id])).rejects.toMatchObject({ message: 'evento_ya_inscrito' });
    } finally {
      await c.query('RESET ROLE');
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
  it.skipIf(!sqlOficial)('dos inscripciones RPC simultáneas compiten por un solo cupo', async () => {
    const e = await servicio.crearEvento({ ...datos, cupos: 1,
      fecha_inicio: new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString(),
      fecha_fin: new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString() }, 1);
    const clientes = await Promise.all([pool.connect(), pool.connect()]);
    try {
      await Promise.all(clientes.map(async (c, i) => {
        await c.query(`SET app.test_usuario = '${i + 1}'`);
        await c.query('SET ROLE authenticated');
      }));
      const resultados = await Promise.allSettled(clientes.map((c) =>
        c.query(`SELECT ${esquema}.app_inscribirse_evento($1)`, [e.evento_reciclaje_id])));
      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((await pool.query('SELECT count(*)::int AS total FROM evento_usuario')).rows[0].total).toBe(1);
    } finally {
      await Promise.all(clientes.map(async (c) => {
        await c.query('RESET ROLE');
        await c.query('RESET app.test_usuario');
        c.release();
      }));
    }
  });
  it.skipIf(!sqlOficial)('la RPC rechaza sesión ausente, paginación inválida y evento iniciado', async () => {
    await expect(pool.query(`SELECT ${esquema}.app_eventos_proximos()`))
      .rejects.toMatchObject({ message: 'sesion_requerida' });
    const e = await servicio.crearEvento({ ...datos,
      fecha_inicio: '2020-01-01T12:00:00Z', fecha_fin: '2020-01-01T15:00:00Z' }, 1);
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '1'`);
      await c.query('SET ROLE authenticated');
      await expect(c.query(`SELECT ${esquema}.app_eventos_proximos(1,101)`))
        .rejects.toMatchObject({ message: 'paginacion_invalida' });
      await expect(c.query(`SELECT ${esquema}.app_inscribirse_evento($1)`,
        [e.evento_reciclaje_id])).rejects.toMatchObject({ message: 'evento_ya_iniciado' });
    } finally {
      await c.query('RESET ROLE');
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
  it.skipIf(!sqlOficial)('valida SQL oficial en esquema aislado', async () => {
    const c = await pool.connect();
    try {
      for (const archivo of ['prueba_eventos_cupos.sql', 'prueba_eventos_aforo.sql',
        'prueba_eventos_app.sql']) {
        const sql = (await readFile(path.join(sqlOficial!, 'pruebas', archivo), 'utf8'))
          .replaceAll('public.', `${esquema}.`);
        await c.query(sql);
      }
    }
    finally { await c.query('ROLLBACK'); c.release(); }
  });
});
