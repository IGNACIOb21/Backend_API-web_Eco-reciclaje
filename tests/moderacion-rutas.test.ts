import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ total: 0 }] }) },
}));
vi.mock('../src/services/moderacion.service.js', () => ({
  listarModeracion: vi.fn(), moderarComentario: vi.fn(), alertarComentario: vi.fn(),
}));
import { crearApp } from '../src/app.js';
import * as moderacion from '../src/services/moderacion.service.js';

const app = crearApp();
const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const ciudadano = `Bearer ${firmarAcceso(2, ['ciudadano'])}`;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(moderacion.listarModeracion).mockResolvedValue({
    datos: [], conteos: { pendientes: 0, mantenidos: 0, ocultos: 0 },
    paginacion: { pagina: 1, por_pagina: 20, total: 0 },
  });
  vi.mocked(moderacion.moderarComentario).mockResolvedValue({ calificacion_punto_id: 10 } as never);
  vi.mocked(moderacion.alertarComentario).mockResolvedValue({ alerta_calificacion_id: 7 });
});

describe('F3-11: rutas de moderación', () => {
  it('filtra estados válidos y bloquea a ciudadanos en el panel', async () => {
    expect((await request(app).get('/api/v1/admin/moderacion').set('Authorization', admin)).status).toBe(200);
    expect(moderacion.listarModeracion).toHaveBeenCalledWith({
      pagina: 1, por_pagina: 20, estado: 'pendiente',
    });
    expect((await request(app).get('/api/v1/admin/moderacion?estado=oculto&pagina=2')
      .set('Authorization', admin)).status).toBe(200);
    expect(moderacion.listarModeracion).toHaveBeenLastCalledWith({
      pagina: 2, por_pagina: 20, estado: 'oculto',
    });
    for (const url of ['/api/v1/admin/moderacion?estado=inventado',
      '/api/v1/admin/moderacion?por_pagina=101', '/api/v1/admin/moderacion?orden=alertas']) {
      expect((await request(app).get(url).set('Authorization', admin)).status).toBe(422);
    }
    expect((await request(app).get('/api/v1/admin/moderacion').set('Authorization', ciudadano)).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/moderacion')).status).toBe(401);
  });

  it('exige motivo al ocultar y toma el actor solo del JWT', async () => {
    for (const cuerpo of [{}, { motivo: ' ' }, { motivo: 'Prueba', moderado_por: 4 },
      { motivo: 'x'.repeat(51) }]) {
      expect((await request(app).post('/api/v1/admin/moderacion/10/ocultar')
        .set('Authorization', admin).send(cuerpo)).status).toBe(422);
    }
    expect(moderacion.moderarComentario).not.toHaveBeenCalled();
    expect((await request(app).post('/api/v1/admin/moderacion/10/ocultar')
      .set('Authorization', ciudadano).send({ motivo: 'Spam' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/moderacion/10/ocultar')
      .set('Authorization', admin).send({ motivo: ' Spam ' })).status).toBe(200);
    expect(moderacion.moderarComentario).toHaveBeenCalledWith(10, 'ocultar', 1, 'Spam');
    expect((await request(app).post('/api/v1/admin/moderacion/10/mantener')
      .set('Authorization', admin)).status).toBe(200);
    expect(moderacion.moderarComentario).toHaveBeenLastCalledWith(10, 'mantener', 1);
  });

  it('solo permite alertar a usuarios autenticados con motivo validado', async () => {
    const ruta = '/api/v1/calificaciones/10/alertar';
    expect((await request(app).post(ruta).send({ motivo: 'Ofensivo' })).status).toBe(401);
    expect((await request(app).post(ruta).set('Authorization', ciudadano)
      .send({ motivo: '' })).status).toBe(422);
    expect((await request(app).post(ruta).set('Authorization', ciudadano)
      .send({ motivo: ' Ofensivo ' })).status).toBe(201);
    expect(moderacion.alertarComentario).toHaveBeenCalledWith(10, 2, 'Ofensivo');
  });
});
