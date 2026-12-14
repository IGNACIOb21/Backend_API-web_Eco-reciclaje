// F2-05: solo administradores. 401 sin sesión, 403 sin rol (o cuenta desactivada), 200/201 con rol, y todo queda en auditoría.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { crearCuenta, iniciarSesion, reiniciarBase, sesionCon } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const app = crearApp();
const api = () => request(app);

let admin: Awaited<ReturnType<typeof sesionCon>>;
let ciudadano: Awaited<ReturnType<typeof sesionCon>>;
let entidadId: number;
let materiales: number[];
let puntoId: number;

const nuevoPunto = () => ({
  nombre_punto: 'Punto Auditado',
  direccion_completa: 'Calle 1',
  comuna: 'Providencia',
  coordenada_latitud: -33.43,
  coordenada_longitud: -70.61,
  entidad_administradora_id: entidadId,
  materiales,
});

// Todas las rutas que exigen administrador (el id 1 existe: viene de los datos de ejemplo).
const protegidas: { nombre: string; metodo: 'get' | 'post' | 'patch' | 'delete'; ruta: string; cuerpo?: () => object }[] = [
  { nombre: 'GET /admin/me', metodo: 'get', ruta: '/api/v1/admin/me' },
  { nombre: 'GET /admin/puntos', metodo: 'get', ruta: '/api/v1/admin/puntos' },
  { nombre: 'GET /admin/categorias', metodo: 'get', ruta: '/api/v1/admin/categorias' },
  { nombre: 'GET /admin/entidades', metodo: 'get', ruta: '/api/v1/admin/entidades' },
  { nombre: 'GET /admin/usuarios', metodo: 'get', ruta: '/api/v1/admin/usuarios' },
  { nombre: 'GET /admin/usuarios/:id', metodo: 'get', ruta: '/api/v1/admin/usuarios/1' },
  { nombre: 'POST /puntos', metodo: 'post', ruta: '/api/v1/puntos', cuerpo: nuevoPunto },
  { nombre: 'POST /puntos/:id/desactivar', metodo: 'post', ruta: '/api/v1/puntos/1/desactivar' },
  { nombre: 'POST /puntos/:id/reactivar', metodo: 'post', ruta: '/api/v1/puntos/1/reactivar' },
  { nombre: 'POST /admin/usuarios/:id/desactivar', metodo: 'post', ruta: '/api/v1/admin/usuarios/99999/desactivar' },
  { nombre: 'POST /admin/usuarios/:id/activar', metodo: 'post', ruta: '/api/v1/admin/usuarios/99999/activar' },
  { nombre: 'POST /admin/usuarios/:id/roles', metodo: 'post', ruta: '/api/v1/admin/usuarios/99999/roles', cuerpo: () => ({ rol: 'administrador' }) },
  { nombre: 'DELETE /admin/usuarios/:id/roles/:rol', metodo: 'delete', ruta: '/api/v1/admin/usuarios/99999/roles/administrador' },
  // F3-07: reglas y niveles
  { nombre: 'GET /admin/reglas', metodo: 'get', ruta: '/api/v1/admin/reglas' },
  { nombre: 'GET /admin/reglas/vista-previa', metodo: 'get', ruta: '/api/v1/admin/reglas/vista-previa?categoria_residuo_id=1' },
  { nombre: 'GET /admin/niveles', metodo: 'get', ruta: '/api/v1/admin/niveles' },
  { nombre: 'POST /admin/reglas', metodo: 'post', ruta: '/api/v1/admin/reglas', cuerpo: () => ({ categoria_residuo_id: 1, puntos_unitarios: 5 }) },
  { nombre: 'PATCH /admin/reglas/:id', metodo: 'patch', ruta: '/api/v1/admin/reglas/99999', cuerpo: () => ({ puntos_unitarios: 5 }) },
  { nombre: 'POST /admin/reglas/:id/desactivar', metodo: 'post', ruta: '/api/v1/admin/reglas/99999/desactivar' },
  { nombre: 'POST /admin/reglas/:id/reactivar', metodo: 'post', ruta: '/api/v1/admin/reglas/99999/reactivar' },
  { nombre: 'PATCH /admin/niveles/:id', metodo: 'patch', ruta: '/api/v1/admin/niveles/99999', cuerpo: () => ({ nombre: 'X' }) },
  // F3-08: depósitos
  { nombre: 'GET /admin/depositos', metodo: 'get', ruta: '/api/v1/admin/depositos' },
  { nombre: 'GET /admin/usuarios/:id/depositos', metodo: 'get', ruta: '/api/v1/admin/usuarios/1/depositos' },
  { nombre: 'POST /admin/depositos/:id/aprobar', metodo: 'post', ruta: '/api/v1/admin/depositos/99999/aprobar' },
  { nombre: 'POST /admin/depositos/:id/rechazar', metodo: 'post', ruta: '/api/v1/admin/depositos/99999/rechazar', cuerpo: () => ({ motivo: 'Foto repetida' }) },
  { nombre: 'POST /admin/depositos/lote', metodo: 'post', ruta: '/api/v1/admin/depositos/lote', cuerpo: () => ({ ids: [99999], accion: 'aprobar' }) },
  // F3-18: estadísticas
  { nombre: 'GET /admin/estadisticas/resumen', metodo: 'get', ruta: '/api/v1/admin/estadisticas/resumen' },
  { nombre: 'GET /admin/estadisticas/reciclaje', metodo: 'get', ruta: '/api/v1/admin/estadisticas/reciclaje' },
  { nombre: 'GET /admin/estadisticas/puntos', metodo: 'get', ruta: '/api/v1/admin/estadisticas/puntos' },
  { nombre: 'GET /admin/estadisticas/beneficios', metodo: 'get', ruta: '/api/v1/admin/estadisticas/beneficios' },
  { nombre: 'GET /admin/estadisticas/reportes', metodo: 'get', ruta: '/api/v1/admin/estadisticas/reportes' },
  { nombre: 'GET /admin/estadisticas/resumen (CSV)', metodo: 'get', ruta: '/api/v1/admin/estadisticas/resumen?formato=csv' },
];

const llamar = (r: (typeof protegidas)[number], token?: string) => {
  let p = api()[r.metodo](r.ruta);
  if (token) p = p.set('Authorization', token);
  return r.cuerpo ? p.send(r.cuerpo()) : p;
};

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
  entidadId = (await pool.query('SELECT min(entidad_administradora_id) AS id FROM entidad_administradora')).rows[0].id;
  materiales = (await pool.query('SELECT categoria_residuo_id AS id FROM categoria_residuo ORDER BY 1 LIMIT 2')).rows.map((x) => x.id as number);
});

beforeEach(async () => {
  await reiniciarBase(pool);
  admin = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador', 'ciudadano']);
  ciudadano = await sesionCon(app, pool, 'vecino@rebin.cl', ['ciudadano']);
});

afterAll(async () => {
  await pool.end();
});

describe('401: sin sesión', () => {
  it.each(protegidas)('$nombre', async (r) => {
    const res = await llamar(r);
    expect(res.status).toBe(401);
    expect(res.body.error.codigo).toBe('NO_AUTENTICADO');
  });

  it('un token falso o mal formado también es 401', async () => {
    expect((await api().get('/api/v1/admin/me').set('Authorization', 'Bearer basura')).status).toBe(401);
    expect((await api().get('/api/v1/admin/me').set('Authorization', 'Basic abc')).status).toBe(401);
  });
});

describe('403: con sesión pero sin rol de administrador', () => {
  it.each(protegidas)('$nombre', async (r) => {
    const res = await llamar(r, ciudadano.token);
    expect(res.status).toBe(403);
    expect(res.body.error.codigo).toBe('PROHIBIDO');
  });

  it('un 403 no deja ninguna acción en la auditoría', async () => {
    await api().post('/api/v1/puntos').set('Authorization', ciudadano.token).send(nuevoPunto());
    await api().post('/api/v1/puntos/1/desactivar').set('Authorization', ciudadano.token);
    expect((await pool.query('SELECT count(*)::int AS n FROM auditoria')).rows[0].n).toBe(0);
  });

  it('un administrador desactivado pierde el acceso al instante, aunque su token siga vigente', async () => {
    expect((await api().get('/api/v1/admin/me').set('Authorization', admin.token)).status).toBe(200);
    await pool.query('UPDATE usuario SET activo = false WHERE usuario_id = $1', [admin.usuarioId]);
    expect((await api().get('/api/v1/admin/me').set('Authorization', admin.token)).status).toBe(403);
  });
});

describe('permitido: administrador', () => {
  it.each(protegidas.filter((r) => r.metodo === 'get'))('$nombre responde 200', async (r) => {
    const res = await llamar(r, admin.token);
    // /admin/usuarios/1 existe (es el propio administrador).
    expect(res.status).toBe(200);
  });

  it('un rol "super_admin" no existe en la base y no abre el panel', async () => {
    await crearCuenta(app, pool, 'super@rebin.cl', ['super_admin']);
    const s = await iniciarSesion(app, 'super@rebin.cl');
    expect((await api().get('/api/v1/admin/me').set('Authorization', s.token)).status).toBe(403);
  });
});

describe('auditoría de acciones sensibles', () => {
  const ultimas = async () =>
    (await pool.query('SELECT usuario_id, accion, tabla, registro_id, despues, ip, fecha FROM auditoria ORDER BY auditoria_id')).rows;

  it('crear, desactivar y reactivar un punto quedan registrados con quién, qué y la petición', async () => {
    const creado = await api().post('/api/v1/puntos').set('Authorization', admin.token).send(nuevoPunto());
    expect(creado.status).toBe(201);
    puntoId = creado.body.datos.punto_reciclaje_id;
    await api().post(`/api/v1/puntos/${puntoId}/desactivar`).set('Authorization', admin.token).expect(200);
    await api().post(`/api/v1/puntos/${puntoId}/reactivar`).set('Authorization', admin.token).expect(200);

    const filas = await ultimas();
    expect(filas.map((f) => f.accion)).toEqual(['punto_creado', 'punto_desactivado', 'punto_reactivado']);
    expect(filas.every((f) => f.usuario_id === admin.usuarioId && f.tabla === 'punto_reciclaje' && f.registro_id === String(puntoId))).toBe(true);
    expect(filas[0].despues).toMatchObject({ nombre_punto: 'Punto Auditado' });
    expect(filas.every((f) => typeof f.despues?.peticion_id === 'string' && f.despues.peticion_id.length >= 8)).toBe(true);
    expect(filas.every((f) => f.ip)).toBe(true);
  });

  it('una acción que falla (409, 404, 422) no deja registro', async () => {
    await api().post('/api/v1/puntos/1/reactivar').set('Authorization', admin.token); // ya está operativo: 409
    await api().post('/api/v1/puntos/999999/desactivar').set('Authorization', admin.token); // no existe: 404
    await api().post('/api/v1/puntos').set('Authorization', admin.token).send({ ...nuevoPunto(), materiales: [] }); // 422
    expect((await ultimas()).length).toBe(0);
  });

  it('la auditoría nunca guarda contraseñas ni tokens', async () => {
    await api().post('/api/v1/auth/login').send({ correo_electronico: 'admin@rebin.cl', contrasena: 'mala-clave-xyz' });
    await api().post('/api/v1/auth/logout-todo').set('Authorization', admin.token).expect(204);
    const texto = JSON.stringify(await pool.query('SELECT * FROM auditoria').then((r) => r.rows));
    expect(texto).not.toContain('mala-clave-xyz');
    expect(texto).not.toContain(admin.token.replace('Bearer ', ''));
    expect(texto).toContain('sesiones_cerradas');
  });
});
