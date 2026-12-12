import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.CANJES_DATABASE_URL_TEST;
const sqlOficial = process.env.F309_SQL_OFICIAL;
const esquema = `servicios_${randomUUID().replaceAll('-', '')}`;
let admin: pg.Pool;
let pool: pg.Pool;
let servicio: typeof import('../src/services/servicios-admin.service.js');
const datos = { nombre: 'Retiro verde', contacto: 'contacto@verde.cl',
  descripcion: 'Retiro de materiales', comunas: ['Santiago'], materiales: ['papel'],
  retira_a_domicilio: true, horario: null };

describe.skipIf(!url)('F3-19: servicios en PostgreSQL temporal', () => {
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
    servicio = await import('../src/services/servicios-admin.service.js');
    await pool.query(`CREATE TABLE usuario (usuario_id integer PRIMARY KEY);
      CREATE TABLE categoria_residuo (codigo text);
      CREATE TABLE auditoria (auditoria_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id integer, accion text, tabla text, registro_id text, antes jsonb, despues jsonb);
      CREATE FUNCTION app_usuario_id() RETURNS integer LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('app.test_usuario', true), '')::integer $$;
      INSERT INTO usuario VALUES (1), (2);
      INSERT INTO categoria_residuo VALUES ('papel');`);
    const sql = await readFile(new URL('../db/migrations/0014_servicios.sql', import.meta.url), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    if (sqlOficial) {
      const fuente = await readFile(path.join(sqlOficial, '02_funciones_app.sql'), 'utf8');
      for (const nombre of ['app_servicios', 'app_postular_servicio', 'app_mis_postulaciones']) {
        const inicio = fuente.indexOf(`create or replace function public.${nombre}(`);
        if (inicio < 0) throw new Error(`Falta ${nombre} en SQL oficial`);
        const fin = fuente.indexOf('$$;', inicio);
        const funcion = fuente.slice(inicio, fin + 3)
          .replaceAll('public.', `${esquema}.`)
          .replace('set search_path = public', `set search_path = ${esquema}`);
        await pool.query(funcion);
      }
      await admin.query(`GRANT USAGE ON SCHEMA ${esquema} TO anon, authenticated`);
      await pool.query(`REVOKE ALL ON FUNCTION app_servicios(text,text[]) FROM PUBLIC, anon;
        REVOKE ALL ON FUNCTION app_postular_servicio(text,text,text[],text[],text,boolean,jsonb)
          FROM PUBLIC, anon;
        REVOKE ALL ON FUNCTION app_mis_postulaciones() FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION app_servicios(text,text[]) TO anon, authenticated;
        GRANT EXECUTE ON FUNCTION app_postular_servicio(text,text,text[],text[],text,boolean,jsonb)
          TO authenticated;
        GRANT EXECUTE ON FUNCTION app_mis_postulaciones() TO authenticated`);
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
    await pool.query('TRUNCATE servicio_tercero, auditoria RESTART IDENTITY');
  });
  it('aprueba una propuesta, aparece como activa y se puede desactivar y reactivar', async () => {
    await pool.query(`INSERT INTO servicio_tercero(usuario_id,nombre,contacto,comunas,materiales)
      VALUES (2,'Propuesta','test@example.com',ARRAY['Santiago'],ARRAY['papel'])`);
    expect(await servicio.cambiarEstado(1, 'aprobar', 1)).toMatchObject({ estado: 'activo' });
    expect((await servicio.listarServicios({ estado: 'activo', pagina: 1, por_pagina: 10 }))
      .paginacion.total).toBe(1);
    expect(await servicio.cambiarEstado(1, 'desactivar', 1)).toMatchObject({ estado: 'inactivo' });
    expect(await servicio.cambiarEstado(1, 'reactivar', 1)).toMatchObject({ estado: 'activo' });
    await expect(servicio.cambiarEstado(1, 'aprobar', 1)).rejects.toMatchObject({ status: 409 });
    expect((await pool.query('SELECT accion FROM auditoria ORDER BY auditoria_id')).rows
      .map((r) => r.accion)).toEqual(['aprobar', 'desactivar', 'reactivar']);
  });
  it('rechaza con motivo sin publicar y bloquea decisiones repetidas', async () => {
    await pool.query(`INSERT INTO servicio_tercero(usuario_id,nombre,contacto,comunas,materiales)
      VALUES (2,'Propuesta','test@example.com',ARRAY['Santiago'],ARRAY['papel'])`);
    expect(await servicio.cambiarEstado(1, 'rechazar', 1, 'No verificable'))
      .toMatchObject({ estado: 'rechazado', motivo_rechazo: 'No verificable' });
    await expect(servicio.cambiarEstado(1, 'rechazar', 1, 'Otro'))
      .rejects.toMatchObject({ status: 409 });
    expect((await servicio.listarServicios({ estado: 'activo', pagina: 1, por_pagina: 10 }))
      .datos).toHaveLength(0);
  });
  it('crea uno activo, edita y deja auditoría atómica', async () => {
    const creado = await servicio.crearServicio(datos, 1);
    expect(creado).toMatchObject({ estado: 'activo', nombre: 'Retiro verde' });
    expect(await servicio.editarServicio(creado.servicio_tercero_id, { contacto: 'nuevo@verde.cl' }, 1))
      .toMatchObject({ contacto: 'nuevo@verde.cl' });
    expect(await servicio.detalleServicio(creado.servicio_tercero_id))
      .toMatchObject({ materiales: ['papel'] });
    expect((await pool.query('SELECT count(*)::int AS total FROM auditoria')).rows[0].total).toBe(2);
  });
  it.skipIf(!sqlOficial)('propuesta de la app aparece solo tras aprobación y desaparece al desactivar', async () => {
    const c = await pool.connect();
    try {
      await c.query(`SET app.test_usuario = '2'`);
      await c.query('SET ROLE authenticated');
      const postulacion = (await c.query(`SELECT ${esquema}.app_postular_servicio(
        'Retiro barrial', 'contacto@example.com', ARRAY['Santiago'],
        ARRAY['papel']) AS id`)).rows[0].id;
      expect((await c.query(`SELECT * FROM ${esquema}.app_mis_postulaciones()`)).rows)
        .toMatchObject([{ id: postulacion, estado: 'pendiente' }]);
      await c.query('RESET ROLE');
      await c.query('SET ROLE anon');
      expect((await c.query(`SELECT * FROM ${esquema}.app_servicios()`)).rows).toHaveLength(0);
      await expect(c.query(`SELECT ${esquema}.app_postular_servicio(
        'Otro', 'contacto@example.com', ARRAY['Santiago'], ARRAY['papel'])`))
        .rejects.toMatchObject({ code: '42501' });
      await c.query('RESET ROLE');
      expect(await servicio.cambiarEstado(Number(postulacion), 'aprobar', 1))
        .toMatchObject({ estado: 'activo' });
      await c.query('SET ROLE anon');
      expect((await c.query(`SELECT * FROM ${esquema}.app_servicios('Santiago', ARRAY['papel'])`))
        .rows).toMatchObject([{ id: postulacion, nombre: 'Retiro barrial' }]);
      expect((await c.query(`SELECT * FROM ${esquema}.app_servicios('Otra', ARRAY['papel'])`))
        .rows).toHaveLength(0);
      await c.query('RESET ROLE');
      await servicio.cambiarEstado(Number(postulacion), 'desactivar', 1);
      await c.query('SET ROLE anon');
      expect((await c.query(`SELECT * FROM ${esquema}.app_servicios()`)).rows).toHaveLength(0);
    } finally {
      await c.query('RESET ROLE');
      await c.query('RESET app.test_usuario');
      c.release();
    }
  });
});
