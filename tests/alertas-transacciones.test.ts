// Usa la instancia temporal del script; crea y elimina exclusivamente su esquema.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.CANJES_DATABASE_URL_TEST;
const esquema = `alertas_test_${randomUUID().replaceAll('-', '')}`;
let admin: pg.Pool;
let pool: pg.Pool;
let servicio: typeof import('../src/services/alertas-admin.service.js');

describe.skipIf(!url)('F3-10: alertas en PostgreSQL aislado', () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url!, ssl: false });
    await admin.query(`CREATE SCHEMA ${esquema}`);
    const pruebaUrl = new URL(url!);
    pruebaUrl.searchParams.set('options', `-c search_path=${esquema}`);
    process.env.DATABASE_URL = pruebaUrl.toString();
    process.env.DB_SSL = 'false';
    ({ pool } = await import('../src/db.js'));
    servicio = await import('../src/services/alertas-admin.service.js');
    await pool.query(`
      CREATE TYPE estado_reporte_enum AS ENUM ('pendiente','en_revision','resuelto','rechazado');
      CREATE TYPE estado_ticket_enum AS ENUM ('pendiente','en_proceso','resuelto','cancelado');
      CREATE TYPE estado_operativo_enum AS ENUM ('operativo','lleno','mantenimiento','fuera_servicio');
      CREATE TYPE tipo_reporte_enum AS ENUM ('contenedor_lleno','danio_estructura','otro');
      CREATE TABLE usuario (usuario_id integer PRIMARY KEY, activo boolean DEFAULT true);
      CREATE TABLE rol (rol_id integer PRIMARY KEY, nombre text NOT NULL);
      CREATE TABLE usuario_rol (usuario_id integer REFERENCES usuario, rol_id integer REFERENCES rol);
      CREATE TABLE punto_reciclaje (punto_reciclaje_id integer PRIMARY KEY,
        nombre_punto text NOT NULL, estado_operativo estado_operativo_enum NOT NULL DEFAULT 'operativo');
      CREATE TABLE reporte_punto (reporte_punto_id integer PRIMARY KEY,
        punto_reciclaje_id integer REFERENCES punto_reciclaje, usuario_id integer REFERENCES usuario,
        tipo_reporte tipo_reporte_enum NOT NULL, subtipo text, descripcion_reporte text,
        estado_reporte estado_reporte_enum NOT NULL DEFAULT 'pendiente',
        fecha_reporte timestamptz DEFAULT now(), ruta_foto text);
      CREATE TABLE ticket_mantenimiento (ticket_mantenimiento_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        reporte_punto_id integer REFERENCES reporte_punto,
        trabajador_id integer REFERENCES usuario, estado_ticket estado_ticket_enum DEFAULT 'pendiente',
        fecha_creacion timestamptz DEFAULT now(), fecha_resolucion timestamptz,
        notas_mantenimiento text);
      CREATE TABLE auditoria (auditoria_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id integer, accion text, tabla text, registro_id text, antes jsonb, despues jsonb);
    `);
    const migracion = await readFile(new URL('../db/migrations/0008_alertas_mantenimiento.sql', import.meta.url), 'utf8');
    await pool.query(migracion);
    await pool.query(migracion);
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA ${esquema} CASCADE`);
      await admin.end();
    }
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE auditoria, ticket_mantenimiento, reporte_punto,
      punto_reciclaje, usuario_rol, rol, usuario RESTART IDENTITY CASCADE;
      INSERT INTO usuario(usuario_id) VALUES (1), (2), (3);
      INSERT INTO rol VALUES (1, 'administrador');
      INSERT INTO usuario_rol VALUES (1,1), (2,1);
      INSERT INTO punto_reciclaje VALUES (1, 'Punto demo', 'lleno');
      INSERT INTO reporte_punto
        (reporte_punto_id, punto_reciclaje_id, usuario_id, tipo_reporte, descripcion_reporte, ruta_foto)
        VALUES (10,1,3,'danio_estructura','Punto roto','privado/archivo.jpg'),
               (11,1,3,'otro','Otro reporte',NULL);`);
  });

  it('lista reportes sin revelar rutas privadas y ordena las alertas urgentes', async () => {
    const reportes = await servicio.listarReportes({ pagina: 1, por_pagina: 10 });
    expect(reportes.paginacion.total).toBe(2);
    expect(reportes.datos.find((r) => r.reporte_punto_id === 10))
      .toMatchObject({ foto_disponible: true, nombre_punto: 'Punto demo' });
    expect(JSON.stringify(reportes)).not.toContain('privado/archivo.jpg');
    await servicio.crearAlerta(11, 1);
    await servicio.crearAlerta(10, 1);
    const alertas = await servicio.listarAlertas({ pagina: 1, por_pagina: 1, urgente: 'true' });
    expect(alertas.paginacion.total).toBe(1);
    expect(alertas.datos[0]).toMatchObject({ reporte_punto_id: 10, urgente: true });
    expect(await servicio.detalleAlerta(alertas.datos[0].ticket_mantenimiento_id))
      .toMatchObject({ foto_disponible: true });
  });

  it('recorre creación, asignación, inicio y resolución; restaura el estado previo', async () => {
    const ticket = await servicio.crearAlerta(10, 1);
    expect(ticket?.estado_ticket).toBe('pendiente');
    await expect(servicio.crearAlerta(10, 1)).rejects.toMatchObject({ status: 409 });
    await expect(servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'iniciar', 1, 'Voy'))
      .rejects.toMatchObject({ status: 409, codigo: 'SIN_ASIGNACION' });
    await expect(servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'asignar', 1, 3))
      .rejects.toMatchObject({ status: 422 });
    await servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'asignar', 1, 2);
    await expect(servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'iniciar', 1, 'Voy'))
      .rejects.toMatchObject({ status: 403 });
    await servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'iniciar', 2, 'Voy');
    expect((await pool.query('SELECT estado_operativo FROM punto_reciclaje WHERE punto_reciclaje_id = 1'))
      .rows[0].estado_operativo).toBe('mantenimiento');
    await expect(servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'resolver', 1, 'Listo'))
      .rejects.toMatchObject({ status: 403 });
    await servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'resolver', 2, 'Reparado');
    expect((await pool.query('SELECT estado_operativo FROM punto_reciclaje WHERE punto_reciclaje_id = 1'))
      .rows[0].estado_operativo).toBe('lleno');
    expect((await pool.query('SELECT estado_reporte FROM reporte_punto WHERE reporte_punto_id = 10'))
      .rows[0].estado_reporte).toBe('resuelto');
    expect((await pool.query('SELECT accion FROM auditoria ORDER BY auditoria_id'))
      .rows.map((r) => r.accion)).toEqual(['crear', 'asignar', 'iniciar', 'resolver']);
    await expect(servicio.cambiarAlerta(ticket!.ticket_mantenimiento_id, 'resolver', 2, 'Otra vez'))
      .rejects.toMatchObject({ status: 409 });
  });

  it('no reactiva un punto desactivado durante el trabajo ni con otra alerta activa', async () => {
    const primero = await servicio.crearAlerta(10, 1);
    const segundo = await servicio.crearAlerta(11, 1);
    for (const t of [primero!, segundo!]) {
      await servicio.cambiarAlerta(t.ticket_mantenimiento_id, 'asignar', 1, 1);
      await servicio.cambiarAlerta(t.ticket_mantenimiento_id, 'iniciar', 1, 'Revisando');
    }
    await servicio.cambiarAlerta(primero!.ticket_mantenimiento_id, 'resolver', 1, 'Arreglado');
    expect((await pool.query('SELECT estado_operativo FROM punto_reciclaje')).rows[0].estado_operativo)
      .toBe('mantenimiento');
    await pool.query("UPDATE punto_reciclaje SET estado_operativo = 'fuera_servicio'");
    await servicio.cambiarAlerta(segundo!.ticket_mantenimiento_id, 'resolver', 1, 'Arreglado');
    expect((await pool.query('SELECT estado_operativo FROM punto_reciclaje')).rows[0].estado_operativo)
      .toBe('fuera_servicio');
  });

  it('restaura el estado previo después de la última de dos alertas simultáneas', async () => {
    const a = await servicio.crearAlerta(10, 1);
    const b = await servicio.crearAlerta(11, 1);
    for (const t of [a!, b!]) {
      await servicio.cambiarAlerta(t.ticket_mantenimiento_id, 'asignar', 1, 1);
      await servicio.cambiarAlerta(t.ticket_mantenimiento_id, 'iniciar', 1, 'Visita');
    }
    await servicio.cambiarAlerta(a!.ticket_mantenimiento_id, 'resolver', 1, 'Reparado');
    expect((await pool.query('SELECT estado_operativo FROM punto_reciclaje')).rows[0].estado_operativo)
      .toBe('mantenimiento');
    await servicio.cambiarAlerta(b!.ticket_mantenimiento_id, 'resolver', 1, 'Reparado');
    expect((await pool.query('SELECT estado_operativo FROM punto_reciclaje')).rows[0].estado_operativo)
      .toBe('lleno');
  });

  it('creación concurrente no duplica tickets y un fallo de auditoría revierte todo', async () => {
    const resultados = await Promise.allSettled([
      servicio.crearAlerta(10, 1), servicio.crearAlerta(10, 1),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await pool.query('SELECT * FROM ticket_mantenimiento')).rowCount).toBe(1);
    await pool.query(`CREATE OR REPLACE FUNCTION negar_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'auditoria deshabilitada'; END $$;
      CREATE TRIGGER bloquear_auditoria BEFORE INSERT ON auditoria
      FOR EACH ROW EXECUTE FUNCTION negar_auditoria()`);
    await expect(servicio.crearAlerta(11, 1)).rejects.toThrow('auditoria deshabilitada');
    expect((await pool.query('SELECT * FROM ticket_mantenimiento')).rowCount).toBe(1);
    expect((await pool.query('SELECT estado_reporte FROM reporte_punto WHERE reporte_punto_id = 11'))
      .rows[0].estado_reporte).toBe('pendiente');
    await pool.query('DROP TRIGGER bloquear_auditoria ON auditoria');
  });
});
