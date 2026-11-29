// ADMIN_CORREOS: esos correos quedan como administradores al confirmar su correo.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';

process.env.ADMIN_CORREOS = ' Jefa@Rebin.cl , otro@rebin.cl ';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const { bandejaDePrueba } = await import('../src/lib/correo.js');
const app = crearApp();
const api = () => request(app);
const ultimoCodigo = () => bandejaDePrueba[bandejaDePrueba.length - 1]!.codigo;

async function registrarYConfirmar(nombre: string, correo: string, contrasena = 'clave-segura-123') {
  expect((await api().post('/api/v1/auth/registro').send({ nombre_usuario: nombre, correo_electronico: correo, contrasena })).status).toBe(201);
  return api().post('/api/v1/auth/verificar-correo').send({ correo_electronico: correo, codigo: ultimoCodigo(), contrasena });
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});

beforeEach(async () => {
  await pool.query('TRUNCATE codigo_verificacion, refresh_token, usuario_rol, usuario RESTART IDENTITY CASCADE');
  bandejaDePrueba.length = 0;
});

afterAll(async () => {
  await pool.end();
});

describe('ADMIN_CORREOS', () => {
  it('un correo de la lista queda como administrador al confirmarlo (sin importar mayúsculas)', async () => {
    const r = await registrarYConfirmar('jefa', 'jefa@rebin.cl');
    expect(r.status).toBe(200);
    expect(r.body.usuario.roles).toEqual(['administrador', 'ciudadano']);
    // El token ya trae el rol: entra al panel de inmediato.
    const panel = await api().get('/api/v1/admin/puntos').set('Authorization', `Bearer ${r.body.sesion.access_token}`);
    expect(panel.status).toBe(200);
  });

  it('un correo fuera de la lista sigue siendo solo ciudadano', async () => {
    const r = await registrarYConfirmar('vecino', 'vecino@rebin.cl');
    expect(r.body.usuario.roles).toEqual(['ciudadano']);
    const panel = await api().get('/api/v1/admin/puntos').set('Authorization', `Bearer ${r.body.sesion.access_token}`);
    expect(panel.status).toBe(403);
  });

  it('no se puede "reservar" el correo de un administrador con otra contraseña', async () => {
    // El intruso registra el correo de la jefa, pero no puede confirmarlo (no recibe sus correos).
    await api().post('/api/v1/auth/registro').send({ nombre_usuario: 'intruso', correo_electronico: 'jefa@rebin.cl', contrasena: 'clave-del-intruso-1' });
    await pool.query("UPDATE codigo_verificacion SET creado_en = now() - interval '2 minutes'");
    // La jefa se registra con su contraseña y confirma: la cuenta y el rol quedan con SU contraseña.
    const r = await registrarYConfirmar('jefa', 'jefa@rebin.cl', 'clave-de-la-jefa-1');
    expect(r.status).toBe(200);
    expect(r.body.usuario.roles).toContain('administrador');
    const intruso = await api().post('/api/v1/auth/login').send({ correo_electronico: 'jefa@rebin.cl', contrasena: 'clave-del-intruso-1' });
    expect(intruso.status).toBe(401);
  });

  it('el intruso que cambia la contraseña después no obtiene el rol: la jefa no puede confirmar con una clave ajena', async () => {
    expect((await api().post('/api/v1/auth/registro').send({ nombre_usuario: 'jefa', correo_electronico: 'jefa@rebin.cl', contrasena: 'clave-de-la-jefa-1' })).status).toBe(201);
    await pool.query("UPDATE codigo_verificacion SET creado_en = now() - interval '2 minutes'");
    await api().post('/api/v1/auth/registro').send({ nombre_usuario: 'intruso', correo_electronico: 'jefa@rebin.cl', contrasena: 'clave-del-intruso-1' });
    const r = await api().post('/api/v1/auth/verificar-correo').send({ correo_electronico: 'jefa@rebin.cl', codigo: ultimoCodigo(), contrasena: 'clave-de-la-jefa-1' });
    expect(r.status).toBe(422);
    const roles = await pool.query("SELECT count(*)::int AS n FROM usuario_rol ur JOIN rol r USING (rol_id) WHERE r.nombre = 'administrador'");
    expect(roles.rows[0].n).toBe(0);
  });
});
