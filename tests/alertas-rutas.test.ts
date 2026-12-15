import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ total: 0 }] }) },
}));
vi.mock('../src/services/alertas-admin.service.js', () => ({
  listarReportes: vi.fn(), listarAlertas: vi.fn(), detalleAlerta: vi.fn(),
  crearAlerta: vi.fn(), cambiarAlerta: vi.fn(),
}));
import * as alertas from '../src/services/alertas-admin.service.js';
import { crearApp } from '../src/app.js';

const token = (roles: string[], usuarioId = 1) =>
  `Bearer ${firmarAcceso(usuarioId, roles)}`;
const app = crearApp();
const admin = token(['administrador']);
const ciudadano = token(['ciudadano']);

describe('F3-10: rutas y validación de alertas', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(alertas.listarReportes).mockResolvedValue({ datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 } });
    vi.mocked(alertas.listarAlertas).mockResolvedValue({ datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 } });
    vi.mocked(alertas.detalleAlerta).mockResolvedValue({ ticket_mantenimiento_id: 4 });
    vi.mocked(alertas.crearAlerta).mockResolvedValue({ ticket_mantenimiento_id: 4 } as never);
    vi.mocked(alertas.cambiarAlerta).mockResolvedValue({ ticket_mantenimiento_id: 4 } as never);
  });

  it('protege todas las rutas y no llama al servicio sin permiso', async () => {
    for (const ruta of ['/api/v1/admin/reportes', '/api/v1/admin/alertas',
      '/api/v1/admin/alertas/4']) {
      expect((await request(app).get(ruta)).status).toBe(401);
      expect((await request(app).get(ruta).set('Authorization', ciudadano)).status).toBe(403);
    }
    expect(alertas.listarReportes).not.toHaveBeenCalled();
    expect(alertas.listarAlertas).not.toHaveBeenCalled();
  });

  it('valida filtros y paginación sin aceptar nombres SQL del usuario', async () => {
    expect((await request(app).get('/api/v1/admin/reportes?estado=pendiente&pagina=2')
      .set('Authorization', admin)).status).toBe(200);
    expect(alertas.listarReportes).toHaveBeenCalledWith({ pagina: 2, por_pagina: 20, estado: 'pendiente' });
    expect((await request(app).get('/api/v1/admin/alertas?urgente=true&estado=en_proceso')
      .set('Authorization', admin)).status).toBe(200);
    expect(alertas.listarAlertas).toHaveBeenCalledWith({ pagina: 1, por_pagina: 20,
      urgente: 'true', estado: 'en_proceso' });
    for (const ruta of ['/api/v1/admin/reportes?estado=inventado',
      '/api/v1/admin/reportes?orden=DROP%20TABLE',
      '/api/v1/admin/alertas?por_pagina=101', '/api/v1/admin/alertas?urgente=quizas']) {
      expect((await request(app).get(ruta).set('Authorization', admin)).status).toBe(422);
    }
  });

  it('crea una alerta, exige cuerpo válido y registra el actor autenticado', async () => {
    expect((await request(app).post('/api/v1/admin/reportes/10/alerta')
      .set('Authorization', admin)).status).toBe(201);
    expect(alertas.crearAlerta).toHaveBeenCalledWith(10, 1);
    expect((await request(app).post('/api/v1/admin/alertas/4/asignar')
      .set('Authorization', admin).send({ administrador_id: 2 })).status).toBe(200);
    expect(alertas.cambiarAlerta).toHaveBeenCalledWith(4, 'asignar', 1, 2);
    for (const cuerpo of [{ administrador_id: 0 }, { administrador_id: 2, actor: 42 }, {}]) {
      expect((await request(app).post('/api/v1/admin/alertas/4/asignar')
        .set('Authorization', admin).send(cuerpo)).status).toBe(422);
    }
    expect((await request(app).post('/api/v1/admin/alertas/4/resolver')
      .set('Authorization', admin).send({ nota: '   ' })).status).toBe(422);
    expect((await request(app).post('/api/v1/admin/alertas/4/iniciar')
      .set('Authorization', admin).send({ nota: 'Visita en curso' })).status).toBe(200);
    expect(alertas.cambiarAlerta).toHaveBeenCalledWith(4, 'iniciar', 1, 'Visita en curso');
    expect((await request(app).patch('/api/v1/admin/alertas/4')
      .set('Authorization', admin).send({ notas_mantenimiento: 'Nueva nota' })).status).toBe(200);
    expect((await request(app).get('/api/v1/admin/alertas/4')
      .set('Authorization', admin)).status).toBe(200);
  });
});
