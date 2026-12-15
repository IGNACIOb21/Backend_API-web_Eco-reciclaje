import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [] }) },
}));
vi.mock('../src/services/servicios-admin.service.js', () => ({
  listarServicios: vi.fn(), detalleServicio: vi.fn(), crearServicio: vi.fn(),
  editarServicio: vi.fn(), cambiarEstado: vi.fn(),
}));
import { crearApp } from '../src/app.js';
import * as servicios from '../src/services/servicios-admin.service.js';

const app = crearApp();
const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const entidad = `Bearer ${firmarAcceso(2, ['ciudadano'])}`; // un rol sin acceso al panel
const datos = { nombre: 'Retiro verde', contacto: 'contacto@verde.cl',
  comunas: ['Santiago'], materiales: ['papel'] };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(servicios.listarServicios).mockResolvedValue({
    datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 },
  });
  vi.mocked(servicios.detalleServicio).mockResolvedValue({ servicio_tercero_id: 1 });
  vi.mocked(servicios.crearServicio).mockResolvedValue({ servicio_tercero_id: 1 });
  vi.mocked(servicios.editarServicio).mockResolvedValue({ servicio_tercero_id: 1 });
  vi.mocked(servicios.cambiarEstado).mockResolvedValue({ servicio_tercero_id: 1 });
});
describe('F3-19: permisos y validación de servicios', () => {
  it('solo permite plataforma y valida datos de alta', async () => {
    const ruta = '/api/v1/admin/servicios';
    expect((await request(app).get(ruta)).status).toBe(401);
    expect((await request(app).get(ruta).set('Authorization', entidad)).status).toBe(403);
    expect(servicios.listarServicios).not.toHaveBeenCalled();
    expect((await request(app).post(ruta).set('Authorization', admin)
      .send({ ...datos, materiales: ['papel', 'PAPEL'] })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', admin).send(datos)).status).toBe(201);
    expect(servicios.crearServicio).toHaveBeenCalledWith({
      ...datos, descripcion: null, horario: null, retira_a_domicilio: false,
    }, 1);
  });
  it('exige motivo de rechazo y usa actor autenticado', async () => {
    const ruta = '/api/v1/admin/servicios/1';
    expect((await request(app).get(ruta).set('Authorization', admin)).status).toBe(200);
    expect((await request(app).post(`${ruta}/rechazar`).set('Authorization', admin)
      .send({ motivo: ' ' })).status).toBe(422);
    expect((await request(app).post(`${ruta}/rechazar`).set('Authorization', admin)
      .send({ motivo: 'Sin respaldo' })).status).toBe(200);
    expect(servicios.cambiarEstado).toHaveBeenCalledWith(1, 'rechazar', 1, 'Sin respaldo');
    expect((await request(app).post(`${ruta}/aprobar`).set('Authorization', admin)).status).toBe(200);
    expect((await request(app).post(`${ruta}/desactivar`).set('Authorization', admin)).status).toBe(200);
    expect((await request(app).post(`${ruta}/reactivar`).set('Authorization', admin)).status).toBe(200);
  });
});
