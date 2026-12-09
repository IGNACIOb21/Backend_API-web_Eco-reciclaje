import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarAcceso } from '../src/lib/tokens.js';

vi.mock('../src/db.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [{ total: 0 }] }) },
}));
vi.mock('../src/services/canjes-admin.service.js', () => ({
  listarBeneficios: vi.fn(),
  listarCanjes: vi.fn(),
  detalleCanje: vi.fn(),
}));

import { crearApp } from '../src/app.js';
import * as canjes from '../src/services/canjes-admin.service.js';

const app = crearApp();
const admin = `Bearer ${firmarAcceso(1, ['administrador'])}`;
const ciudadano = `Bearer ${firmarAcceso(2, ['ciudadano'])}`;
const pagina = { datos: [], paginacion: { pagina: 1, por_pagina: 20, total: 0 } };

beforeEach(() => vi.clearAllMocks());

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
});
