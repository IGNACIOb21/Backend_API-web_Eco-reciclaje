// F3-08: cola de depósitos dudosos, señales de sospecha, aprobar/rechazar (descuento una sola vez) y lotes.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aplicarMigraciones } from '../scripts/migrar.js';
import { crearCuenta, reiniciarBase, sesionCon } from './ayudas.js';

const { crearApp } = await import('../src/app.js');
const { pool } = await import('../src/db.js');
const { registrarDeposito, saldoDe } = await import('../src/services/depositos.service.js');
const app = crearApp();
const api = () => request(app);
const base = '/api/v1/admin/depositos';

let admin: Awaited<ReturnType<typeof sesionCon>>;
let ana: Awaited<ReturnType<typeof crearCuenta>>;
let plastico: number;
let punto: { id: number; lat: number; lng: number };

const depositar = (extra: Partial<Parameters<typeof registrarDeposito>[0]> = {}) =>
  registrarDeposito({
    usuario_id: ana.usuarioId,
    punto_reciclaje_id: punto.id,
    categoria_residuo_id: plastico,
    cantidad_articulos: 2,
    latitud_captura: punto.lat,
    longitud_captura: punto.lng,
    estado_validacion: 'en_revision',
    ...extra,
  });
const aprobar = (id: number) => api().post(`${base}/${id}/aprobar`).set('Authorization', admin.token);
const rechazar = (id: number, motivo = 'Foto de otro depósito') =>
  api().post(`${base}/${id}/rechazar`).set('Authorization', admin.token).send({ motivo });

beforeAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await aplicarMigraciones(pool, { dev: true });
  plastico = (await pool.query(`SELECT categoria_residuo_id AS id FROM categoria_residuo WHERE codigo = 'plastico'`)).rows[0].id;
  const p = (await pool.query(
    'SELECT punto_reciclaje_id AS id, coordenada_latitud::float8 AS lat, coordenada_longitud::float8 AS lng FROM punto_reciclaje ORDER BY 1 LIMIT 1',
  )).rows[0];
  punto = p;
});

beforeEach(async () => {
  await reiniciarBase(pool);
  await pool.query('TRUNCATE regla_puntuacion RESTART IDENTITY CASCADE');
  await pool.query('INSERT INTO regla_puntuacion (categoria_residuo_id, puntos_unitarios) VALUES ($1, 10)', [plastico]);
  admin = await sesionCon(app, pool, 'admin@rebin.cl', ['administrador', 'ciudadano']);
  ana = await crearCuenta(app, pool, 'ana@rebin.cl', ['ciudadano']);
});

afterAll(async () => {
  await pool.end();
});

describe('cola de revisión', () => {
  it('muestra los que están en revisión, del más antiguo al más nuevo; no los ya revisados', async () => {
    const a = await depositar();
    const b = await depositar({ estado_validacion: 'en_revision' });
    await depositar({ estado_validacion: 'aprobado' });
    await pool.query(`UPDATE reciclaje SET fecha_reciclaje = now() - interval '1 hour' WHERE reciclaje_id = $1`, [b.reciclaje_id]);
    const r = await api().get(base).set('Authorization', admin.token);
    expect(r.status).toBe(200);
    expect(r.body.datos.map((d: { reciclaje_id: number }) => d.reciclaje_id)).toEqual([b.reciclaje_id, a.reciclaje_id]);
    expect(r.body.paginacion.total).toBe(2);
    expect(r.body.datos[0]).not.toHaveProperty('foto_hash');
    expect(r.body.datos[0]).not.toHaveProperty('foto_url');
  });

  it('filtra por estado, usuario, punto y fecha', async () => {
    const beto = await crearCuenta(app, pool, 'beto@rebin.cl', ['ciudadano']);
    await depositar();
    await depositar({ usuario_id: beto.usuarioId });
    const porUsuario = await api().get(base).query({ usuario_id: beto.usuarioId }).set('Authorization', admin.token);
    expect(porUsuario.body.datos).toHaveLength(1);
    const porPunto = await api().get(base).query({ punto_reciclaje_id: punto.id, estado: 'todos' }).set('Authorization', admin.token);
    expect(porPunto.body.datos).toHaveLength(2);
    const futuro = await api().get(base).query({ desde: '2099-01-01' }).set('Authorization', admin.token);
    expect(futuro.body.datos).toHaveLength(0);
    expect((await api().get(base).query({ estado: 'inventado' }).set('Authorization', admin.token)).status).toBe(422);
  });
});

describe('señales de sospecha', () => {
  it('distancia: lejos del punto', async () => {
    const lejos = await depositar({ latitud_captura: punto.lat + 0.01 }); // ~1,1 km
    const cerca = await depositar();
    const r = await api().get(base).query({ estado: 'todos' }).set('Authorization', admin.token);
    const de = (id: number) => r.body.datos.find((d: { reciclaje_id: number }) => d.reciclaje_id === id);
    expect(de(lejos.reciclaje_id).senales).toContain('distancia');
    expect(de(lejos.reciclaje_id).distancia_m).toBeGreaterThan(1000);
    expect(de(cerca.reciclaje_id).senales).not.toContain('distancia');
    expect(de(cerca.reciclaje_id).distancia_m).toBe(0);
  });

  it('foto duplicada y frecuencia alta', async () => {
    const x = await depositar({ foto_hash: 'abc' });
    await depositar({ foto_hash: 'abc' });
    for (let i = 0; i < 10; i++) await depositar({ estado_validacion: 'aprobado' });
    const r = await api().get(`${base}/${x.reciclaje_id}`).set('Authorization', admin.token);
    expect(r.body.datos.senales).toContain('foto_duplicada');
    const ultimo = await depositar();
    const u = await api().get(`${base}/${ultimo.reciclaje_id}`).set('Authorization', admin.token);
    expect(u.body.datos.depositos_24h).toBe(13);
    expect(u.body.datos.senales).toContain('frecuencia');
  });

  it('cantidad atípica: más de 3 veces la mediana de la categoría', async () => {
    for (let i = 0; i < 5; i++) await depositar({ estado_validacion: 'aprobado', cantidad_articulos: 2 });
    const raro = await depositar({ cantidad_articulos: 50 });
    const r = await api().get(`${base}/${raro.reciclaje_id}`).set('Authorization', admin.token);
    expect(r.body.datos.senales).toContain('cantidad_atipica');
    const soloSenales = await api().get(base).query({ con_senales: 'true' }).set('Authorization', admin.token);
    expect(soloSenales.body.datos.map((d: { reciclaje_id: number }) => d.reciclaje_id)).toEqual([raro.reciclaje_id]);
  });

  it('el detalle trae la foto (URL) y el historial del usuario', async () => {
    const d = await depositar({ foto_url: 'https://ejemplo.cl/foto.jpg' });
    const sinFirmar = await depositar({ foto_url: 'depositos/ana/1.jpg' }); // ruta de Storage: sin clave de servicio no se firma
    const r = await api().get(`${base}/${d.reciclaje_id}`).set('Authorization', admin.token);
    expect(r.body.datos.foto_url_firmada).toBe('https://ejemplo.cl/foto.jpg');
    expect(r.body.datos.historial_usuario.resumen).toMatchObject({ total: 2, por_revisar: 2, saldo_puntos: 40 });
    expect((await api().get(`${base}/${sinFirmar.reciclaje_id}`).set('Authorization', admin.token)).body.datos.foto_url_firmada).toBeNull();
    expect((await api().get(`${base}/99999`).set('Authorization', admin.token)).status).toBe(404);
  });
});

describe('aprobar y rechazar', () => {
  it('aprobar un depósito ya acreditado no cambia el saldo y registra quién revisó', async () => {
    const d = await depositar();
    expect(await saldoDe(pool, ana.usuarioId)).toBe(20);
    const r = await aprobar(d.reciclaje_id);
    expect(r.status).toBe(200);
    expect(r.body.datos).toMatchObject({ estado_validacion: 'aprobado', ajuste_puntos: 0, saldo_usuario: 20 });
    const fila = (await pool.query('SELECT revisado_por, revisado_en FROM reciclaje WHERE reciclaje_id = $1', [d.reciclaje_id])).rows[0];
    expect(fila.revisado_por).toBe(admin.usuarioId);
    expect(fila.revisado_en).toBeInstanceOf(Date);
  });

  it('aprobar un depósito que no se había acreditado le suma sus puntos', async () => {
    const d = await depositar();
    await pool.query(`DELETE FROM movimiento_punto WHERE id_referencia = $1`, [d.reciclaje_id]);
    const r = await aprobar(d.reciclaje_id);
    expect(r.body.datos).toMatchObject({ ajuste_puntos: 20, saldo_usuario: 20 });
  });

  it('rechazar descuenta los puntos UNA sola vez y guarda el motivo y el revisor', async () => {
    const d = await depositar();
    const r = await rechazar(d.reciclaje_id);
    expect(r.body.datos).toMatchObject({ estado_validacion: 'rechazado', ajuste_puntos: -20, saldo_usuario: 0 });
    expect((await rechazar(d.reciclaje_id)).status).toBe(409);
    expect((await aprobar(d.reciclaje_id)).body.error.codigo).toBe('DEPOSITO_YA_REVISADO');
    expect(await saldoDe(pool, ana.usuarioId)).toBe(0);
    const fila = (await pool.query('SELECT motivo_rechazo, revisado_por FROM reciclaje WHERE reciclaje_id = $1', [d.reciclaje_id])).rows[0];
    expect(fila).toEqual({ motivo_rechazo: 'Foto de otro depósito', revisado_por: admin.usuarioId });
    const a = (await pool.query(`SELECT accion, usuario_id, antes, despues FROM auditoria WHERE tabla = 'reciclaje'`)).rows;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ accion: 'deposito_rechazado', usuario_id: admin.usuarioId, antes: { estado_validacion: 'en_revision' } });
  });

  it('dos revisores rechazando a la vez: se descuenta una sola vez', async () => {
    const d = await depositar();
    const respuestas = await Promise.all([rechazar(d.reciclaje_id), rechazar(d.reciclaje_id), aprobar(d.reciclaje_id)]);
    expect(respuestas.filter((r) => r.status === 200)).toHaveLength(1);
    expect(respuestas.filter((r) => r.status === 409)).toHaveLength(2);
    const reversos = (await pool.query(`SELECT count(*)::int AS n FROM movimiento_punto WHERE tipo_movimiento = 'reciclaje_personal' AND cantidad_puntos < 0`)).rows[0].n;
    expect(reversos).toBeLessThanOrEqual(1);
    expect([0, 20]).toContain(await saldoDe(pool, ana.usuarioId));
  });

  it('rechazar exige motivo; 404 si no existe', async () => {
    const d = await depositar();
    expect((await api().post(`${base}/${d.reciclaje_id}/rechazar`).set('Authorization', admin.token).send({})).status).toBe(422);
    expect((await rechazar(99999)).status).toBe(404);
    expect((await aprobar(99999)).status).toBe(404);
  });
});

describe('lotes e historial', () => {
  it('rechaza varios de una vez y reporta los que fallan sin detener el resto', async () => {
    const a = await depositar();
    const b = await depositar();
    const ya = await depositar({ estado_validacion: 'aprobado' });
    const r = await api()
      .post(`${base}/lote`)
      .set('Authorization', admin.token)
      .send({ ids: [a.reciclaje_id, b.reciclaje_id, ya.reciclaje_id, 99999], accion: 'rechazar', motivo: 'Patrón de fraude' });
    expect(r.status).toBe(200);
    expect(r.body.datos).toMatchObject({ procesados: 2, con_error: 2 });
    expect(r.body.datos.resultados.map((x: { error?: string }) => x.error ?? 'ok')).toEqual(['ok', 'ok', 'DEPOSITO_YA_REVISADO', 'NO_ENCONTRADO']);
    expect(await saldoDe(pool, ana.usuarioId)).toBe(20); // solo queda el aprobado
  });

  it('el lote de rechazo exige motivo', async () => {
    const a = await depositar();
    expect((await api().post(`${base}/lote`).set('Authorization', admin.token).send({ ids: [a.reciclaje_id], accion: 'rechazar' })).status).toBe(422);
  });

  it('historial del usuario con resumen y saldo', async () => {
    const a = await depositar();
    await depositar();
    await rechazar(a.reciclaje_id).expect(200);
    const r = await api().get(`/api/v1/admin/usuarios/${ana.usuarioId}/depositos`).set('Authorization', admin.token);
    expect(r.body.resumen).toMatchObject({ total: 2, rechazados: 1, por_revisar: 1, saldo_puntos: 20 });
    expect(r.body.datos).toHaveLength(2);
    expect((await api().get('/api/v1/admin/usuarios/99999/depositos').set('Authorization', admin.token)).status).toBe(404);
  });
});
