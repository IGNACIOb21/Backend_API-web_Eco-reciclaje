// F2-08: id de petición, cabeceras de helmet y límite por usuario en acciones sensibles (429).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { sesionCon } from './ayudas.js';

// Aquí SÍ se activan los límites, y se baja el de acciones sensibles a 3 para poder probarlo.
process.env.PROBAR_LIMITES = '1';
process.env.LIMITE_SENSIBLES_POR_15MIN = '3';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const app = crearApp();
const api = () => request(app);

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});
// Sin reiniciar los ids: el contador de límites vive en memoria y está ligado al usuario_id; reusar el 1
// haría que una prueba arrastre los golpes de la anterior.
beforeEach(() => pool.query('TRUNCATE auditoria, token_recuperacion, codigo_verificacion, refresh_token, usuario_rol, usuario CASCADE'));
afterAll(async () => {
  await pool.end();
});

describe('id de petición', () => {
  it('toda respuesta trae X-Request-Id (también los errores)', async () => {
    const ok = await api().get('/api/v1/puntos');
    const err = await api().get('/api/v1/ruta-que-no-existe');
    expect(ok.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(err.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(ok.headers['x-request-id']).not.toBe(err.headers['x-request-id']);
  });

  it('respeta el id de un proxy si es seguro y descarta uno peligroso', async () => {
    expect((await api().get('/salud').set('X-Request-Id', 'proxy-abc-12345')).headers['x-request-id']).toBe('proxy-abc-12345');
    const raro = await api().get('/salud').set('X-Request-Id', 'x\\ny" {"evento":"falso"}');
    expect(raro.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('la auditoría guarda el id de la petición que hizo el cambio', async () => {
    const a = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador']);
    const r = await api().post('/api/v1/puntos/1/desactivar').set('Authorization', a.token);
    const fila = (await pool.query("SELECT despues->>'peticion_id' AS peticion_id FROM auditoria WHERE accion = 'punto_desactivado'")).rows[0];
    expect(fila.peticion_id).toBe(r.headers['x-request-id']);
  });
});

describe('cabeceras de helmet', () => {
  it('políticas cerradas, sin Express y con el id expuesto a CORS', async () => {
    const r = await api().get('/api/v1/puntos').set('Origin', 'http://localhost:5173');
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['access-control-expose-headers']).toContain('X-Request-Id');
  });
});

describe('límite por usuario en acciones sensibles', () => {
  it('a la cuarta acción seguida responde 429, y otro administrador no se ve afectado', async () => {
    const a = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador']);
    const b = await sesionCon(app, pool, 'admin2@rebin.cl', ['administrador']);
    for (let i = 0; i < 3; i++) expect((await api().post('/api/v1/puntos/1/desactivar').set('Authorization', a.token)).status).toBe(200);
    const bloqueada = await api().post('/api/v1/puntos/1/reactivar').set('Authorization', a.token);
    expect(bloqueada.status).toBe(429);
    expect(bloqueada.body.error.codigo).toBe('DEMASIADOS_INTENTOS');
    expect(await pool.query("SELECT 1 FROM auditoria WHERE accion = 'punto_reactivado'").then((r) => r.rowCount)).toBe(0);

    expect((await api().post('/api/v1/puntos/1/reactivar').set('Authorization', b.token)).status).toBe(200);
  });

  it('el contador es compartido por todas las acciones sensibles (puntos, usuarios, cerrar sesiones)', async () => {
    const a = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador']);
    await api().post('/api/v1/puntos/1/desactivar').set('Authorization', a.token);
    await api().post('/api/v1/auth/logout-todo').set('Authorization', a.token);
    await api().post('/api/v1/admin/usuarios/999999/activar').set('Authorization', a.token); // 404 también cuenta
    expect((await api().post('/api/v1/admin/usuarios/999999/activar').set('Authorization', a.token)).status).toBe(429);
  });

  it('las lecturas del panel no gastan el límite', async () => {
    const a = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador']);
    for (let i = 0; i < 10; i++) expect((await api().get('/api/v1/admin/puntos').set('Authorization', a.token)).status).toBe(200);
  });
});
