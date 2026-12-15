import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ total: 0 }] }) },
}));
vi.mock('../src/services/sugerencias-admin.service.js', () => ({
  listarSugerencias: vi.fn(), detalleSugerencia: vi.fn(),
  aprobarSugerencia: vi.fn(), rechazarSugerencia: vi.fn(),
}));
import { crearApp } from '../src/app.js';
import * as sugerencias from '../src/services/sugerencias-admin.service.js';

const app = crearApp();
const superAdmin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const adminEntidad = `Bearer ${firmarAcceso(2, ['trabajador'])}`; // un rol sin acceso al panel
const ciudadano = `Bearer ${firmarAcceso(3, ['ciudadano'])}`;
const punto = {
  nombre_punto: 'Punto nuevo', direccion_completa: 'Calle 123', comuna: 'Santiago',
  coordenada_latitud: -33.45, coordenada_longitud: -70.65,
  entidad_administradora_id: 1, materiales: [1],
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sugerencias.listarSugerencias).mockResolvedValue({
    datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 },
  });
  vi.mocked(sugerencias.detalleSugerencia).mockResolvedValue({ sugerencia_punto_id: 1 });
  vi.mocked(sugerencias.aprobarSugerencia).mockResolvedValue({ estado: 'aprobada' });
  vi.mocked(sugerencias.rechazarSugerencia).mockResolvedValue({ estado: 'rechazada' });
});

describe('F4-07: permisos y contrato de sugerencias', () => {
  it('solo permite gestión de plataforma y filtra estados', async () => {
    const ruta = '/api/v1/admin/sugerencias';
    expect((await request(app).get(ruta)).status).toBe(401);
    expect((await request(app).get(ruta).set('Authorization', ciudadano)).status).toBe(403);
    expect((await request(app).get(ruta).set('Authorization', adminEntidad)).status).toBe(403);
    expect(sugerencias.listarSugerencias).not.toHaveBeenCalled();
    expect((await request(app).get(`${ruta}?estado=rechazada&pagina=2`)
      .set('Authorization', superAdmin)).status).toBe(200);
    expect(sugerencias.listarSugerencias).toHaveBeenCalledWith({
      pagina: 2, por_pagina: 20, estado: 'rechazada',
    });
    expect((await request(app).get(`${ruta}?estado=inventado`)
      .set('Authorization', superAdmin)).status).toBe(422);
  });
  it('valida punto y motivo, usa actor autenticado', async () => {
    const ruta = '/api/v1/admin/sugerencias/1';
    expect((await request(app).post(`${ruta}/aprobar`).set('Authorization', superAdmin)
      .send({ ...punto, usuario_id: 3 })).status).toBe(422);
    expect((await request(app).post(`${ruta}/aprobar`).set('Authorization', superAdmin)
      .send({ ...punto, materiales: [] })).status).toBe(422);
    expect((await request(app).post(`${ruta}/aprobar`).set('Authorization', superAdmin)
      .send(punto)).status).toBe(200);
    expect(sugerencias.aprobarSugerencia).toHaveBeenCalledWith(1, punto, 1);
    expect((await request(app).post(`${ruta}/rechazar`).set('Authorization', superAdmin)
      .send({ motivo: ' ' })).status).toBe(422);
    expect((await request(app).post(`${ruta}/rechazar`).set('Authorization', superAdmin)
      .send({ motivo: 'Duplicado' })).status).toBe(200);
    expect(sugerencias.rechazarSugerencia).toHaveBeenCalledWith(1, 'Duplicado', 1);
    expect((await request(app).get(ruta).set('Authorization', superAdmin)).status).toBe(200);
  });
});
