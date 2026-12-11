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
        usuario_id integer, accion text, tabla text, registro_id text, antes jsonb, despues jsonb);`);
    const sql = await readFile(new URL('../db/migrations/0013_eventos.sql', import.meta.url), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    if (sqlOficial) {
      const oficial = (await readFile(path.join(sqlOficial, '21_eventos_cupos.sql'), 'utf8'))
        .replaceAll('public.', `${esquema}.`);
      await pool.query(oficial);
      await pool.query(oficial);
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
  it.skipIf(!sqlOficial)('valida SQL oficial en esquema aislado', async () => {
    const sql = (await readFile(path.join(sqlOficial!, 'pruebas/prueba_eventos_cupos.sql'), 'utf8'))
      .replaceAll('public.', `${esquema}.`);
    const c = await pool.connect();
    try { await c.query(sql); }
    finally { await c.query('ROLLBACK'); c.release(); }
  });
});
