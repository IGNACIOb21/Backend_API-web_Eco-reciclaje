import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');

const app = crearApp();
const api = () => request(app);
const CLAVE = 'clave-segura-123';

/** Crea una cuenta verificada con los roles indicados e inicia sesión. Devuelve el token de acceso. */
async function sesionCon(correo: string, roles: string[]) {
  const hash = await argon2.hash(CLAVE, { type: argon2.argon2id });
  const u = await pool.query<{ usuario_id: number }>(
    `INSERT INTO usuario (nombre_usuario, correo_electronico, contrasena_hash, correo_verificado_en)
     VALUES ($1, $1, $2, now()) RETURNING usuario_id`,
    [correo, hash],
  );
  await pool.query(
    'INSERT INTO usuario_rol (usuario_id, rol_id) SELECT $1, rol_id FROM rol WHERE nombre = ANY($2)',
    [u.rows[0]!.usuario_id, roles],
  );
  const r = await api().post('/api/v1/auth/login').send({ correo_electronico: correo, contrasena: CLAVE });
  expect(r.status).toBe(200);
  return `Bearer ${r.body.sesion.access_token as string}`;
}

let admin: string;
let ciudadano: string;
let entidadId: number;
let materiales: number[];

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
  admin = await sesionCon('admin@rebin.cl', ['administrador', 'ciudadano']);
  ciudadano = await sesionCon('vecino@rebin.cl', ['ciudadano']);
  entidadId = (await pool.query('SELECT min(entidad_administradora_id) AS id FROM entidad_administradora')).rows[0].id;
  materiales = (await pool.query('SELECT categoria_residuo_id AS id FROM categoria_residuo ORDER BY 1 LIMIT 2')).rows.map(
    (x) => x.id as number,
  );
});

afterAll(async () => {
  await pool.end();
});

describe('consultas públicas', () => {
  it('salud responde también en /api/v1/salud', async () => {
    const r = await api().get('/api/v1/salud');
    expect(r.status).toBe(200);
    expect(r.body.estado).toBe('ok');
  });

  it('lista puntos con coordenadas numéricas y paginación', async () => {
    const r = await api().get('/api/v1/puntos?pagina=1&limite=1');
    expect(r.status).toBe(200);
    expect(r.body.paginacion).toEqual({ pagina: 1, limite: 1 });
    expect(r.body.datos).toHaveLength(1);
    expect(typeof r.body.datos[0].coordenada_latitud).toBe('number');
    expect(typeof r.body.datos[0].punto_reciclaje_id).toBe('number');
  });

  it('rechaza una paginación inválida', async () => {
    expect((await api().get('/api/v1/puntos?limite=500')).status).toBe(422);
    expect((await api().get('/api/v1/puntos?pagina=abc')).status).toBe(422);
  });

  it('muestra un punto y sus materiales; 404 si no existe; 422 si el id no es un número', async () => {
    const lista = await api().get('/api/v1/puntos');
    const id = lista.body.datos[0].punto_reciclaje_id;
    const punto = await api().get(`/api/v1/puntos/${id}`);
    expect(punto.status).toBe(200);
    expect(punto.body.datos.punto_reciclaje_id).toBe(id);
    const mats = await api().get(`/api/v1/puntos/${id}/materiales`);
    expect(mats.status).toBe(200);
    expect(mats.body.datos.length).toBeGreaterThan(0);
    expect((await api().get('/api/v1/puntos/999999')).status).toBe(404);
    expect((await api().get('/api/v1/puntos/999999/materiales')).status).toBe(404);
    expect((await api().get('/api/v1/puntos/1e2')).status).toBe(422);
  });

  it('lista materiales y entidades', async () => {
    const m = await api().get('/api/v1/materiales');
    expect(m.status).toBe(200);
    expect(m.body.datos[0]).toHaveProperty('nombre_categoria');
    const e = await api().get('/api/v1/entidades');
    expect(e.status).toBe(200);
    expect(e.body.datos[0]).toHaveProperty('nombre_entidad');
  });
});

describe('escrituras de puntos', () => {
  const nuevo = () => ({
    nombre_punto: 'Punto Plaza',
    direccion_completa: 'Av. Siempre Viva 742',
    comuna: 'Ñuñoa',
    coordenada_latitud: -33.45,
    coordenada_longitud: -70.6,
    entidad_administradora_id: entidadId,
    materiales,
  });

  it('exige sesión (401) y rol administrador (403)', async () => {
    expect((await api().post('/api/v1/puntos').send(nuevo())).status).toBe(401);
    const r = await api().post('/api/v1/puntos').set('Authorization', ciudadano).send(nuevo());
    expect(r.status).toBe(403);
  });

  it('el administrador crea, desactiva y reactiva un punto', async () => {
    const creado = await api().post('/api/v1/puntos').set('Authorization', admin).send(nuevo());
    expect(creado.status).toBe(201);
    expect(creado.body.datos).toMatchObject({ nombre_punto: 'Punto Plaza', estado_operativo: 'operativo', materiales });
    const id = creado.body.datos.punto_reciclaje_id;

    const mats = await api().get(`/api/v1/puntos/${id}/materiales`);
    expect(mats.body.datos.map((m: { categoria_residuo_id: number }) => m.categoria_residuo_id).sort()).toEqual(
      [...materiales].sort(),
    );

    // Reactivar un punto que ya está operativo es un conflicto.
    expect((await api().post(`/api/v1/puntos/${id}/reactivar`).set('Authorization', admin)).status).toBe(409);

    const off = await api().post(`/api/v1/puntos/${id}/desactivar`).set('Authorization', admin);
    expect(off.status).toBe(200);
    expect(off.body.datos.estado_operativo).toBe('fuera_servicio');

    const on = await api().post(`/api/v1/puntos/${id}/reactivar`).set('Authorization', admin);
    expect(on.status).toBe(200);
    expect(on.body.datos.estado_operativo).toBe('operativo');

    expect((await api().post('/api/v1/puntos/999999/desactivar').set('Authorization', admin)).status).toBe(404);
  });

  it('valida los datos y que la entidad y los materiales existan', async () => {
    const sinMateriales = await api().post('/api/v1/puntos').set('Authorization', admin).send({ ...nuevo(), materiales: [] });
    expect(sinMateriales.status).toBe(422);
    const repetidos = await api()
      .post('/api/v1/puntos')
      .set('Authorization', admin)
      .send({ ...nuevo(), materiales: [materiales[0], materiales[0]] });
    expect(repetidos.status).toBe(422);
    const extra = await api().post('/api/v1/puntos').set('Authorization', admin).send({ ...nuevo(), otro: 1 });
    expect(extra.status).toBe(422);
    const entidad = await api()
      .post('/api/v1/puntos')
      .set('Authorization', admin)
      .send({ ...nuevo(), entidad_administradora_id: 999999 });
    expect(entidad.status).toBe(422);
    expect(entidad.body.error.codigo).toBe('REFERENCIA_INVALIDA');
    const material = await api().post('/api/v1/puntos').set('Authorization', admin).send({ ...nuevo(), materiales: [999999] });
    expect(material.body.error.codigo).toBe('REFERENCIA_INVALIDA');
  });
});

describe('panel de administración', () => {
  it('solo entra el personal', async () => {
    expect((await api().get('/api/v1/admin/puntos')).status).toBe(401);
    expect((await api().get('/api/v1/admin/puntos').set('Authorization', ciudadano)).status).toBe(403);
    const me = await api().get('/api/v1/admin/me').set('Authorization', admin);
    expect(me.status).toBe(200);
    expect(me.body.usuario.roles).toContain('administrador');
  });

  it('lista puntos con el formato que espera el panel', async () => {
    const r = await api().get('/api/v1/admin/puntos?pagina=1&por_pagina=10&orden=nombre').set('Authorization', admin);
    expect(r.status).toBe(200);
    expect(r.body.paginacion).toMatchObject({ pagina: 1, por_pagina: 10 });
    expect(r.body.paginacion.total).toBe(r.body.datos.length);
    expect(r.body.resumen).toEqual({
      total: r.body.datos.length,
      operativos: r.body.datos.filter((x: { estado_operativo: string }) => x.estado_operativo === 'operativo').length,
      desactivados: r.body.datos.filter((x: { estado_operativo: string }) => x.estado_operativo === 'fuera_servicio').length,
    });
    const p = r.body.datos[0];
    expect(p).toMatchObject({
      punto_reciclaje_id: expect.any(Number),
      nombre: expect.any(String),
      direccion: expect.any(String),
      latitud: expect.any(Number),
      longitud: expect.any(Number),
      entidad_nombre: expect.any(String),
    });
    expect(p.categorias[0]).toMatchObject({ categoria_residuo_id: expect.any(Number), nombre: expect.any(String) });
    expect(new Date(p.actualizado_en).toString()).not.toBe('Invalid Date');
    const nombres = r.body.datos.map((x: { nombre: string }) => x.nombre);
    expect(nombres).toEqual([...nombres].sort((a, b) => a.localeCompare(b)));
  });

  it('filtra por estado, material y búsqueda (los comodines se tratan como texto)', async () => {
    const fuera = await api().get('/api/v1/admin/puntos?estado_operativo=fuera_servicio').set('Authorization', admin);
    expect(fuera.body.datos.every((x: { estado_operativo: string }) => x.estado_operativo === 'fuera_servicio')).toBe(true);

    const buscar = await api().get('/api/v1/admin/puntos?buscar=norte').set('Authorization', admin);
    expect(buscar.body.datos.map((x: { nombre: string }) => x.nombre)).toEqual(['Punto de ejemplo Norte']);

    const comodin = await api().get('/api/v1/admin/puntos?buscar=%25').set('Authorization', admin);
    expect(comodin.body.paginacion.total).toBe(0);

    const material = await api()
      .get(`/api/v1/admin/puntos?categoria_residuo_id=${materiales[0]}`)
      .set('Authorization', admin);
    expect(material.body.paginacion.total).toBeGreaterThan(0);

    expect((await api().get('/api/v1/admin/puntos?estado_operativo=roto').set('Authorization', admin)).status).toBe(422);
    expect((await api().get('/api/v1/admin/puntos?orden=drop').set('Authorization', admin)).status).toBe(422);
  });

  it('lista categorías y entidades', async () => {
    const c = await api().get('/api/v1/admin/categorias').set('Authorization', admin);
    expect(c.body.datos[0]).toMatchObject({ categoria_residuo_id: expect.any(Number), nombre: expect.any(String), codigo_color: expect.any(String) });
    const e = await api().get('/api/v1/admin/entidades').set('Authorization', admin);
    expect(e.body.datos[0]).toMatchObject({ nombre: expect.any(String), tipo_entidad: expect.any(String), activo: true });
    expect(e.body.paginacion.total).toBeGreaterThan(0);
  });
});
