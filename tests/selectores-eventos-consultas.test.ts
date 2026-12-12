import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const baseUrl = process.env.CANJES_DATABASE_URL_TEST;
const esquema = `selectores_${randomUUID().replaceAll('-', '')}`;
let admin: pg.Pool;
let pool: pg.Pool;

vi.mock('../src/db.js', () => ({
  pool: { query: (...args: Parameters<pg.Pool['query']>) => pool.query(...args) },
}));

import { listarEntidadesPanel, listarPuntosPanel } from '../src/services/puntos.service.js';
import { filtrosPuntosSchema, paginaPanelSchema } from '../src/validators/puntos.js';

describe.skipIf(!baseUrl)('Selectores de eventos: filtros antes de paginar', () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: baseUrl!, ssl: false });
    await admin.query(`CREATE SCHEMA ${esquema}`);
    const url = new URL(baseUrl!);
    url.searchParams.set('options', `-c search_path=${esquema}`);
    pool = new pg.Pool({ connectionString: url.toString(), ssl: false });
    await pool.query(`CREATE TABLE entidad_administradora (
      entidad_administradora_id integer PRIMARY KEY, nombre_entidad text,
      tipo_entidad text, correo_contacto text, activo boolean);
      CREATE TABLE punto_reciclaje (
        punto_reciclaje_id integer PRIMARY KEY, nombre_punto text,
        direccion_completa text, comuna text, coordenada_latitud float8,
        coordenada_longitud float8, estado_operativo text,
        entidad_administradora_id integer, actualizado_en timestamptz);
      CREATE TABLE categoria_residuo (categoria_residuo_id integer, nombre_categoria text);
      CREATE TABLE punto_categoria (punto_reciclaje_id integer, categoria_residuo_id integer);
      INSERT INTO entidad_administradora VALUES
        (1, 'Municipalidad Norte', 'municipalidad', null, true),
        (2, 'Centro 100% Sur', 'centro_reciclaje', null, true);
      INSERT INTO punto_reciclaje
        SELECT n, 'Punto ' || n, 'Calle ' || n, 'Norte', 0, 0,
          'operativo', 1, now() FROM generate_series(1, 120) n;
      INSERT INTO punto_reciclaje VALUES
        (121, 'Ecopunto Sur', 'Plaza Central', 'Sur', 0, 0, 'operativo', 2, now()),
        (122, 'Punto 100% Sur', 'Sur', 'Sur', 0, 0, 'operativo', 2, now());`);
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA ${esquema} CASCADE`);
      await admin.end();
    }
  });

  it('busca entidades antes de paginar y escapa comodines', async () => {
    expect((await listarEntidadesPanel(1, 1, 'Sur')).paginacion.total).toBe(1);
    expect((await listarEntidadesPanel(1, 10, '100%')).datos)
      .toMatchObject([{ entidad_administradora_id: 2 }]);
    expect((await listarEntidadesPanel(1, 10, '%')).paginacion.total).toBe(1);
    expect((await listarEntidadesPanel(1, 10, '_')).paginacion.total).toBe(0);
  });
  it('filtra puntos por entidad y nombre antes de paginar, sin alterar el resumen global', async () => {
    const f = filtrosPuntosSchema.parse({ entidad_administradora_id: '2', pagina: '1', por_pagina: '1' });
    const primero = await listarPuntosPanel(f);
    expect(primero.paginacion.total).toBe(2);
    expect(primero.resumen.total).toBe(122);
    expect(primero.datos[0]).toMatchObject({ entidad_administradora_id: 2 });
    const segundo = await listarPuntosPanel({ ...f, pagina: 2 });
    expect(segundo.datos[0]).toMatchObject({ entidad_administradora_id: 2 });
    const buscado = await listarPuntosPanel({ ...f, buscar: 'Plaza Central' });
    expect(buscado.paginacion.total).toBe(1);
    expect(buscado.datos[0]).toMatchObject({ nombre: 'Ecopunto Sur' });
  });
  it('rechaza filtros inválidos y limita la búsqueda', () => {
    expect(filtrosPuntosSchema.safeParse({ entidad_administradora_id: '-1' }).success).toBe(false);
    expect(paginaPanelSchema.safeParse({ buscar: 'x'.repeat(101) }).success).toBe(false);
    expect(paginaPanelSchema.safeParse({ buscar: 'Sur', pagina: '2' }).success).toBe(true);
  });
});
