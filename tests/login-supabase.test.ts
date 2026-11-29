// Login de la versión anterior: cuentas de Supabase Auth que todavía no tienen contraseña propia.
// Se usa un Supabase FALSO (servidor local), nunca el proyecto real.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';

const AUTH_ID = '11111111-2222-3333-4444-555555555555';
const CORREO = 'antiguo@rebin.cl';
const CLAVE = 'clave-de-supabase-123';

const llamadas: string[] = [];
let modo: 'normal' | 'caido' | 'otro_id' = 'normal';

const falso = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (d) => (cuerpo += d));
  req.on('end', () => {
    llamadas.push(req.url ?? '');
    if (req.headers.apikey !== 'sb_publishable_prueba') return res.writeHead(401).end();
    if (req.url?.startsWith('/auth/v1/logout')) return res.writeHead(204).end();
    if (modo === 'caido') return res.writeHead(500).end();
    const { email, password } = JSON.parse(cuerpo || '{}');
    if (email !== CORREO || password !== CLAVE) {
      return res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"invalid_grant"}');
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        access_token: 'token-supabase',
        user: { id: modo === 'otro_id' ? '99999999-0000-0000-0000-000000000000' : AUTH_ID, is_anonymous: false, email_confirmed_at: '2026-01-01T00:00:00Z' },
      }),
    );
  });
});
await new Promise<void>((r) => falso.listen(0, '127.0.0.1', r));
process.env.SUPABASE_URL = `http://127.0.0.1:${(falso.address() as AddressInfo).port}`;
process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_prueba';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const app = crearApp();
const api = () => request(app);
const login = (cuerpo: object) => api().post('/api/v1/auth/login').send(cuerpo);

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});

// Cuenta como las del Supabase del equipo: auth_id, correo copiado por la migración, sin contraseña propia.
beforeEach(async () => {
  modo = 'normal';
  llamadas.length = 0;
  await pool.query('TRUNCATE codigo_verificacion, refresh_token, usuario_rol, usuario RESTART IDENTITY CASCADE');
  const u = await pool.query<{ usuario_id: number }>(
    `INSERT INTO usuario (auth_id, nombre_usuario, correo_electronico) VALUES ($1, 'antiguo', $2) RETURNING usuario_id`,
    [AUTH_ID, CORREO],
  );
  await pool.query(
    `INSERT INTO usuario_rol (usuario_id, rol_id) SELECT $1, rol_id FROM rol WHERE nombre = 'administrador'`,
    [u.rows[0]!.usuario_id],
  );
});

afterAll(async () => {
  await pool.end();
  falso.close();
});

describe('login con cuentas antiguas de Supabase', () => {
  it('entra con la contraseña de Supabase y la guarda como propia', async () => {
    const r = await login({ correo_electronico: CORREO, contrasena: CLAVE });
    expect(r.status).toBe(200);
    expect(r.body.usuario.roles).toEqual(['administrador']);
    expect(r.body.sesion.access_token).toBeTruthy();
    expect(llamadas.some((x) => x.startsWith('/auth/v1/token'))).toBe(true);

    const fila = await pool.query('SELECT contrasena_hash, correo_verificado_en FROM usuario');
    expect(fila.rows[0].contrasena_hash).toMatch(/^\$argon2id\$/);
    expect(fila.rows[0].correo_verificado_en).not.toBeNull(); // Supabase lo tenía confirmado

    // La segunda vez ya no consulta a Supabase: aunque esté caído, entra.
    llamadas.length = 0;
    modo = 'caido';
    const otra = await login({ correo_electronico: CORREO, contrasena: CLAVE });
    expect(otra.status).toBe(200);
    expect(llamadas).toEqual([]);
  });

  it('acepta el formato del login anterior ({ email, password }) y /auth/refrescar', async () => {
    const r = await login({ email: CORREO, password: CLAVE });
    expect(r.status).toBe(200);
    const nueva = await api().post('/api/v1/auth/refrescar').send({ refresh_token: r.body.sesion.refresh_token });
    expect(nueva.status).toBe(200);
    expect(nueva.body.access_token).toBeTruthy();
  });

  it('rechaza una contraseña incorrecta sin guardar nada', async () => {
    const r = await login({ correo_electronico: CORREO, contrasena: 'otra-clave-999' });
    expect(r.status).toBe(401);
    expect(r.body.error.mensaje).toBe('Correo o contraseña incorrectos');
    const fila = await pool.query('SELECT contrasena_hash FROM usuario');
    expect(fila.rows[0].contrasena_hash).toBeNull();
  });

  it('rechaza si la cuenta de Supabase no es la vinculada a ese usuario', async () => {
    modo = 'otro_id';
    expect((await login({ correo_electronico: CORREO, contrasena: CLAVE })).status).toBe(401);
  });

  it('responde 503 (no "contraseña incorrecta") si Supabase no está disponible', async () => {
    modo = 'caido';
    const r = await login({ correo_electronico: CORREO, contrasena: CLAVE });
    expect(r.status).toBe(503);
  });

  it('no deja entrar a una cuenta desactivada', async () => {
    await pool.query('UPDATE usuario SET activo = false');
    expect((await login({ correo_electronico: CORREO, contrasena: CLAVE })).status).toBe(403);
    const fila = await pool.query('SELECT contrasena_hash FROM usuario');
    expect(fila.rows[0].contrasena_hash).toBeNull();
  });

  it('las cuentas nuevas (sin auth_id) nunca consultan a Supabase', async () => {
    await pool.query("INSERT INTO usuario (nombre_usuario, correo_electronico) VALUES ('nuevo', 'nuevo@rebin.cl')");
    const r = await login({ correo_electronico: 'nuevo@rebin.cl', contrasena: CLAVE });
    expect(r.status).toBe(401);
    expect(llamadas).toEqual([]);
  });
});
