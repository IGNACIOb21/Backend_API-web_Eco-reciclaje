import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../src/lib/errors.js';

const { consulta } = vi.hoisted(() => ({ consulta: vi.fn() }));
vi.mock('../src/db.js', () => ({ pool: { query: consulta } }));

import { crearCategoria, editarCategoria, editarEntidad, estadoCategoria } from '../src/services/catalogos.service.js';
import { listarCategoriasPanel, listarEntidades, listarEntidadesPanel, listarMateriales } from '../src/services/puntos.service.js';

beforeEach(() => consulta.mockReset());

describe('consultas SQL de catálogos', () => {
  it('parametriza los valores al crear y editar, sin interpolar datos del usuario', async () => {
    consulta.mockResolvedValue({ rows: [{ categoria_residuo_id: 4 }] });
    await crearCategoria({ nombre_categoria: "Vidrio'); DROP TABLE usuario; --", codigo: 'vidrio', codigo_color: '#123456' });
    expect(consulta.mock.calls[0]![0]).toContain('VALUES ($1, $2, $3)');
    expect(consulta.mock.calls[0]![0]).not.toContain('DROP TABLE');
    expect(consulta.mock.calls[0]![1][0]).toContain('DROP TABLE');

    consulta.mockReset().mockResolvedValue({ rows: [{ categoria_residuo_id: 4 }] });
    await editarCategoria(4, { icono: null });
    expect(consulta).toHaveBeenCalledWith(expect.stringContaining('icono = $1'), [null, 4]);
    consulta.mockReset().mockResolvedValue({ rows: [{ entidad_administradora_id: 3 }] });
    await editarEntidad(3, { nombre_entidad: 'Entidad nueva' });
    expect(consulta).toHaveBeenCalledWith(expect.stringContaining('nombre_entidad = $1'), ['Entidad nueva', 3]);
  });

  it('traduce un código o nombre duplicado a 409 sin ocultar fallos ajenos', async () => {
    consulta.mockRejectedValueOnce({ code: '23505' }).mockRejectedValueOnce(new Error('sin conexión'));
    await expect(crearCategoria({ codigo: 'vidrio' })).rejects.toMatchObject<Partial<ErrorApi>>({
      status: 409,
      codigo: 'CATALOGO_DUPLICADO',
    });
    await expect(crearCategoria({ codigo: 'vidrio' })).rejects.toThrow('sin conexión');
  });

  it('conserva registros al desactivar, y retorna null si no existen', async () => {
    consulta.mockResolvedValueOnce({ rows: [{ categoria_residuo_id: 4, activo: false }] }).mockResolvedValueOnce({ rows: [] });
    expect(await estadoCategoria(4, false)).toMatchObject({ activo: false });
    expect(consulta.mock.calls[0]![0]).toContain('UPDATE categoria_residuo SET activo = $1');
    expect(consulta.mock.calls[0]![1]).toEqual([false, 4]);
    expect(await estadoCategoria(999, false)).toBeNull();
  });

  it('omite inactivos en listados públicos, pero mantiene todos en el panel', async () => {
    consulta.mockResolvedValue({ rows: [{ total: 0 }], rowCount: 1 });
    await listarMateriales();
    await listarEntidades();
    await listarCategoriasPanel();
    await listarEntidadesPanel(1, 20);
    expect(consulta.mock.calls[0]![0]).toMatch(/FROM categoria_residuo WHERE activo/);
    expect(consulta.mock.calls[1]![0]).toMatch(/FROM entidad_administradora WHERE activo/);
    expect(consulta.mock.calls[2]![0]).toMatch(/icono, activo/);
    expect(consulta.mock.calls[3]![0]).toMatch(/count\(\*\)/);
    expect(consulta.mock.calls[4]![0]).toMatch(/e\.correo_contacto, e\.activo/);
  });
});
