// Funciones comunes de las pruebas nuevas (no importa la app: se la pasan, así cada archivo fija su entorno antes).
import argon2 from 'argon2';
import type pg from 'pg';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';

export const CLAVE = 'clave-segura-123';

/** Crea una cuenta verificada con esos roles (los que no existan en `rol` se crean) e inicia sesión. */
export async function crearCuenta(app: Express, pool: pg.Pool, correo: string, roles: string[], opciones: { activo?: boolean; contrasena?: string } = {}) {
  const hash = await argon2.hash(opciones.contrasena ?? CLAVE, { type: argon2.argon2id });
  const u = await pool.query<{ usuario_id: number }>(
    `INSERT INTO usuario (nombre_usuario, correo_electronico, contrasena_hash, correo_verificado_en, activo)
     VALUES ($1, $1, $2, now(), $3) RETURNING usuario_id`,
    [correo, hash, opciones.activo ?? true],
  );
  const usuarioId = u.rows[0]!.usuario_id;
  for (const r of roles) await pool.query('INSERT INTO rol (nombre) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM rol WHERE nombre = $1)', [r]);
  await pool.query('INSERT INTO usuario_rol (usuario_id, rol_id) SELECT $1, rol_id FROM rol WHERE nombre = ANY($2)', [usuarioId, roles]);
  return { usuarioId, correo };
}

export async function iniciarSesion(app: Express, correo: string, contrasena = CLAVE) {
  const r = await request(app).post('/api/v1/auth/login').send({ correo_electronico: correo, contrasena });
  expect(r.status).toBe(200);
  return { token: `Bearer ${r.body.sesion.access_token as string}`, refresh: r.body.sesion.refresh_token as string };
}

export async function sesionCon(app: Express, pool: pg.Pool, correo: string, roles: string[]) {
  const c = await crearCuenta(app, pool, correo, roles);
  return { ...c, ...(await iniciarSesion(app, correo)) };
}

/** Rutas protegidas del panel, con un cuerpo válido donde haga falta. */
export const reiniciarBase = async (pool: pg.Pool) =>
  pool.query('TRUNCATE auditoria, token_recuperacion, codigo_verificacion, refresh_token, usuario_rol, usuario RESTART IDENTITY CASCADE');
