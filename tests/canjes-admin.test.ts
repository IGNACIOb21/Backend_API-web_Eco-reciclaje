import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';
import { ErrorApi } from '../src/lib/errors.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ total: 0 }] }) },
}));
vi.mock('../src/services/canjes-admin.service.js', () => ({
  listarBeneficios: vi.fn(),
  listarCanjes: vi.fn(),
  detalleCanje: vi.fn(),
  crearBeneficio: vi.fn(),
  editarBeneficio: vi.fn(),
  cambiarEstadoBeneficio: vi.fn(),
  validarCanje: vi.fn(),
  cancelarCanje: vi.fn(),
}));

import { crearApp } from '../src/app.js';
import * as canjes from '../src/services/canjes-admin.service.js';

const app = crearApp();
const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const ciudadano = `Bearer ${firmarAcceso(2, ['ciudadano'])}`;
const pagina = { datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(canjes.validarCanje).mockReset();
  vi.mocked(canjes.cancelarCanje).mockReset();
});

describe('F3-09: consultas de beneficios y canjes', () => {
  it('pagina beneficios y filtra canjes por estado validado', async () => {
    vi.mocked(canjes.listarBeneficios).mockResolvedValue(pagina);
    vi.mocked(canjes.listarCanjes).mockResolvedValue(pagina);
    expect((await request(app).get('/api/v1/admin/beneficios').set('Authorization', admin)).status).toBe(200);
    expect(canjes.listarBeneficios).toHaveBeenCalledWith({ pagina: 1, por_pagina: 20 });
    expect((await request(app).get('/api/v1/admin/canjes?estado=pendiente').set('Authorization', admin)).status).toBe(200);
    expect(canjes.listarCanjes).toHaveBeenCalledWith({ pagina: 1, por_pagina: 20, estado: 'pendiente' });
  });

  it('no consulta servicios con filtros inválidos o sin permiso', async () => {
    expect((await request(app).get('/api/v1/admin/canjes?estado=desconocido').set('Authorization', admin)).status).toBe(422);
    expect((await request(app).get('/api/v1/admin/beneficios?por_pagina=999').set('Authorization', admin)).status).toBe(422);
    expect((await request(app).get('/api/v1/admin/canjes').set('Authorization', ciudadano)).status).toBe(403);
    expect(canjes.listarCanjes).not.toHaveBeenCalled();
  });

  it('entrega el detalle o un 404 sin filtrar errores internos', async () => {
    vi.mocked(canjes.detalleCanje).mockResolvedValueOnce({ canjeo_id: 8, estado_canje: 'pendiente' })
      .mockResolvedValueOnce(null);
    const detalle = await request(app).get('/api/v1/admin/canjes/8').set('Authorization', admin);
    expect(detalle.status).toBe(200);
    expect(detalle.body.datos.canjeo_id).toBe(8);
    expect((await request(app).get('/api/v1/admin/canjes/9').set('Authorization', admin)).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/canjes/nope').set('Authorization', admin)).status).toBe(422);
  });

  it('crea, edita y cambia el estado con el actor autenticado', async () => {
    const datos = { nombre_beneficio: 'Entrada', descripcion: null, costo_puntos: 100,
      cantidad_disponible: 20, entidad_administradora_id: 1 };
    vi.mocked(canjes.crearBeneficio).mockResolvedValue({ canjeo_beneficio_id: 4, ...datos });
    vi.mocked(canjes.editarBeneficio).mockResolvedValue({ canjeo_beneficio_id: 4, ...datos, costo_puntos: 120 });
    vi.mocked(canjes.cambiarEstadoBeneficio).mockResolvedValue({ canjeo_beneficio_id: 4, activo: false });
    expect((await request(app).post('/api/v1/admin/beneficios').set('Authorization', admin).send(datos)).status).toBe(201);
    expect(canjes.crearBeneficio).toHaveBeenCalledWith({
      ...datos, imagen_url: null, vigencia_inicio: null, vigencia_fin: null,
    }, 1);
    expect((await request(app).patch('/api/v1/admin/beneficios/4').set('Authorization', admin)
      .send({ costo_puntos: 120 })).status).toBe(200);
    expect(canjes.editarBeneficio).toHaveBeenCalledWith(4, { costo_puntos: 120 }, 1);
    expect((await request(app).post('/api/v1/admin/beneficios/4/desactivar').set('Authorization', admin)).status).toBe(200);
    expect(canjes.cambiarEstadoBeneficio).toHaveBeenCalledWith(4, false, 1);
  });

  it('rechaza escrituras vacías, stock negativo y ciudadanos', async () => {
    expect((await request(app).patch('/api/v1/admin/beneficios/4').set('Authorization', admin).send({})).status).toBe(422);
    expect((await request(app).post('/api/v1/admin/beneficios').set('Authorization', admin)
      .send({ nombre_beneficio: 'X', costo_puntos: 1, cantidad_disponible: -1,
        descripcion: null, entidad_administradora_id: 1 })).status).toBe(422);
    expect((await request(app).post('/api/v1/admin/beneficios/4/desactivar')
      .set('Authorization', ciudadano)).status).toBe(403);
    expect(canjes.cambiarEstadoBeneficio).not.toHaveBeenCalled();
  });

  it('acepta imagen y fechas con zona horaria sin completar los demás campos del PATCH', async () => {
    vi.mocked(canjes.editarBeneficio).mockResolvedValue({ canjeo_beneficio_id: 4 });
    const datos = {
      imagen_url: 'https://example.com/beneficio.png',
      vigencia_inicio: '2026-12-01T09:00:00-03:00',
      vigencia_fin: '2026-12-31T23:59:59-03:00',
    };
    expect((await request(app).patch('/api/v1/admin/beneficios/4')
      .set('Authorization', admin).send(datos)).status).toBe(200);
    expect(canjes.editarBeneficio).toHaveBeenCalledWith(4, datos, 1);
    const limpiar = { imagen_url: null, vigencia_fin: null };
    expect((await request(app).patch('/api/v1/admin/beneficios/4')
      .set('Authorization', admin).send(limpiar)).status).toBe(200);
    expect(canjes.editarBeneficio).toHaveBeenLastCalledWith(4, limpiar, 1);
  });

  it('rechaza URLs no HTTP, fechas inválidas, sin zona horaria y rangos invertidos', async () => {
    for (const datos of [
      { imagen_url: 'javascript:alert(1)' },
      { imagen_url: 'file:///imagen.png' },
      { imagen_url: 'https://' },
      { vigencia_inicio: '2026-12-15T10:00:00' },
      { vigencia_fin: '2026-02-30T10:00:00Z' },
      { vigencia_inicio: '2026-12-15T10:00:00Z', vigencia_fin: '2026-12-15T09:59:59Z' },
    ]) {
      expect((await request(app).patch('/api/v1/admin/beneficios/4')
        .set('Authorization', admin).send(datos)).status).toBe(422);
    }
    expect(canjes.editarBeneficio).not.toHaveBeenCalled();
  });

  it('normaliza código y motivo y obtiene el actor exclusivamente del JWT', async () => {
    vi.mocked(canjes.validarCanje).mockResolvedValue(null);
    vi.mocked(canjes.cancelarCanje).mockResolvedValue(null);
    expect((await request(app).post('/api/v1/admin/canjes/8/validar').set('Authorization', admin)
      .send({ codigo: ' abc12345 ' })).status).toBe(404);
    expect(canjes.validarCanje).toHaveBeenCalledWith(8, 'ABC12345', 1);
    expect((await request(app).post('/api/v1/admin/canjes/8/cancelar').set('Authorization', admin)
      .send({ motivo: ' Sin disponibilidad ' })).status).toBe(404);
    expect(canjes.cancelarCanje).toHaveBeenCalledWith(8, 'Sin disponibilidad', 1);
  });

  it('exige código y motivo, rechaza actor y monto enviados por el cliente', async () => {
    for (const [accion, cuerpo] of [
      ['validar', { codigo: ' ' }],
      ['validar', { codigo: 'A'.repeat(13) }],
      ['validar', { codigo: 'ABC12345', actor: 999 }],
      ['cancelar', { motivo: ' ' }],
      ['cancelar', { motivo: 'X'.repeat(1001) }],
      ['cancelar', { motivo: 'Sin stock', puntos_devueltos: 9000 }],
    ] as const) {
      expect((await request(app).post(`/api/v1/admin/canjes/8/${accion}`)
        .set('Authorization', admin).send(cuerpo)).status).toBe(422);
    }
    expect(canjes.validarCanje).not.toHaveBeenCalled();
    expect(canjes.cancelarCanje).not.toHaveBeenCalled();
  });

  it('protege entrega/cancelación y comunica los conflictos de transición', async () => {
    for (const accion of ['validar', 'cancelar']) {
      expect((await request(app).post(`/api/v1/admin/canjes/8/${accion}`)).status).toBe(401);
      expect((await request(app).post(`/api/v1/admin/canjes/8/${accion}`)
        .set('Authorization', ciudadano)).status).toBe(403);
    }
    expect(canjes.validarCanje).not.toHaveBeenCalled();
    expect(canjes.cancelarCanje).not.toHaveBeenCalled();
    vi.mocked(canjes.cancelarCanje).mockRejectedValue(new ErrorApi(409, 'CANJE_NO_CANCELABLE', 'Ya finalizado'));
    const r = await request(app).post('/api/v1/admin/canjes/8/cancelar')
      .set('Authorization', admin).send({ motivo: 'Sin stock' });
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('CANJE_NO_CANCELABLE');
  });
});
