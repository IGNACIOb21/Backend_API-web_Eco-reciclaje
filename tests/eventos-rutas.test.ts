import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [] }) },
}));
vi.mock('../src/services/eventos-admin.service.js', () => ({
  listarEventos: vi.fn(), detalleEvento: vi.fn(), crearEvento: vi.fn(),
  editarEvento: vi.fn(), eliminarEvento: vi.fn(),
}));
import { crearApp } from '../src/app.js';
import * as eventos from '../src/services/eventos-admin.service.js';

const app = crearApp();
const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const entidad = `Bearer ${firmarAcceso(2, ['ciudadano'])}`; // un rol sin acceso al panel
const datos = {
  entidad_administradora_id: 1, punto_reciclaje_id: 1, nombre_evento: 'Jornada verde',
  fecha_inicio: '2027-02-01T12:00:00Z', fecha_fin: '2027-02-01T15:00:00Z',
  cupos: 20, puntos_bonificacion: 10, lugar: 'Plaza central',
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(eventos.listarEventos).mockResolvedValue({
    datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 },
  });
  vi.mocked(eventos.detalleEvento).mockResolvedValue({ evento_reciclaje_id: 1 });
  vi.mocked(eventos.crearEvento).mockResolvedValue({ evento_reciclaje_id: 1 });
  vi.mocked(eventos.editarEvento).mockResolvedValue({ evento_reciclaje_id: 1 });
  vi.mocked(eventos.eliminarEvento).mockResolvedValue({ evento_reciclaje_id: 1 });
});
describe('F3-16: permisos y validación de eventos', () => {
  it('no consulta para otros roles; valida fechas y aforo', async () => {
    const ruta = '/api/v1/admin/eventos';
    expect((await request(app).get(ruta)).status).toBe(401);
    expect((await request(app).get(ruta).set('Authorization', entidad)).status).toBe(403);
    expect(eventos.listarEventos).not.toHaveBeenCalled();
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ ...datos, cupos: 0 })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ ...datos, fecha_fin: '2027-01-01T00:00:00Z' })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin).send(datos)).status).toBe(201);
    expect(eventos.crearEvento).toHaveBeenCalledWith({
      ...datos, descripcion: null,
      fecha_inicio: '2027-02-01T12:00:00.000Z', fecha_fin: '2027-02-01T15:00:00.000Z',
    }, 1);
  });
  it('valida edición, detalle y eliminación', async () => {
    const ruta = '/api/v1/admin/eventos/1';
    expect((await request(app).get(ruta).set('Authorization', admin)).status).toBe(200);
    expect((await request(app).patch(ruta).set('Authorization', admin)
      .send({ fecha_inicio: 'no-es-fecha' })).status).toBe(422);
    expect((await request(app).patch(ruta).set('Authorization', admin)
      .send({ cupos: 30 })).status).toBe(200);
    expect(eventos.editarEvento).toHaveBeenCalledWith(1, { cupos: 30 }, 1);
    expect((await request(app).delete(ruta).set('Authorization', admin)).status).toBe(200);
  });
});
