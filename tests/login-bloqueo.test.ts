// F2-03: contraseña incorrecta, cuenta inactiva y bloqueo por intentos fallidos (guardado en la base).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { CLAVE, crearCuenta, reiniciarBase } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const app = crearApp();
const login = (correo: string, contrasena: string) =>
  request(app).post('/api/v1/auth/login').send({ correo_electronico: correo, contrasena });
const fila = async () => (await pool.query('SELECT intentos_fallidos, bloqueado_hasta FROM usuario WHERE correo_electronico = $1', ['ana@rebin.cl'])).rows[0];

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});
beforeEach(async () => {
  await reiniciarBase(pool);
  await crearCuenta(app, pool, 'ana@rebin.cl', ['ciudadano']);
});
afterAll(async () => {
  await pool.end();
});

describe('contraseña incorrecta', () => {
  it('da 401 y suma un intento', async () => {
    const r = await login('ana@rebin.cl', 'incorrecta-123');
    expect(r.status).toBe(401);
    expect(r.body.error.mensaje).toBe('Correo o contraseña incorrectos');
    expect((await fila()).intentos_fallidos).toBe(1);
  });

  it('un correo que no existe da el mismo 401 y no rompe nada', async () => {
    const r = await login('nadie@rebin.cl', 'incorrecta-123');
    expect(r.status).toBe(401);
    expect(r.body.error.mensaje).toBe('Correo o contraseña incorrectos');
  });
});

describe('cuenta inactiva', () => {
  it('con la contraseña correcta da 403 y no se bloquea', async () => {
    await pool.query('UPDATE usuario SET activo = false');
    const r = await login('ana@rebin.cl', CLAVE);
    expect(r.status).toBe(403);
    expect((await fila()).intentos_fallidos).toBe(0);
  });

  it('con contraseña incorrecta no revela que está inactiva: da 401', async () => {
    await pool.query('UPDATE usuario SET activo = false');
    expect((await login('ana@rebin.cl', 'incorrecta-123')).status).toBe(401);
  });
});

describe('bloqueo por intentos fallidos', () => {
  it('a los 5 intentos fallidos bloquea la cuenta y rechaza hasta la contraseña correcta (429)', async () => {
    for (let i = 0; i < 5; i++) expect((await login('ana@rebin.cl', `mala-${i}-xyz`)).status).toBe(401);
    const f = await fila();
    expect(f.intentos_fallidos).toBe(5);
    expect(f.bloqueado_hasta).not.toBeNull();
    expect(f.bloqueado_hasta.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);

    const bloqueada = await login('ana@rebin.cl', CLAVE);
    expect(bloqueada.status).toBe(429);
    expect(bloqueada.body.error.codigo).toBe('DEMASIADOS_INTENTOS');
    expect((await fila()).intentos_fallidos).toBe(5); // estando bloqueada no sigue contando
  });

  it('el bloqueo queda en la auditoría una sola vez', async () => {
    for (let i = 0; i < 7; i++) await login('ana@rebin.cl', `mala-${i}-xyz`);
    const a = await pool.query("SELECT accion, registro_id FROM auditoria WHERE accion = 'cuenta_bloqueada'");
    expect(a.rowCount).toBe(1);
  });

  it('cuando vence el bloqueo, vuelve a entrar y el contador queda en cero', async () => {
    for (let i = 0; i < 5; i++) await login('ana@rebin.cl', `mala-${i}-xyz`);
    await pool.query("UPDATE usuario SET bloqueado_hasta = now() - interval '1 minute'");
    const r = await login('ana@rebin.cl', CLAVE);
    expect(r.status).toBe(200);
    const f = await fila();
    expect(f.intentos_fallidos).toBe(0);
    expect(f.bloqueado_hasta).toBeNull();
  });

  it('si el bloqueo venció y se equivoca otra vez, cuenta desde 1 (no se bloquea de inmediato)', async () => {
    for (let i = 0; i < 5; i++) await login('ana@rebin.cl', `mala-${i}-xyz`);
    await pool.query("UPDATE usuario SET bloqueado_hasta = now() - interval '1 minute'");
    expect((await login('ana@rebin.cl', 'mala-otra-xyz')).status).toBe(401);
    const f = await fila();
    expect(f.intentos_fallidos).toBe(1);
    expect(f.bloqueado_hasta).toBeNull();
  });

  it('entrar bien reinicia el contador: 4 fallos + acierto + 4 fallos no bloquea', async () => {
    for (let i = 0; i < 4; i++) await login('ana@rebin.cl', `mala-${i}-xyz`);
    expect((await login('ana@rebin.cl', CLAVE)).status).toBe(200);
    for (let i = 0; i < 4; i++) await login('ana@rebin.cl', `mala-${i}-xyz`);
    expect((await login('ana@rebin.cl', CLAVE)).status).toBe(200);
  });

  it('intentos en paralelo tampoco se pierden: 8 a la vez bloquean la cuenta', async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => login('ana@rebin.cl', `mala-${i}-xyz`)));
    expect((await fila()).bloqueado_hasta).not.toBeNull();
    expect((await login('ana@rebin.cl', CLAVE)).status).toBe(429);
  });

  it('bloquear a una cuenta no afecta a otra', async () => {
    await crearCuenta(app, pool, 'beto@rebin.cl', ['ciudadano']);
    for (let i = 0; i < 5; i++) await login('ana@rebin.cl', `mala-${i}-xyz`);
    expect((await login('beto@rebin.cl', CLAVE)).status).toBe(200);
  });
});
