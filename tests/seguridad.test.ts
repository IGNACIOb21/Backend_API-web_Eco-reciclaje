// Pruebas de seguridad: cabeceras, permisos revisados en la base y tokens falsificados.
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');

const app = crearApp();
const api = () => request(app);
const CLAVE = 'clave-segura-123';

async function sesionCon(correo: string, roles: string[]) {
  const hash = await argon2.hash(CLAVE, { type: argon2.argon2id });
  const u = await pool.query<{ usuario_id: number }>(
    `INSERT INTO usuario (nombre_usuario, correo_electronico, contrasena_hash, correo_verificado_en)
     VALUES ($1, $1, $2, now()) RETURNING usuario_id`,
    [correo, hash],
  );
  await pool.query('INSERT INTO usuario_rol (usuario_id, rol_id) SELECT $1, rol_id FROM rol WHERE nombre = ANY($2)', [
    u.rows[0]!.usuario_id,
    roles,
  ]);
  const r = await api().post('/api/v1/auth/login').send({ correo_electronico: correo, contrasena: CLAVE });
  expect(r.status).toBe(200);
  return { usuarioId: u.rows[0]!.usuario_id, token: `Bearer ${r.body.sesion.access_token as string}` };
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});

afterAll(async () => {
  await pool.end();
});

describe('cabeceras de seguridad', () => {
  it('toda respuesta lleva las cabeceras básicas y no revela Express', async () => {
    const r = await api().get('/api/v1/puntos');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['x-powered-by']).toBeUndefined();
  });

  it('las respuestas de sesión y del panel no se guardan en caché', async () => {
    const r = await api().post('/api/v1/auth/login').send({ correo_electronico: 'x@x.cl', contrasena: 'x' });
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('no permite CORS desde un origen ajeno', async () => {
    const r = await api().get('/api/v1/puntos').set('Origin', 'https://sitio-malicioso.example');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('por defecto no confía en X-Forwarded-For (no se puede falsificar la IP)', () => {
    expect(app.get('trust proxy')).toBe(0);
  });
});

describe('tokens falsificados', () => {
  it('rechaza un token sin firma (alg none) que dice ser administrador', async () => {
    const falso = jwt.sign({ roles: ['administrador'] }, '', { algorithm: 'none', subject: '1' });
    expect((await api().get('/api/v1/admin/puntos').set('Authorization', `Bearer ${falso}`)).status).toBe(401);
  });

  it('rechaza un token firmado con otro secreto', async () => {
    const falso = jwt.sign({ roles: ['administrador'] }, 'otro-secreto-de-al-menos-32-caracteres!!', { subject: '1' });
    expect((await api().get('/api/v1/admin/puntos').set('Authorization', `Bearer ${falso}`)).status).toBe(401);
  });
});

describe('permisos revisados en la base', () => {
  it('si le quitan el rol de administrador, pierde el acceso al instante (sin esperar que venza el token)', async () => {
    const { usuarioId, token } = await sesionCon('ex-admin@rebin.cl', ['administrador']);
    expect((await api().get('/api/v1/admin/puntos').set('Authorization', token)).status).toBe(200);

    await pool.query('DELETE FROM usuario_rol WHERE usuario_id = $1', [usuarioId]);
    expect((await api().get('/api/v1/admin/puntos').set('Authorization', token)).status).toBe(403);
  });

  it('si desactivan la cuenta, el token deja de servir para escribir', async () => {
    const { usuarioId, token } = await sesionCon('desactivado@rebin.cl', ['administrador']);
    await pool.query('UPDATE usuario SET activo = false WHERE usuario_id = $1', [usuarioId]);
    expect((await api().post('/api/v1/puntos/1/desactivar').set('Authorization', token)).status).toBe(403);
  });

  it('la búsqueda con caracteres de SQL se trata como texto', async () => {
    const { token } = await sesionCon('admin-sql@rebin.cl', ['administrador']);
    const r = await api()
      .get('/api/v1/admin/puntos')
      .query({ buscar: "' OR 1=1; DROP TABLE usuario; --" })
      .set('Authorization', token);
    expect(r.status).toBe(200);
    expect(r.body.datos).toHaveLength(0);
    expect((await pool.query("SELECT to_regclass('public.usuario') IS NOT NULL AS e")).rows[0].e).toBe(true);
  });
});
