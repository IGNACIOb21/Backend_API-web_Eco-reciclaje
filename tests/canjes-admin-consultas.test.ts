import { beforeEach, describe, expect, it, vi } from 'vitest';

const consultas = vi.hoisted(() => ({
  query: vi.fn(),
  cliente: vi.fn(),
}));
vi.mock('../src/db.js', () => ({
  pool: { query: consultas.query },
  transaccion: (fn: (c: { query: typeof consultas.cliente }) => Promise<unknown>) =>
    fn({ query: consultas.cliente }),
}));

import { cambiarEstadoBeneficio, crearBeneficio, editarBeneficio, listarCanjes } from '../src/services/canjes-admin.service.js';

beforeEach(() => {
  consultas.query.mockReset();
  consultas.cliente.mockReset();
});

describe('F3-09: consultas y auditoría', () => {
  it('limita el estado y pagina con parámetros SQL', async () => {
    consultas.query.mockResolvedValueOnce({ rows: [{ total: 2 }] })
      .mockResolvedValueOnce({ rows: [{ canjeo_id: 9 }] });
    const r = await listarCanjes({ estado: 'pendiente', pagina: 2, por_pagina: 10 });
    expect(r.paginacion).toEqual({ pagina: 2, por_pagina: 10, total: 2 });
    expect(consultas.query.mock.calls[1]![1]).toEqual(['pendiente', 10, 10]);
  });

  it('crea y audita el beneficio en la misma transacción', async () => {
    consultas.cliente.mockResolvedValueOnce({ rowCount: 1, rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [{ canjeo_beneficio_id: 7, nombre_beneficio: 'Entrada' }] })
      .mockResolvedValueOnce({ rows: [] });
    const datos = { nombre_beneficio: 'Entrada', descripcion: null, costo_puntos: 100,
      cantidad_disponible: 5, entidad_administradora_id: 2,
      imagen_url: null, vigencia_inicio: null, vigencia_fin: null };
    const r = await crearBeneficio(datos, 3);
    expect(r.canjeo_beneficio_id).toBe(7);
    expect(consultas.cliente.mock.calls[1]![1]).toEqual(['Entrada', null, 100, 5, 2, null, null, null]);
    expect(consultas.cliente.mock.calls[2]![1][0]).toBe(3);
  });

  it('no edita un beneficio inexistente ni escribe auditoría', async () => {
    consultas.cliente.mockResolvedValueOnce({ rows: [] });
    expect(await editarBeneficio(88, { costo_puntos: 12 }, 3)).toBeNull();
    expect(consultas.cliente).toHaveBeenCalledTimes(1);
  });

  it('rechaza desactivar dos veces sin generar otra auditoría', async () => {
    consultas.cliente.mockResolvedValueOnce({ rows: [{ canjeo_beneficio_id: 4, activo: false }] });
    await expect(cambiarEstadoBeneficio(4, false, 3)).rejects.toMatchObject({
      status: 409, codigo: 'ESTADO_SIN_CAMBIOS',
    });
    expect(consultas.cliente).toHaveBeenCalledTimes(1);
  });
});
