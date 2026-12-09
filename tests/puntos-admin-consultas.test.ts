import { beforeEach, describe, expect, it, vi } from 'vitest';

const { consulta, transaccion } = vi.hoisted(() => ({ consulta: vi.fn(), transaccion: vi.fn() }));
vi.mock('../src/db.js', () => ({
  pool: { query: consulta },
  transaccion: (fn: (c: { query: typeof consulta }) => Promise<unknown>) => transaccion(fn),
}));
import { editarPunto, obtenerQr, rotarQr } from '../src/services/puntos-admin.service.js';

beforeEach(() => {
  consulta.mockReset();
  transaccion.mockReset().mockImplementation((fn) => fn({ query: consulta }));
});

describe('F3-01: consultas y auditoría', () => {
  it('edita punto y materiales dentro de una transacción y registra el actor', async () => {
    const anterior = { punto_reciclaje_id: 2, nombre_punto: 'Antes' };
    const actualizado = { ...anterior, nombre_punto: 'Después' };
    consulta
      .mockResolvedValueOnce({ rows: [anterior], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ cantidad: 2 }] })
      .mockResolvedValueOnce({ rows: [actualizado], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 2 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const resultado = await editarPunto(2, { nombre_punto: 'Después', materiales: [1, 2] }, 17);
    expect(resultado).toMatchObject({ nombre_punto: 'Después', materiales: [1, 2] });
    expect(transaccion).toHaveBeenCalledOnce();
    expect(consulta.mock.calls[2]![0]).toContain('nombre_punto = $1');
    expect(consulta.mock.calls[2]![1]).toEqual(['Después', 2]);
    expect(consulta.mock.calls[3]![0]).toContain('DELETE FROM punto_categoria');
    expect(consulta.mock.calls[5]![1][0]).toBe(17);
  });

  it('no modifica nada si el punto no existe', async () => {
    consulta.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await editarPunto(999, { contacto: 'test' }, 17)).toBeNull();
    expect(consulta).toHaveBeenCalledTimes(1);
  });

  it('rota solo el secreto y nunca lo incluye en la auditoría', async () => {
    const qr = { punto_reciclaje_id: 2, codigo: 'ABC123', secreto: 'secreto123', actualizado_en: new Date() };
    consulta
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [qr], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const respuesta = await rotarQr(2, 17);
    expect(respuesta?.contenido).toContain('rebin://punto/ABC123?s=secreto123&id=2');
    expect(consulta.mock.calls[1]![0]).toContain('ON CONFLICT');
    const auditoria = consulta.mock.calls[2]![1];
    expect(auditoria[0]).toBe(17);
    expect(JSON.stringify(auditoria)).not.toContain('secreto123');
  });

  it('no busca secretos de puntos inexistentes', async () => {
    consulta.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await obtenerQr(999)).toBeNull();
    expect(consulta.mock.calls[0]![1]).toEqual([999]);
  });
});
