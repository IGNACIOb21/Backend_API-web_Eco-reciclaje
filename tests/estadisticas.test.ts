// F3-18: las cifras del dashboard coinciden con datos de prueba contados a mano.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { crearCuenta, reiniciarBase, sesionCon } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const { aCsv } = await import('../src/services/estadisticas.service.js');
const app = crearApp();
const api = () => request(app);
const base = '/api/v1/admin/estadisticas';

let admin: Awaited<ReturnType<typeof sesionCon>>;
let e1: number;
let e2: number;

/*
 * Datos (todas las fechas a mediodía de Chile, dentro de enero de 2026):
 *   Entidad 1, punto P1:  ana  2026-01-05 plástico 3 art 1,5 kg 30 pts aprobado
 *                         ana  2026-01-06 vidrio   2 art 1,0 kg 10 pts en_revision
 *                         beto 2026-01-06 plástico 1 art 0,5 kg 10 pts rechazado   ← no cuenta
 *   Entidad 2, punto P2:  beto 2026-01-20 plástico 4 art 2,0 kg 40 pts aprobado
 *   Fuera del periodo:    ana  2025-12-31 plástico 9 art          90 pts aprobado
 * Canjes: beneficio B1 (entidad 1, 25 pts) aprobado x2, cancelado x1; B2 (entidad 2, 15 pts) entregado x1.
 * Reportes: P1 pendiente (con ticket en_proceso), P1 resuelto, P2 en_revision.
 * Esperado sin filtro (01-01 a 01-31): 3 reciclajes, 9 art, 4,5 kg, 2 usuarios, 80 pts emitidos, 65 canjeados (3 canjes),
 *   2 reportes abiertos, 1 ticket pendiente, 1 depósito por revisar.
 * Esperado entidad 1: 2 reciclajes, 5 art, 2,5 kg, 1 usuario, 40 emitidos, 50 canjeados, 1 reporte abierto, 1 ticket.
 */
beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
  await reiniciarBase(pool);
  admin = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador', 'ciudadano']);
  const ana = (await crearCuenta(app, pool, 'ana@rebin.cl', ['ciudadano'])).usuarioId;
  const beto = (await crearCuenta(app, pool, 'beto@rebin.cl', ['ciudadano'])).usuarioId;
  e1 = (await pool.query(`INSERT INTO entidad_administradora (nombre_entidad) VALUES ('E1') RETURNING entidad_administradora_id AS id`)).rows[0].id;
  e2 = (await pool.query(`INSERT INTO entidad_administradora (nombre_entidad) VALUES ('E2') RETURNING entidad_administradora_id AS id`)).rows[0].id;
  const punto = async (e: number) =>
    (await pool.query(
      `INSERT INTO punto_reciclaje (nombre_punto, coordenada_latitud, coordenada_longitud, entidad_administradora_id) VALUES ('P', -33.4, -70.6, $1) RETURNING punto_reciclaje_id AS id`,
      [e],
    )).rows[0].id as number;
  const p1 = await punto(e1);
  const p2 = await punto(e2);
  const cat = async (codigo: string) => (await pool.query('SELECT categoria_residuo_id AS id FROM categoria_residuo WHERE codigo = $1', [codigo])).rows[0].id;
  const plastico = await cat('plastico');
  const vidrio = await cat('vidrio');
  const dep = (u: number, p: number, c: number, art: number, kg: number | null, pts: number, estado: string, fecha: string) =>
    pool.query(
      `INSERT INTO reciclaje (usuario_id, punto_reciclaje_id, categoria_residuo_id, cantidad_articulos, peso_kg, puntos_obtenidos, estado_validacion, fecha_reciclaje)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ($8 || ' 12:00')::timestamp AT TIME ZONE 'America/Santiago')`,
      [u, p, c, art, kg, pts, estado, fecha],
    );
  await dep(ana, p1, plastico, 3, 1.5, 30, 'aprobado', '2026-01-05');
  await dep(ana, p1, vidrio, 2, 1.0, 10, 'en_revision', '2026-01-06');
  await dep(beto, p1, plastico, 1, 0.5, 10, 'rechazado', '2026-01-06');
  await dep(beto, p2, plastico, 4, 2.0, 40, 'aprobado', '2026-01-20');
  await dep(ana, p1, plastico, 9, null, 90, 'aprobado', '2025-12-31');

  const ben = async (nombre: string, e: number, costo: number) =>
    (await pool.query(
      `INSERT INTO canjeo_beneficio (nombre_beneficio, costo_puntos, entidad_administradora_id) VALUES ($1, $2, $3) RETURNING canjeo_beneficio_id AS id`,
      [nombre, costo, e],
    )).rows[0].id as number;
  const b1 = await ben('Café', e1, 25);
  const b2 = await ben('Bolsa', e2, 15);
  const canje = (u: number, b: number, estado: string, fecha: string) =>
    pool.query(
      `INSERT INTO canjeo (usuario_id, canjeo_beneficio_id, estado_canje, fecha) VALUES ($1, $2, $3, ($4 || ' 12:00')::timestamp AT TIME ZONE 'America/Santiago')`,
      [u, b, estado, fecha],
    );
  await canje(ana, b1, 'aprobado', '2026-01-10');
  await canje(beto, b1, 'aprobado', '2026-01-11');
  await canje(ana, b1, 'cancelado', '2026-01-12');
  await canje(beto, b2, 'entregado', '2026-01-21');

  const rep = async (p: number, estado: string) =>
    (await pool.query(
      `INSERT INTO reporte_punto (punto_reciclaje_id, tipo_reporte, estado_reporte, fecha_reporte) VALUES ($1, 'lleno', $2, '2026-01-15 12:00-03') RETURNING reporte_punto_id AS id`,
      [p, estado],
    )).rows[0].id as number;
  const r1 = await rep(p1, 'pendiente');
  await rep(p1, 'resuelto');
  await rep(p2, 'en_revision');
  await pool.query(`INSERT INTO ticket_mantenimiento (reporte_punto_id, estado_ticket) VALUES ($1, 'en_proceso')`, [r1]);
});

afterAll(async () => {
  await pool.end();
});

const pedir = (ruta: string, q: Record<string, unknown> = {}) =>
  api().get(`${base}/${ruta}`).query({ desde: '2026-01-01', hasta: '2026-01-31', ...q }).set('Authorization', admin.token);

describe('resumen', () => {
  it('sin filtro de entidad', async () => {
    const r = await pedir('resumen');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      periodo: { desde: '2026-01-01', hasta: '2026-01-31', entidad_administradora_id: null },
      reciclajes: 3,
      articulos: 9,
      kilos: 4.5,
      usuarios_activos: 2,
      puntos_emitidos: 80,
      puntos_canjeados: 65,
      canjes: 3,
      reportes_abiertos: 2,
      tickets_pendientes: 1,
      depositos_por_revisar: 1,
    });
  });

  it('filtrado por entidad', async () => {
    const r = await pedir('resumen', { entidad_administradora_id: e1 });
    expect(r.body).toMatchObject({
      reciclajes: 2, articulos: 5, kilos: 2.5, usuarios_activos: 1, puntos_emitidos: 40, puntos_canjeados: 50,
      canjes: 2, reportes_abiertos: 1, tickets_pendientes: 1, depositos_por_revisar: 1,
    });
    const r2 = await pedir('resumen', { entidad_administradora_id: e2 });
    expect(r2.body).toMatchObject({ reciclajes: 1, puntos_emitidos: 40, puntos_canjeados: 15, reportes_abiertos: 1, tickets_pendientes: 0 });
  });

  it('valida el periodo', async () => {
    expect((await pedir('resumen', { desde: '2026-02-01' })).status).toBe(422);
    expect((await pedir('resumen', { desde: '2024-01-01', agrupar: 'dia' })).status).toBe(422);
  });
});

describe('series', () => {
  it('reciclaje por categoría y mes', async () => {
    const r = await pedir('reciclaje', { agrupar: 'mes' });
    const filas = r.body.datos.map((x: Record<string, unknown>) => [x.periodo, x.nombre_categoria, x.reciclajes, x.articulos, x.kilos]);
    expect(filas).toEqual([
      ['2026-01-01', 'Plástico', 2, 7, 3.5],
      ['2026-01-01', 'Vidrio', 1, 2, 1],
    ]);
  });

  it('puntos emitidos vs. canjeados por semana, con las semanas vacías en 0', async () => {
    const r = await pedir('puntos', { agrupar: 'semana' });
    const total = r.body.datos.reduce((s: { e: number; c: number }, x: { emitidos: number; canjeados: number }) => ({ e: s.e + x.emitidos, c: s.c + x.canjeados }), { e: 0, c: 0 });
    expect(total).toEqual({ e: 80, c: 65 });
    expect(r.body.datos.length).toBeGreaterThanOrEqual(5);
    expect(r.body.datos.some((x: { emitidos: number; canjeados: number }) => x.emitidos === 0 && x.canjeados === 0)).toBe(true);
  });

  it('beneficios más canjeados y reportes abiertos', async () => {
    const b = await pedir('beneficios');
    expect(b.body.datos.map((x: Record<string, unknown>) => [x.nombre_beneficio, x.canjes, x.puntos])).toEqual([
      ['Café', 2, 50],
      ['Bolsa', 1, 15],
    ]);
    const rep = await pedir('reportes');
    expect(rep.body.abiertos.reduce((s: number, x: { reportes: number }) => s + x.reportes, 0)).toBe(2);
    expect(rep.body.nuevos).toEqual([{ periodo: '2026-01-15', reportes: 3 }]);
  });
});

describe('CSV', () => {
  it('exporta con cabecera de descarga y separador ;', async () => {
    const r = await pedir('reciclaje', { agrupar: 'mes', formato: 'csv' });
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toContain('rebin-reciclaje-2026-01-01_2026-01-31.csv');
    const lineas = r.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lineas[0]).toBe('periodo;categoria_residuo_id;nombre_categoria;reciclajes;articulos;kilos');
    expect(lineas).toHaveLength(3);
  });

  it('neutraliza fórmulas y escapa comillas', () => {
    const csv = aCsv([{ a: '=HYPERLINK("x")', b: 'hola; "mundo"', c: -5 }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"hola; ""mundo"""');
    expect(csv).toContain(';-5');
  });
});
