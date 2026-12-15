import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [] }) },
}));
vi.mock('../src/services/gamificacion-admin.service.js', () => ({
  listarMisiones: vi.fn(), crearMision: vi.fn(), editarMision: vi.fn(),
  listarMetas: vi.fn(), guardarMeta: vi.fn(),
  listarFamilias: vi.fn(), crearFamilia: vi.fn(), editarFamilia: vi.fn(),
  crearNivel: vi.fn(), editarNivel: vi.fn(),
  listarConfig: vi.fn(), cambiarConfig: vi.fn(),
}));
import { crearApp } from '../src/app.js';
import * as gamificacion from '../src/services/gamificacion-admin.service.js';

const app = crearApp();
const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const entidad = `Bearer ${firmarAcceso(2, ['ciudadano'])}`; // un rol sin acceso al panel
const mision = { codigo: 'semana_verde', titulo: 'Semana verde',
  metrica: 'escaneos', meta: 3, puntos: 15 };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(gamificacion.listarMisiones).mockResolvedValue([]);
  vi.mocked(gamificacion.listarMetas).mockResolvedValue([]);
  vi.mocked(gamificacion.crearMision).mockResolvedValue({ mision_id: 1 });
  vi.mocked(gamificacion.editarMision).mockResolvedValue({ mision_id: 1 });
  vi.mocked(gamificacion.guardarMeta).mockResolvedValue({ comuna: 'Santiago' });
  vi.mocked(gamificacion.listarFamilias).mockResolvedValue([]);
  vi.mocked(gamificacion.crearFamilia).mockResolvedValue([]);
  vi.mocked(gamificacion.editarFamilia).mockResolvedValue([]);
  vi.mocked(gamificacion.crearNivel).mockResolvedValue({ logro_id: 1 });
  vi.mocked(gamificacion.editarNivel).mockResolvedValue({ logro_id: 1 });
  vi.mocked(gamificacion.listarConfig).mockResolvedValue([]);
  vi.mocked(gamificacion.cambiarConfig).mockResolvedValue({ clave: 'max_misiones_semana', valor: 5 });
});

describe('F3-13: contrato provisional de misiones y metas', () => {
  it('requiere plataforma y valida creación de misión', async () => {
    const ruta = '/api/v1/admin/gamificacion/misiones';
    expect((await request(app).get(ruta)).status).toBe(401);
    expect((await request(app).get(ruta).set('Authorization', entidad)).status).toBe(403);
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ ...mision, meta: 0 })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send(mision)).status).toBe(201);
    expect(gamificacion.crearMision).toHaveBeenCalledWith({
      ...mision, detalle: null, bonus: 0, activa: true,
    }, 1);
    expect((await request(app).patch(`${ruta}/1`).set('Authorization', admin)
      .send({ activa: false })).status).toBe(200);
    expect(gamificacion.editarMision).toHaveBeenCalledWith(1, { activa: false }, 1);
  });
  it('restringe mes al primer día y separa alta de edición de meta', async () => {
    const ruta = '/api/v1/admin/gamificacion/metas';
    expect((await request(app).get(`${ruta}?mes=2027-01-02`)
      .set('Authorization', admin)).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ comuna: 'Santiago', mes: '2027-01-01', objetivo: 100 })).status).toBe(201);
    expect((await request(app).patch(ruta).set('Authorization', admin)
      .send({ comuna: 'Santiago', mes: '2027-01-01', objetivo: 120 })).status).toBe(200);
    expect(gamificacion.guardarMeta).toHaveBeenLastCalledWith(
      { comuna: 'Santiago', mes: '2027-01-01', objetivo: 120 }, 1, true);
  });
  it('valida familia y niveles, rechaza más de cinco o metas no crecientes', async () => {
    const ruta = '/api/v1/admin/gamificacion/logros';
    const familia = { codigo: 'explorador', nombre: 'Explorador', descripcion: null,
      metrica: 'reciclajes', niveles: [
        { umbral_logro: 1, puntos_recompensa: 10 },
        { umbral_logro: 5, puntos_recompensa: 20 },
      ] };
    expect((await request(app).get(ruta).set('Authorization', entidad)).status).toBe(403);
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ ...familia, niveles: [...familia.niveles].reverse() })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ ...familia, niveles: Array(6).fill(familia.niveles[0]) })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin).send(familia)).status).toBe(201);
    expect((await request(app).post(`${ruta}/explorador/niveles`).set('Authorization', admin)
      .send({ umbral_logro: 10, puntos_recompensa: 30 })).status).toBe(201);
    expect((await request(app).patch(`${ruta}/explorador/niveles/1`).set('Authorization', admin)
      .send({ umbral_logro: 2 })).status).toBe(200);
    expect((await request(app).patch(`${ruta}/EXPLORADOR`).set('Authorization', admin)
      .send({ nombre: 'Reciclador' })).status).toBe(422);
  });
  it('solo plataforma cambia ajustes tipados, sin claves ni campos extras', async () => {
    const ruta = '/api/v1/admin/gamificacion/config';
    expect((await request(app).get(ruta).set('Authorization', entidad)).status).toBe(403);
    expect((await request(app).get(ruta).set('Authorization', admin)).status).toBe(200);
    expect((await request(app).patch(`${ruta}/no_existe`).set('Authorization', admin)
      .send({ valor: 5 })).status).toBe(422);
    expect((await request(app).patch(`${ruta}/max_misiones_semana`).set('Authorization', admin)
      .send({ valor: 51 })).status).toBe(422);
    expect((await request(app).patch(`${ruta}/bonus_misiones_habilitado`).set('Authorization', admin)
      .send({ valor: 'false' })).status).toBe(422);
    expect((await request(app).patch(`${ruta}/max_misiones_semana`).set('Authorization', admin)
      .send({ valor: 5, usuario_id: 2 })).status).toBe(422);
    expect((await request(app).patch(`${ruta}/max_misiones_semana`).set('Authorization', admin)
      .send({ valor: 5 })).status).toBe(200);
    expect(gamificacion.cambiarConfig).toHaveBeenCalledWith('max_misiones_semana', 5, 1);
  });
});
