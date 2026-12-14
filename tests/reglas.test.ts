// F3-07: reglas de puntuación (sin traslapes, solo afectan a depósitos futuros) y niveles.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { crearCuenta, reiniciarBase, sesionCon } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const { registrarDeposito } = await import('../src/services/depositos.service.js');
const app = crearApp();
const api = () => request(app);
const base = '/api/v1/admin/reglas';

let admin: Awaited<ReturnType<typeof sesionCon>>;
let plastico: number;
let vidrio: number;
let entidad: number;
let otraEntidad: number;
let punto: number;
let hoy: string;

const dia = (desplazamiento: number) => {
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + desplazamiento);
  return d.toISOString().slice(0, 10);
};
const crear = (cuerpo: object) => api().post(base).set('Authorization', admin.token).send(cuerpo);
const editar = (id: number, cuerpo: object) => api().patch(`${base}/${id}`).set('Authorization', admin.token).send(cuerpo);

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
  hoy = (await pool.query(`SELECT to_char((now() AT TIME ZONE 'America/Santiago')::date, 'YYYY-MM-DD') AS h`)).rows[0].h;
  plastico = (await pool.query(`SELECT categoria_residuo_id AS id FROM categoria_residuo WHERE codigo = 'plastico'`)).rows[0].id;
  vidrio = (await pool.query(`SELECT categoria_residuo_id AS id FROM categoria_residuo WHERE codigo = 'vidrio'`)).rows[0].id;
  entidad = (await pool.query('SELECT min(entidad_administradora_id) AS id FROM entidad_administradora')).rows[0].id;
  otraEntidad = (await pool.query(`INSERT INTO entidad_administradora (nombre_entidad) VALUES ('Otra entidad') RETURNING entidad_administradora_id AS id`)).rows[0].id;
  punto = (await pool.query('SELECT min(punto_reciclaje_id) AS id FROM punto_reciclaje WHERE entidad_administradora_id = $1', [entidad])).rows[0].id;
});

beforeEach(async () => {
  await reiniciarBase(pool);
  await pool.query('TRUNCATE regla_puntuacion RESTART IDENTITY CASCADE');
  admin = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador', 'ciudadano']);
});

afterAll(async () => {
  await pool.end();
});

describe('crear y listar reglas', () => {
  it('crea una regla general (sin entidad) que empieza hoy y la deja en auditoría', async () => {
    const r = await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 });
    expect(r.status).toBe(201);
    expect(r.body.datos).toMatchObject({ categoria_residuo_id: plastico, entidad_administradora_id: null, puntos_unitarios: 10, fecha_inicio_vigencia: hoy, vigente: true, activa: true });
    const a = (await pool.query('SELECT accion, usuario_id, despues FROM auditoria')).rows;
    expect(a).toEqual([expect.objectContaining({ accion: 'regla_creada', usuario_id: admin.usuarioId })]);
    const lista = await api().get(base).set('Authorization', admin.token);
    expect(lista.body.datos).toHaveLength(1);
    expect(lista.body.paginacion.total).toBe(1);
  });

  it('valida puntos (> 0, enteros), fechas y referencias', async () => {
    expect((await crear({ categoria_residuo_id: plastico, puntos_unitarios: 0 })).status).toBe(422);
    expect((await crear({ categoria_residuo_id: plastico, puntos_unitarios: 1.5 })).status).toBe(422);
    expect((await crear({ categoria_residuo_id: plastico, puntos_unitarios: 5, fecha_inicio_vigencia: '2026-02-30' })).status).toBe(422);
    expect((await crear({ categoria_residuo_id: plastico, puntos_unitarios: 5, fecha_inicio_vigencia: dia(5), fecha_fin_vigencia: dia(2) })).status).toBe(422);
    expect((await crear({ categoria_residuo_id: 99999, puntos_unitarios: 5 })).body.error.codigo).toBe('REFERENCIA_INVALIDA');
    expect((await crear({ categoria_residuo_id: plastico, puntos_unitarios: 5, extra: 1 })).status).toBe(422);
  });

  it('no deja crear reglas que empiecen en el pasado (cambiarían depósitos ya hechos)', async () => {
    const r = await crear({ categoria_residuo_id: plastico, puntos_unitarios: 5, fecha_inicio_vigencia: dia(-1) });
    expect(r.status).toBe(422);
    expect(r.body.error.codigo).toBe('VIGENCIA_EN_EL_PASADO');
  });
});

describe('vigencia sin traslapes', () => {
  it('rechaza (409) otra regla activa de la misma categoría y entidad con fechas que se cruzan', async () => {
    await crear({ categoria_residuo_id: plastico, entidad_administradora_id: entidad, puntos_unitarios: 10, fecha_fin_vigencia: dia(30) }).expect(201);
    const r = await crear({ categoria_residuo_id: plastico, entidad_administradora_id: entidad, puntos_unitarios: 12, fecha_inicio_vigencia: dia(30) });
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('REGLA_TRASLAPADA');
    expect(r.body.error.detalles.traslapa_con).toEqual(['1']);
  });

  it('una regla sin fecha de término bloquea cualquier regla posterior', async () => {
    await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 }).expect(201);
    expect((await crear({ categoria_residuo_id: plastico, puntos_unitarios: 12, fecha_inicio_vigencia: dia(400) })).status).toBe(409);
  });

  it('se permiten reglas seguidas, de otra entidad, de otra categoría, o general + de entidad', async () => {
    await crear({ categoria_residuo_id: plastico, entidad_administradora_id: entidad, puntos_unitarios: 10, fecha_fin_vigencia: dia(9) }).expect(201);
    await crear({ categoria_residuo_id: plastico, entidad_administradora_id: entidad, puntos_unitarios: 12, fecha_inicio_vigencia: dia(10) }).expect(201);
    await crear({ categoria_residuo_id: plastico, entidad_administradora_id: otraEntidad, puntos_unitarios: 8 }).expect(201);
    await crear({ categoria_residuo_id: vidrio, entidad_administradora_id: entidad, puntos_unitarios: 3 }).expect(201);
    await crear({ categoria_residuo_id: plastico, puntos_unitarios: 4 }).expect(201);
  });

  it('una regla desactivada no bloquea, pero no se puede reactivar si ya hay otra en esas fechas', async () => {
    const a = (await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 })).body.datos.regla_puntuacion_id;
    await api().post(`${base}/${a}/desactivar`).set('Authorization', admin.token).expect(200);
    await crear({ categoria_residuo_id: plastico, puntos_unitarios: 11 }).expect(201);
    const r = await api().post(`${base}/${a}/reactivar`).set('Authorization', admin.token);
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('REGLA_TRASLAPADA');
  });

  it('desactivar dos veces da 409; reactivar vuelve a dejarla activa', async () => {
    const a = (await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 })).body.datos.regla_puntuacion_id;
    await api().post(`${base}/${a}/desactivar`).set('Authorization', admin.token).expect(200);
    expect((await api().post(`${base}/${a}/desactivar`).set('Authorization', admin.token)).status).toBe(409);
    const r = await api().post(`${base}/${a}/reactivar`).set('Authorization', admin.token);
    expect(r.body.datos.activa).toBe(true);
    expect((await api().post(`${base}/99999/reactivar`).set('Authorization', admin.token)).status).toBe(404);
  });

  it('dos creaciones a la vez que se traslapan: solo una queda', async () => {
    const [x, y] = await Promise.all([
      crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 }),
      crear({ categoria_residuo_id: plastico, puntos_unitarios: 20 }),
    ]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
  });
});

describe('cambiar una regla afecta solo a depósitos futuros', () => {
  it('los depósitos ya hechos conservan sus puntos; los nuevos usan la regla nueva', async () => {
    const regla = (await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 })).body.datos.regla_puntuacion_id;
    const ana = await crearCuenta(app, pool, 'ana@rebin.cl', ['ciudadano']);
    const antes = await registrarDeposito({ usuario_id: ana.usuarioId, punto_reciclaje_id: punto, categoria_residuo_id: plastico, cantidad_articulos: 3 });
    expect(antes.puntos_obtenidos).toBe(30);

    const r = await editar(regla, { puntos_unitarios: 20 });
    expect(r.status).toBe(200);
    expect(r.body.versionada).toBe(true);
    expect(r.body.datos).toMatchObject({ puntos_unitarios: 20, reemplaza_a: regla, fecha_inicio_vigencia: hoy });

    const despues = await registrarDeposito({ usuario_id: ana.usuarioId, punto_reciclaje_id: punto, categoria_residuo_id: plastico, cantidad_articulos: 3 });
    expect(despues.puntos_obtenidos).toBe(60);
    const viejo = (await pool.query('SELECT puntos_obtenidos, regla_puntuacion_id FROM reciclaje WHERE reciclaje_id = $1', [antes.reciclaje_id])).rows[0];
    expect(viejo).toEqual({ puntos_obtenidos: 30, regla_puntuacion_id: regla });

    // La regla anterior queda en el historial (desactivada porque empezó hoy) y se auditan las dos.
    const anterior = (await api().get(`${base}/${regla}`).set('Authorization', admin.token)).body.datos;
    expect(anterior.activa).toBe(false);
    expect(anterior.depositos).toBe(1);
    const acciones = (await pool.query('SELECT accion FROM auditoria ORDER BY auditoria_id')).rows.map((x) => x.accion);
    expect(acciones).toEqual(['regla_creada', 'regla_cerrada', 'regla_creada']);
  });

  it('si la regla empezó antes de hoy, la anterior queda vigente hasta ayer', async () => {
    const { rows } = await pool.query(
      `INSERT INTO regla_puntuacion (categoria_residuo_id, puntos_unitarios, fecha_inicio_vigencia) VALUES ($1, 10, $2) RETURNING regla_puntuacion_id`,
      [plastico, dia(-10)],
    );
    const r = await editar(rows[0].regla_puntuacion_id, { puntos_unitarios: 15 });
    expect(r.body.versionada).toBe(true);
    const anterior = (await api().get(`${base}/${rows[0].regla_puntuacion_id}`).set('Authorization', admin.token)).body.datos;
    expect(anterior).toMatchObject({ activa: true, fecha_fin_vigencia: dia(-1), vigente: false });
  });

  it('una regla que todavía no empieza se edita directamente', async () => {
    const id = (await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10, fecha_inicio_vigencia: dia(5) })).body.datos.regla_puntuacion_id;
    const r = await editar(id, { puntos_unitarios: 12, fecha_inicio_vigencia: dia(6) });
    expect(r.body).toMatchObject({ versionada: false, datos: { regla_puntuacion_id: id, puntos_unitarios: 12, fecha_inicio_vigencia: dia(6) } });
    const a = (await pool.query(`SELECT antes, despues FROM auditoria WHERE accion = 'regla_editada'`)).rows[0];
    expect(a.antes.puntos_unitarios).toBe(10);
    expect(a.despues.puntos_unitarios).toBe(12);
  });

  it('a una regla en curso se le puede poner término, pero no en el pasado', async () => {
    const id = (await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 })).body.datos.regla_puntuacion_id;
    expect((await editar(id, { fecha_fin_vigencia: dia(-1) })).status).toBe(422);
    const r = await editar(id, { fecha_fin_vigencia: dia(20) });
    expect(r.body).toMatchObject({ versionada: false, datos: { fecha_fin_vigencia: dia(20) } });
  });

  it('no se edita una regla desactivada ni una que no existe', async () => {
    const id = (await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 })).body.datos.regla_puntuacion_id;
    await api().post(`${base}/${id}/desactivar`).set('Authorization', admin.token).expect(200);
    expect((await editar(id, { puntos_unitarios: 3 })).body.error.codigo).toBe('REGLA_INACTIVA');
    expect((await editar(99999, { puntos_unitarios: 3 })).status).toBe(404);
    expect((await editar(id, {})).status).toBe(422);
  });
});

describe('vista previa', () => {
  it('usa la regla de la entidad si existe; si no, la general', async () => {
    await crear({ categoria_residuo_id: plastico, puntos_unitarios: 10 }).expect(201);
    await crear({ categoria_residuo_id: plastico, entidad_administradora_id: entidad, puntos_unitarios: 25 }).expect(201);
    const propia = await api().get(`${base}/vista-previa`).query({ categoria_residuo_id: plastico, entidad_administradora_id: entidad, cantidad: 2 }).set('Authorization', admin.token);
    expect(propia.body.datos).toMatchObject({ puntos: 50, usa_regla_general: false, fecha: hoy });
    const general = await api().get(`${base}/vista-previa`).query({ categoria_residuo_id: plastico, entidad_administradora_id: otraEntidad }).set('Authorization', admin.token);
    expect(general.body.datos).toMatchObject({ puntos: 10, usa_regla_general: true });
  });

  it('sin regla vigente da 0 puntos; con fecha futura usa la regla de ese día', async () => {
    const sin = await api().get(`${base}/vista-previa`).query({ categoria_residuo_id: vidrio }).set('Authorization', admin.token);
    expect(sin.body.datos).toMatchObject({ puntos: 0, regla: null });
    await crear({ categoria_residuo_id: vidrio, puntos_unitarios: 7, fecha_inicio_vigencia: dia(3) }).expect(201);
    const futura = await api().get(`${base}/vista-previa`).query({ categoria_residuo_id: vidrio, fecha: dia(3) }).set('Authorization', admin.token);
    expect(futura.body.datos.puntos).toBe(7);
  });
});

describe('niveles', () => {
  it('lista los 5 niveles ordenados por puntos', async () => {
    const r = await api().get('/api/v1/admin/niveles').set('Authorization', admin.token);
    expect(r.body.datos).toHaveLength(5);
    expect(r.body.datos.map((n: { puntos_minimos: number }) => n.puntos_minimos)).toEqual([0, 200, 600, 1500, 3000]);
  });

  it('edita un nivel y queda en auditoría con antes y después', async () => {
    const id = (await pool.query('SELECT nivel_id FROM nivel WHERE puntos_minimos = 200')).rows[0].nivel_id;
    const r = await api().patch(`/api/v1/admin/niveles/${id}`).set('Authorization', admin.token).send({ puntos_minimos: 250, descripcion: 'Nuevo' });
    expect(r.body.datos).toMatchObject({ puntos_minimos: 250, descripcion: 'Nuevo' });
    const a = (await pool.query(`SELECT antes, despues FROM auditoria WHERE accion = 'nivel_editado'`)).rows[0];
    expect(a.antes.puntos_minimos).toBe(200);
    expect(a.despues.puntos_minimos).toBe(250);
    await api().patch(`/api/v1/admin/niveles/${id}`).set('Authorization', admin.token).send({ puntos_minimos: 200 }).expect(200);
  });

  it('no deja dos niveles con los mismos puntos ni sacar al primero de 0', async () => {
    const [primero, segundo] = (await pool.query('SELECT nivel_id FROM nivel ORDER BY puntos_minimos LIMIT 2')).rows.map((x) => x.nivel_id);
    expect((await api().patch(`/api/v1/admin/niveles/${segundo}`).set('Authorization', admin.token).send({ puntos_minimos: 600 })).status).toBe(409);
    expect((await api().patch(`/api/v1/admin/niveles/${primero}`).set('Authorization', admin.token).send({ puntos_minimos: 10 })).status).toBe(422);
    expect((await api().patch('/api/v1/admin/niveles/99999').set('Authorization', admin.token).send({ nombre: 'X' })).status).toBe(404);
  });
});
