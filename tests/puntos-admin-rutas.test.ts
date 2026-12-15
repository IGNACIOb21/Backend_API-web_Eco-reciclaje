import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../src/lib/errors.js';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ activo: true }] }) },
}));
vi.mock('../src/services/puntos-admin.service.js', () => ({
  detallePunto: vi.fn(),
  editarPunto: vi.fn(),
  obtenerQr: vi.fn(),
  rotarQr: vi.fn(),
}));
import * as puntosAdmin from '../src/services/puntos-admin.service.js';
import { adminRouter } from '../src/routes/admin.js';

const app = express();
app.use(express.json());
app.use('/api/v1/admin', adminRouter);
const errores: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ErrorApi) {
    res.status(err.status).json({ error: { codigo: err.codigo } });
    return;
  }
  res.status(500).json({ error: { codigo: 'ERROR_INTERNO' } });
};
app.use(errores);

const admin = `Bearer ${firmarAcceso(17, ['administrador'])}`;
const ciudadano = `Bearer ${firmarAcceso(18, ['ciudadano'])}`;
const qr = { codigo: 'A12345678901', contenido: 'rebin://punto/A12345678901?s=abc&id=2', actualizado_en: new Date('2026-12-09') };
beforeEach(() => vi.clearAllMocks());

describe('F3-01: rutas de edición y QR', () => {
  it('lee el detalle sin exponer el secreto QR', async () => {
    vi.mocked(puntosAdmin.detallePunto).mockResolvedValue({
      punto_reciclaje_id: 2, nombre_punto: 'Punto Plaza', materiales: [1, 2], horario: { lunes: '9 a 18' },
    });
    const r = await request(app).get('/api/v1/admin/puntos/2').set('Authorization', admin);
    expect(r.status).toBe(200);
    expect(r.body.datos.materiales).toEqual([1, 2]);
    expect(JSON.stringify(r.body)).not.toContain('secreto');
    expect((await request(app).get('/api/v1/admin/puntos/2').set('Authorization', ciudadano)).status).toBe(403);
  });
  it('no permite leer ni rotar secretos sin permiso', async () => {
    for (const metodo of ['get', 'post'] as const) {
      const ruta = metodo === 'get' ? '/api/v1/admin/puntos/2/qr' : '/api/v1/admin/puntos/2/qr/rotar';
      expect((await request(app)[metodo](ruta)).status).toBe(401);
      expect((await request(app)[metodo](ruta).set('Authorization', ciudadano)).status).toBe(403);
    }
    expect(puntosAdmin.obtenerQr).not.toHaveBeenCalled();
    expect(puntosAdmin.rotarQr).not.toHaveBeenCalled();
  });

  it('edita horario, contacto y categorías con el actor del token', async () => {
    vi.mocked(puntosAdmin.editarPunto).mockResolvedValue({ punto_reciclaje_id: 2 });
    const datos = { horario: { lunes: '9:00-18:00' }, contacto: 'contacto@rebin.cl', materiales: [1, 2] };
    const r = await request(app).patch('/api/v1/admin/puntos/2').set('Authorization', admin).send(datos);
    expect(r.status).toBe(200);
    expect(puntosAdmin.editarPunto).toHaveBeenCalledWith(2, datos, 17);
  });

  it('rechaza cuerpos vacíos, coordenadas inválidas e ids inválidos', async () => {
    for (const datos of [{}, { coordenada_latitud: 91 }, { materiales: [1, 1] }, { horario: [] }]) {
      expect((await request(app).patch('/api/v1/admin/puntos/2').set('Authorization', admin).send(datos)).status).toBe(422);
    }
    expect((await request(app).get('/api/v1/admin/puntos/1e2/qr').set('Authorization', admin)).status).toBe(422);
    expect(puntosAdmin.editarPunto).not.toHaveBeenCalled();
  });

  it('entrega el QR solo al administrador y prohíbe almacenarlo en caché', async () => {
    vi.mocked(puntosAdmin.obtenerQr).mockResolvedValue(qr);
    vi.mocked(puntosAdmin.rotarQr).mockResolvedValue(qr);
    const lectura = await request(app).get('/api/v1/admin/puntos/2/qr').set('Authorization', admin);
    expect(lectura.status).toBe(200);
    expect(lectura.headers['cache-control']).toBe('no-store');
    expect(lectura.body.datos.contenido).toBe(qr.contenido);
    const rotacion = await request(app).post('/api/v1/admin/puntos/2/qr/rotar').set('Authorization', admin);
    expect(rotacion.status).toBe(200);
    expect(rotacion.headers['cache-control']).toBe('no-store');
    expect(puntosAdmin.rotarQr).toHaveBeenCalledWith(2, 17);
  });

  it('responde 404 si el punto no existe', async () => {
    vi.mocked(puntosAdmin.obtenerQr).mockResolvedValue(null);
    vi.mocked(puntosAdmin.editarPunto).mockResolvedValue(null);
    expect((await request(app).get('/api/v1/admin/puntos/999/qr').set('Authorization', admin)).status).toBe(404);
    expect((await request(app).patch('/api/v1/admin/puntos/999').set('Authorization', admin).send({ contacto: 'x' })).status).toBe(404);
  });
});
