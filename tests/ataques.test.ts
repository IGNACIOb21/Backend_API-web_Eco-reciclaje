// Simulación de ataques contra el inicio de sesión. Aquí SÍ se activan los límites (PROBAR_LIMITES=1) y se
// simula un proxy (TRUST_PROXY=1) para que cada petición pueda venir de una IP distinta, como en un ataque
// distribuido (botnet): el límite por IP no alcanza y debe frenarlo el límite por cuenta.
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';

process.env.PROBAR_LIMITES = '1';
process.env.TRUST_PROXY = '1';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');

const app = crearApp();
let ip = 0;
/** Cada petición sale de una IP distinta. */
const desdeOtraIp = () => `10.66.${Math.floor(++ip / 250)}.${ip % 250}`;
const post = (ruta: string, cuerpo: object) =>
  request(app).post(`/api/v1${ruta}`).set('X-Forwarded-For', desdeOtraIp()).send(cuerpo);

const CLAVE = 'la-clave-correcta-2026';

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
  const hash = await argon2.hash(CLAVE, { type: argon2.argon2id });
  for (const correo of ['victima@rebin.cl', 'usuaria@rebin.cl']) {
    await pool.query(
      `INSERT INTO usuario (nombre_usuario, correo_electronico, contrasena_hash, correo_verificado_en)
       VALUES ($1, $1, $2, now())`,
      [correo, hash],
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe('fuerza bruta distribuida (muchas IPs contra una cuenta)', () => {
  it('después de 10 contraseñas equivocadas la cuenta se bloquea 15 min, aunque cada intento venga de otra IP', async () => {
    for (let i = 0; i < 10; i++) {
      const r = await post('/auth/login', { correo_electronico: 'victima@rebin.cl', contrasena: `intento-${i}` });
      expect(r.status).toBe(401);
    }
    const bloqueado = await post('/auth/login', { correo_electronico: 'victima@rebin.cl', contrasena: 'otro-intento' });
    expect(bloqueado.status).toBe(429);
    // Ni con la contraseña correcta: el atacante no puede saber si acertó.
    const correcta = await post('/auth/login', { correo_electronico: 'VICTIMA@rebin.cl ', contrasena: CLAVE });
    expect(correcta.status).toBe(429);
  });

  it('los ingresos correctos no cuentan: quien entra bien nunca queda bloqueado', async () => {
    for (let i = 0; i < 12; i++) {
      expect((await post('/auth/login', { correo_electronico: 'usuaria@rebin.cl', contrasena: CLAVE })).status).toBe(200);
    }
  });

  it('un correo que no existe se bloquea igual (la respuesta no revela qué cuentas existen)', async () => {
    for (let i = 0; i < 10; i++) {
      await post('/auth/login', { correo_electronico: 'nadie@rebin.cl', contrasena: `x${i}` });
    }
    expect((await post('/auth/login', { correo_electronico: 'nadie@rebin.cl', contrasena: 'y' })).status).toBe(429);
  });
});

describe('bombardeo de correos', () => {
  it('máximo 5 envíos de código por dirección y por hora, aunque cada pedido venga de otra IP', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await post('/auth/reenviar-codigo', { correo_electronico: 'bandeja@ajena.cl' })).status).toBe(204);
    }
    const r = await post('/auth/reenviar-codigo', { correo_electronico: 'bandeja@ajena.cl' });
    expect(r.status).toBe(429);
    expect(r.body.error.codigo).toBe('DEMASIADOS_INTENTOS');
  });
});

describe('contraseñas débiles', () => {
  it.each(['12345678', 'password', 'Contrasena123', 'aaaaaaaaaa', 'ana_recicla', 'ana@correo.cl'])(
    'rechaza "%s" al crear la cuenta',
    async (contrasena) => {
      const r = await post('/auth/registro', {
        nombre_usuario: 'ana_recicla',
        correo_electronico: 'ana@correo.cl',
        contrasena,
      });
      expect(r.status).toBe(422);
      expect(r.body.error.detalles.contrasena).toBeDefined();
    },
  );
});
