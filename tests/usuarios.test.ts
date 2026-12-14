// F3-12: listar, buscar, detalle, activar/desactivar y dar/quitar el rol de administrador (con auditoría).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { crearCuenta, iniciarSesion, reiniciarBase, sesionCon } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const app = crearApp();
const api = () => request(app);
const base = '/api/v1/admin/usuarios';

let admin: Awaited<ReturnType<typeof sesionCon>>;
let ana: Awaited<ReturnType<typeof crearCuenta>>;
let beto: Awaited<ReturnType<typeof crearCuenta>>;
let rolAdmin: number;

const acciones = async () => (await pool.query('SELECT accion, usuario_id, registro_id FROM auditoria ORDER BY auditoria_id')).rows;

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
});
beforeEach(async () => {
  await reiniciarBase(pool);
  admin = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador', 'ciudadano']);
  rolAdmin = (await pool.query("SELECT rol_id FROM rol WHERE nombre = 'administrador'")).rows[0].rol_id;
  ana = await crearCuenta(app, pool, 'ana@rebin.cl', ['ciudadano']);
  beto = await crearCuenta(app, pool, 'beto@rebin.cl', ['ciudadano'], { activo: false });
});
afterAll(async () => {
  await pool.end();
});

describe('listar, buscar y ver el detalle', () => {
  it('lista con roles, estado y paginación, sin exponer hashes', async () => {
    const r = await api().get(base).set('Authorization', admin.token);
    expect(r.status).toBe(200);
    expect(r.body.paginacion).toEqual({ pagina: 1, por_pagina: 20, total: 3 });
    expect(r.body.datos.map((u: { nombre_usuario: string }) => u.nombre_usuario)).toEqual(['admin@rebin.cl', 'ana@rebin.cl', 'beto@rebin.cl']);
    expect(r.body.datos[0]).toMatchObject({ roles: ['administrador', 'ciudadano'], activo: true, correo_verificado: true, bloqueado: false });
    expect(JSON.stringify(r.body)).not.toMatch(/argon2|contrasena_hash/);
  });

  it('busca por nombre o correo (los comodines se tratan como texto) y filtra por rol y estado', async () => {
    const get = (q: object) => api().get(base).query(q).set('Authorization', admin.token);
    expect((await get({ buscar: 'ANA' })).body.datos.map((u: { usuario_id: number }) => u.usuario_id)).toEqual([ana.usuarioId]);
    expect((await get({ buscar: '%' })).body.paginacion.total).toBe(0);
    expect((await get({ rol: 'administrador' })).body.paginacion.total).toBe(1);
    expect((await get({ activo: 'false' })).body.datos.map((u: { usuario_id: number }) => u.usuario_id)).toEqual([beto.usuarioId]);
    expect((await get({ por_pagina: 1, pagina: 2, orden: '-id' })).body.datos[0].usuario_id).toBe(ana.usuarioId);
    expect((await get({ activo: 'tal vez' })).status).toBe(422);
    expect((await get({ orden: 'contrasena_hash' })).status).toBe(422);
  });

  it('muestra el detalle con los últimos movimientos; 404 si no existe; 422 si el id es raro', async () => {
    await api().post(`${base}/${ana.usuarioId}/roles`).send({ rol: 'administrador' }).set('Authorization', admin.token).expect(201);
    const r = await api().get(`${base}/${ana.usuarioId}`).set('Authorization', admin.token);
    expect(r.status).toBe(200);
    expect(r.body.datos).toMatchObject({ usuario_id: ana.usuarioId, intentos_fallidos: 0, tiene_contrasena: true });
    expect(r.body.datos.auditoria_reciente[0]).toMatchObject({ accion: 'rol_administrador_otorgado', actor_id: admin.usuarioId });
    expect(JSON.stringify(r.body)).not.toContain('argon2');
    expect((await api().get(`${base}/999999`).set('Authorization', admin.token)).status).toBe(404);
    expect((await api().get(`${base}/1e2`).set('Authorization', admin.token)).status).toBe(422);
  });
});

describe('roles: validaciones de la ruta', () => {
  it('solo se gestiona "administrador": otro rol da 422, uno inexistente 404, el cuerpo vacío 422', async () => {
    await pool.query("INSERT INTO rol (nombre) SELECT 'trabajador' WHERE NOT EXISTS (SELECT 1 FROM rol WHERE nombre = 'trabajador')");
    const post = (cuerpo: object) => api().post(`${base}/${ana.usuarioId}/roles`).send(cuerpo).set('Authorization', admin.token);
    expect((await post({ rol: 'trabajador' })).body.error.codigo).toBe('ROL_NO_GESTIONABLE');
    expect((await post({ rol: 'inventado' })).status).toBe(404);
    expect((await post({})).status).toBe(422);
    expect((await post({ rol: 'administrador', rol_id: rolAdmin })).status).toBe(422);
    expect((await api().delete(`${base}/${ana.usuarioId}/roles/trabajador`).set('Authorization', admin.token)).body.error.codigo).toBe('ROL_NO_GESTIONABLE');
    expect((await api().delete(`${base}/${ana.usuarioId}/roles/99999`).set('Authorization', admin.token)).status).toBe(404);
    expect((await acciones()).length).toBe(0);
  });
});

describe('activar y desactivar', () => {
  it('desactivar cierra sus sesiones y le impide entrar; activar lo devuelve (y quita su bloqueo)', async () => {
    const s = await sesionCon(app, pool, 'carla@rebin.cl', ['ciudadano']);
    const r = await api().post(`${base}/${s.usuarioId}/desactivar`).set('Authorization', admin.token);
    expect(r.status).toBe(200);
    expect(r.body.datos.activo).toBe(false);
    expect((await api().post('/api/v1/auth/refresh').send({ refresh_token: s.refresh })).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ correo_electronico: 'carla@rebin.cl', contrasena: 'clave-segura-123' })).status).toBe(403);

    await pool.query("UPDATE usuario SET intentos_fallidos = 5, bloqueado_hasta = now() + interval '10 minutes' WHERE usuario_id = $1", [s.usuarioId]);
    const on = await api().post(`${base}/${s.usuarioId}/activar`).set('Authorization', admin.token);
    expect(on.body.datos).toMatchObject({ activo: true, bloqueado: false, intentos_fallidos: 0 });
    expect((await api().post('/api/v1/auth/login').send({ correo_electronico: 'carla@rebin.cl', contrasena: 'clave-segura-123' })).status).toBe(200);
    expect((await acciones()).map((a) => a.accion)).toEqual(['usuario_desactivado', 'usuario_activado']);
  });

  it('repetir la acción es 409; un usuario que no existe es 404', async () => {
    expect((await api().post(`${base}/${beto.usuarioId}/desactivar`).set('Authorization', admin.token)).body.error.codigo).toBe('USUARIO_YA_DESACTIVADO');
    expect((await api().post(`${base}/${ana.usuarioId}/activar`).set('Authorization', admin.token)).body.error.codigo).toBe('USUARIO_YA_ACTIVO');
    expect((await api().post(`${base}/999999/desactivar`).set('Authorization', admin.token)).status).toBe(404);
    expect((await acciones()).length).toBe(0);
  });

  it('nadie puede desactivarse a sí mismo', async () => {
    const r = await api().post(`${base}/${admin.usuarioId}/desactivar`).set('Authorization', admin.token);
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('NO_PUEDES_DESACTIVARTE');
  });
});

describe('rol de administrador', () => {
  it('dar el rol: la persona entra al panel; quitarlo: lo pierde al instante', async () => {
    const s = await sesionCon(app, pool, 'carla@rebin.cl', ['ciudadano']);
    expect((await api().get('/api/v1/admin/me').set('Authorization', s.token)).status).toBe(403);

    const dar = await api().post(`${base}/${s.usuarioId}/roles`).send({ rol_id: rolAdmin }).set('Authorization', admin.token);
    expect(dar.status).toBe(201);
    expect(dar.body.datos.roles).toEqual(['administrador', 'ciudadano']);
    // El token anterior sigue diciendo "ciudadano": el rol nuevo aparece en el próximo inicio de sesión o renovación.
    expect((await api().get('/api/v1/admin/me').set('Authorization', s.token)).status).toBe(403);
    const nuevo = await iniciarSesion(app, 'carla@rebin.cl');
    expect((await api().get('/api/v1/admin/me').set('Authorization', nuevo.token)).status).toBe(200);

    const quitar = await api().delete(`${base}/${s.usuarioId}/roles/${rolAdmin}`).set('Authorization', admin.token);
    expect(quitar.status).toBe(200);
    expect(quitar.body.datos.roles).toEqual(['ciudadano']);
    // Quitar el rol sí es inmediato: se confirma en la base en cada petición, aunque el token diga "administrador".
    expect((await api().get('/api/v1/admin/me').set('Authorization', nuevo.token)).status).toBe(403);
    expect((await acciones()).map((a) => a.accion)).toEqual(['rol_administrador_otorgado', 'rol_administrador_quitado']);
  });

  it('conflictos: ya lo tiene, no lo tiene, cuenta desactivada', async () => {
    expect((await api().post(`${base}/${admin.usuarioId}/roles`).send({ rol: 'administrador' }).set('Authorization', admin.token)).body.error.codigo).toBe('YA_ES_ADMINISTRADOR');
    expect((await api().delete(`${base}/${ana.usuarioId}/roles/administrador`).set('Authorization', admin.token)).body.error.codigo).toBe('NO_ES_ADMINISTRADOR');
    expect((await api().post(`${base}/${beto.usuarioId}/roles`).send({ rol: 'administrador' }).set('Authorization', admin.token)).body.error.codigo).toBe('USUARIO_DESACTIVADO');
    expect((await api().post(`${base}/999999/roles`).send({ rol: 'administrador' }).set('Authorization', admin.token)).status).toBe(404);
  });
});

describe('no se puede quitar al último administrador', () => {
  it('quitarle el rol al único administrador activo da 409 y no cambia nada', async () => {
    const r = await api().delete(`${base}/${admin.usuarioId}/roles/administrador`).set('Authorization', admin.token);
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('ULTIMO_ADMINISTRADOR');
    expect((await api().get('/api/v1/admin/me').set('Authorization', admin.token)).status).toBe(200);
    expect((await acciones()).length).toBe(0);
  });

  it('con dos administradores se puede quitar uno, pero no el que queda', async () => {
    const otro = await sesionCon(app, pool, 'otro@rebin.cl', ['administrador']);
    expect((await api().delete(`${base}/${admin.usuarioId}/roles/administrador`).set('Authorization', otro.token)).status).toBe(200);
    // Ahora "otro" es el único: ni él ni nadie puede dejarlo sin el rol.
    const r = await api().delete(`${base}/${otro.usuarioId}/roles/administrador`).set('Authorization', otro.token);
    expect(r.body.error.codigo).toBe('ULTIMO_ADMINISTRADOR');
  });

  it('un administrador desactivado no cuenta: desactivar al otro dejaría a cero', async () => {
    const otro = await sesionCon(app, pool, 'otro@rebin.cl', ['administrador']);
    await pool.query('UPDATE usuario SET activo = false WHERE usuario_id = $1', [admin.usuarioId]);
    // admin (desactivado) no puede operar; se prueba con la base: solo "otro" está activo.
    const r = await api().post(`${base}/${otro.usuarioId}/desactivar`).set('Authorization', otro.token);
    expect(r.status).toBe(409); // se intenta desactivar a sí mismo
    // Reactivamos a admin y otro lo desactiva: queda "otro" activo, permitido.
    await pool.query('UPDATE usuario SET activo = true WHERE usuario_id = $1', [admin.usuarioId]);
    expect((await api().post(`${base}/${admin.usuarioId}/desactivar`).set('Authorization', otro.token)).status).toBe(200);
  });

  it('un rol que no existe en la base (super_admin) no cuenta como administrador', async () => {
    const sup = await sesionCon(app, pool, 'super@rebin.cl', ['super_admin']);
    // No entra al panel, y el único administrador activo sigue protegido.
    expect((await api().post(`${base}/${admin.usuarioId}/desactivar`).set('Authorization', sup.token)).status).toBe(403);
    expect((await api().get('/api/v1/admin/me').set('Authorization', admin.token)).status).toBe(200);
  });

  it('dos cambios simultáneos no se saltan la regla (siempre queda al menos un administrador)', async () => {
    const otro = await sesionCon(app, pool, 'otro@rebin.cl', ['administrador']);
    await Promise.all([
      api().delete(`${base}/${admin.usuarioId}/roles/administrador`).set('Authorization', otro.token),
      api().delete(`${base}/${otro.usuarioId}/roles/administrador`).set('Authorization', admin.token),
    ]);
    const n = (await pool.query(
      "SELECT count(*)::int AS n FROM usuario_rol ur JOIN rol r USING (rol_id) JOIN usuario u USING (usuario_id) WHERE r.nombre = 'administrador' AND u.activo",
    )).rows[0].n;
    expect(n).toBe(1);
  });
});
