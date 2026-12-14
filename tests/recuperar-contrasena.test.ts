// F2-03: recuperar y restablecer contraseña con token de un solo uso.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { CLAVE, crearCuenta, iniciarSesion, reiniciarBase } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const { bandejaRecuperacion } = await import('../src/lib/correo.js');
const app = crearApp();
const NUEVA = 'otra-clave-bien-larga-77';

const pedir = (correo: string) => request(app).post('/api/v1/auth/recuperar-contrasena').send({ correo_electronico: correo });
const restablecer = (token: string, contrasena_nueva = NUEVA) =>
  request(app).post('/api/v1/auth/restablecer-contrasena').send({ token, contrasena_nueva });
const login = (contrasena: string) =>
  request(app).post('/api/v1/auth/login').send({ correo_electronico: 'ana@rebin.cl', contrasena });
const ultimoToken = () => bandejaRecuperacion[bandejaRecuperacion.length - 1]!.token;
/** Salta la espera de 60 s entre pedidos. */
const saltarEspera = () => pool.query("UPDATE token_recuperacion SET creado_en = now() - interval '2 minutes'");

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});
beforeEach(async () => {
  await reiniciarBase(pool);
  bandejaRecuperacion.length = 0;
  await crearCuenta(app, pool, 'ana@rebin.cl', ['ciudadano']);
});
afterAll(async () => {
  await pool.end();
});

describe('pedir el enlace', () => {
  it('responde 204 y manda un correo con el token (guardado solo como hash)', async () => {
    expect((await pedir('ANA@rebin.cl')).status).toBe(204);
    expect(bandejaRecuperacion).toHaveLength(1);
    const { para, token, enlace } = bandejaRecuperacion[0]!;
    expect(para).toBe('ana@rebin.cl');
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(enlace).toContain(`/restablecer-contrasena#token=${token}`);
    const guardado = JSON.stringify((await pool.query('SELECT * FROM token_recuperacion')).rows);
    expect(guardado).not.toContain(token);
  });

  it('responde igual (204) y no manda nada si el correo no existe, no está verificado o la cuenta está desactivada', async () => {
    await crearCuenta(app, pool, 'inactiva@rebin.cl', ['ciudadano'], { activo: false });
    await pool.query("INSERT INTO usuario (nombre_usuario, correo_electronico, contrasena_hash) VALUES ('sinverificar', 'sin@rebin.cl', 'x')");
    for (const c of ['nadie@rebin.cl', 'inactiva@rebin.cl', 'sin@rebin.cl']) expect((await pedir(c)).status).toBe(204);
    expect(bandejaRecuperacion).toHaveLength(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM token_recuperacion')).rows[0].n).toBe(0);
  });

  it('pedir otra vez enseguida se ignora en silencio; después de la espera anula el enlace anterior', async () => {
    await pedir('ana@rebin.cl');
    expect((await pedir('ana@rebin.cl')).status).toBe(204);
    expect(bandejaRecuperacion).toHaveLength(1);

    const viejo = ultimoToken();
    await saltarEspera();
    await pedir('ana@rebin.cl');
    expect(bandejaRecuperacion).toHaveLength(2);
    expect((await restablecer(viejo)).status).toBe(422);
    expect((await restablecer(ultimoToken())).status).toBe(204);
  });

  it('valida el correo (422)', async () => {
    expect((await pedir('no-es-correo')).status).toBe(422);
  });
});

describe('restablecer la contraseña', () => {
  it('cambia la contraseña: la nueva entra y la vieja ya no', async () => {
    await pedir('ana@rebin.cl');
    expect((await restablecer(ultimoToken())).status).toBe(204);
    expect((await login(NUEVA)).status).toBe(200);
    expect((await login(CLAVE)).status).toBe(401);
    const hash = (await pool.query('SELECT contrasena_hash FROM usuario')).rows[0].contrasena_hash as string;
    expect(hash).toMatch(/^\$argon2id\$/);
  });

  it('el token sirve UNA sola vez', async () => {
    await pedir('ana@rebin.cl');
    const token = ultimoToken();
    expect((await restablecer(token)).status).toBe(204);
    const otra = await restablecer(token, 'y-una-tercera-clave-88');
    expect(otra.status).toBe(422);
    expect(otra.body.error.codigo).toBe('TOKEN_INVALIDO');
    expect((await login(NUEVA)).status).toBe(200);
  });

  it('un token vencido, inventado o de otra persona da 422 con el mismo mensaje', async () => {
    await pedir('ana@rebin.cl');
    const token = ultimoToken();
    await pool.query("UPDATE token_recuperacion SET expira_en = now() - interval '1 minute'");
    const vencido = await restablecer(token);
    const falso = await restablecer('x'.repeat(43));
    expect(vencido.status).toBe(422);
    expect(falso.status).toBe(422);
    expect(vencido.body.error.codigo).toBe('TOKEN_INVALIDO');
    expect(vencido.body).toEqual(falso.body);
    expect((await login(CLAVE)).status).toBe(200); // la contraseña no cambió
  });

  it('una contraseña débil o corta se rechaza SIN gastar el token', async () => {
    await pedir('ana@rebin.cl');
    const token = ultimoToken();
    const debil = await restablecer(token, 'password');
    expect(debil.status).toBe(422);
    expect(debil.body.error.detalles.contrasena_nueva).toBeDefined();
    expect((await restablecer(token, 'corta')).status).toBe(422);
    expect((await restablecer(token, 'ana@rebin.cl')).status).toBe(422); // igual a su correo
    expect((await restablecer(token)).status).toBe(204); // el token seguía vivo
  });

  it('cierra todas las sesiones abiertas de la cuenta', async () => {
    const { refresh } = await iniciarSesion(app, 'ana@rebin.cl');
    await pedir('ana@rebin.cl');
    await restablecer(ultimoToken());
    const r = await request(app).post('/api/v1/auth/refresh').send({ refresh_token: refresh });
    expect(r.status).toBe(401);
  });

  it('quita el bloqueo por intentos fallidos', async () => {
    for (let i = 0; i < 5; i++) await login(`mala-${i}-xyz`);
    expect((await login(CLAVE)).status).toBe(429);
    await pedir('ana@rebin.cl'); // pedir el enlace no depende del bloqueo
    expect((await restablecer(ultimoToken())).status).toBe(204);
    expect((await login(NUEVA)).status).toBe(200);
  });

  it('si desactivan la cuenta después de pedir el enlace, el token ya no sirve', async () => {
    await pedir('ana@rebin.cl');
    await pool.query('UPDATE usuario SET activo = false');
    expect((await restablecer(ultimoToken())).status).toBe(422);
  });

  it('queda en la auditoría, sin la contraseña ni el token', async () => {
    await pedir('ana@rebin.cl');
    const token = ultimoToken();
    await restablecer(token);
    const filas = (await pool.query('SELECT accion, despues FROM auditoria ORDER BY auditoria_id')).rows;
    expect(filas.map((f) => f.accion)).toEqual(['recuperacion_solicitada', 'contrasena_restablecida']);
    const texto = JSON.stringify(filas);
    expect(texto).not.toContain(token);
    expect(texto).not.toContain(NUEVA);
  });

  it('exige los dos campos', async () => {
    const r = await request(app).post('/api/v1/auth/restablecer-contrasena').send({});
    expect(r.status).toBe(422);
    expect(Object.keys(r.body.error.detalles)).toEqual(expect.arrayContaining(['token', 'contrasena_nueva']));
  });
});
