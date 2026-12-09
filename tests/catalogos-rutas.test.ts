import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../src/lib/errors.js';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ activo: true }] }) },
}));
vi.mock('../src/services/catalogos.service.js', () => ({
  crearCategoria: vi.fn(),
  editarCategoria: vi.fn(),
  crearEntidad: vi.fn(),
  editarEntidad: vi.fn(),
  estadoCategoria: vi.fn(),
  estadoEntidad: vi.fn(),
}));

import * as catalogos from '../src/services/catalogos.service.js';
import { adminRouter } from '../src/routes/admin.js';

const app = express();
app.use(express.json());
app.use('/api/v1/admin', adminRouter);
const errores: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ErrorApi) {
    res.status(err.status).json({ error: { codigo: err.codigo, mensaje: err.message } });
    return;
  }
  res.status(500).json({ error: 'error de prueba' });
};
app.use(errores);

const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const ciudadano = `Bearer ${firmarAcceso(2, ['ciudadano'])}`;
const categoria = { nombre_categoria: 'Vidrio', codigo: 'vidrio', codigo_color: '#123456' };

beforeEach(() => vi.clearAllMocks());

describe('rutas de administración de catálogos', () => {
  it('exige una sesión de administrador', async () => {
    expect((await request(app).post('/api/v1/admin/categorias').send(categoria)).status).toBe(401);
    expect((await request(app).post('/api/v1/admin/categorias').set('Authorization', ciudadano).send(categoria)).status).toBe(403);
    expect(catalogos.crearCategoria).not.toHaveBeenCalled();
  });

  it('crea una categoría y rechaza un color inválido', async () => {
    vi.mocked(catalogos.crearCategoria).mockResolvedValue({ categoria_residuo_id: 1, ...categoria });
    const respuesta = await request(app).post('/api/v1/admin/categorias').set('Authorization', admin).send(categoria);
    expect(respuesta.status).toBe(201);
    expect(respuesta.body.datos.categoria_residuo_id).toBe(1);
    expect((await request(app).post('/api/v1/admin/categorias').set('Authorization', admin).send({ ...categoria, codigo_color: 'rojo' })).status).toBe(422);
    expect(catalogos.crearCategoria).toHaveBeenCalledTimes(1);
  });

  it('traduce una categoría duplicada a conflicto sin devolver un error interno', async () => {
    vi.mocked(catalogos.crearCategoria).mockRejectedValueOnce(new ErrorApi(409, 'CATALOGO_DUPLICADO', 'Ya existe una categoría con ese código o nombre'));
    const respuesta = await request(app).post('/api/v1/admin/categorias').set('Authorization', admin).send(categoria);
    expect(respuesta.status).toBe(409);
    expect(respuesta.body.error.codigo).toBe('CATALOGO_DUPLICADO');
  });

  it('edita categorías y devuelve 404 si no existen', async () => {
    vi.mocked(catalogos.editarCategoria).mockResolvedValueOnce({ categoria_residuo_id: 1 }).mockResolvedValueOnce(null);
    expect((await request(app).patch('/api/v1/admin/categorias/1').set('Authorization', admin).send({ icono: 'hoja' })).status).toBe(200);
    expect((await request(app).patch('/api/v1/admin/categorias/2').set('Authorization', admin).send({ icono: 'hoja' })).status).toBe(404);
    expect((await request(app).patch('/api/v1/admin/categorias/no-es-id').set('Authorization', admin).send({ icono: 'hoja' })).status).toBe(422);
  });

  it('crea y edita entidades', async () => {
    vi.mocked(catalogos.crearEntidad).mockResolvedValue({ entidad_administradora_id: 3 });
    vi.mocked(catalogos.editarEntidad).mockResolvedValue({ entidad_administradora_id: 3 });
    expect((await request(app).post('/api/v1/admin/entidades').set('Authorization', admin).send({ nombre_entidad: 'Municipio', tipo_entidad: 'municipalidad' })).status).toBe(201);
    expect((await request(app).patch('/api/v1/admin/entidades/3').set('Authorization', admin).send({ nombre_entidad: 'Municipio nuevo' })).status).toBe(200);
    expect((await request(app).patch('/api/v1/admin/entidades/3').set('Authorization', admin).send({})).status).toBe(422);
  });

  it('desactiva y reactiva sin borrar; requiere autorización', async () => {
    vi.mocked(catalogos.estadoCategoria).mockResolvedValue({ categoria_residuo_id: 1, activo: false });
    vi.mocked(catalogos.estadoEntidad).mockResolvedValue({ entidad_administradora_id: 2, activo: true });
    expect((await request(app).post('/api/v1/admin/categorias/1/desactivar').set('Authorization', ciudadano)).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/categorias/1/desactivar').set('Authorization', admin)).status).toBe(200);
    expect(catalogos.estadoCategoria).toHaveBeenCalledWith(1, false);
    expect((await request(app).post('/api/v1/admin/entidades/2/reactivar').set('Authorization', admin)).status).toBe(200);
    expect(catalogos.estadoEntidad).toHaveBeenCalledWith(2, true);
  });
});
