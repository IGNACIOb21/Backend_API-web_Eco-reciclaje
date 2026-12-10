import { Router } from 'express';
import { requireAuth, requireRol } from '../middleware/auth.js';
import { validarBody, validarId, validarQuery } from '../middleware/validar.js';
import { ROLES_ADMIN } from '../lib/roles.js';
import { noEncontrado } from '../lib/errors.js';
import * as catalogos from '../services/catalogos.service.js';
import { editarCategoriaSchema, editarEntidadSchema, nuevaCategoriaSchema, nuevaEntidadSchema } from '../validators/catalogos.js';
import * as puntos from '../services/puntos.service.js';
import * as puntosAdmin from '../services/puntos-admin.service.js';
import { perfil } from '../services/auth.service.js';
import { editarPuntoSchema, filtrosPuntosSchema, idSchema, paginaPanelSchema, type FiltrosPuntos } from '../validators/puntos.js';
import { cancelarCanjeSchema, editarBeneficioSchema, filtrosCanjesSchema, nuevoBeneficioSchema, paginaBeneficiosSchema, validarCanjeSchema,
  type FiltrosCanjes, type PaginaBeneficios } from '../validators/canjes.js';
import * as canjes from '../services/canjes-admin.service.js';
import { manejar } from './puntos.js';

/** Rutas del panel de administración (carpeta admin/). Todas exigen sesión de administrador. */
export const adminRouter = Router();
adminRouter.use(requireAuth, requireRol(...ROLES_ADMIN));

adminRouter.get('/beneficios', validarQuery(paginaBeneficiosSchema),
  manejar(async (_req, res) => res.json(await canjes.listarBeneficios(res.locals.consulta as PaginaBeneficios))),
);

adminRouter.post('/beneficios', validarBody(nuevoBeneficioSchema),
  manejar(async (req, res) => {
    const beneficio = await canjes.crearBeneficio(req.body, req.auth!.usuarioId);
    res.status(201).json({ datos: beneficio });
  }),
);

adminRouter.patch('/beneficios/:id', validarId(idSchema), validarBody(editarBeneficioSchema),
  manejar(async (req, res) => {
    const beneficio = await canjes.editarBeneficio(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!beneficio) throw noEncontrado('Beneficio no encontrado');
    res.json({ datos: beneficio });
  }),
);

for (const [accion, activo] of [['desactivar', false], ['reactivar', true]] as const) {
  adminRouter.post(`/beneficios/:id/${accion}`, validarId(idSchema),
    manejar(async (req, res) => {
      const beneficio = await canjes.cambiarEstadoBeneficio(res.locals.id as number, activo, req.auth!.usuarioId);
      if (!beneficio) throw noEncontrado('Beneficio no encontrado');
      res.json({ datos: beneficio });
    }),
  );
}

adminRouter.get('/canjes', validarQuery(filtrosCanjesSchema),
  manejar(async (_req, res) => res.json(await canjes.listarCanjes(res.locals.consulta as FiltrosCanjes))),
);

adminRouter.get('/canjes/:id', validarId(idSchema),
  manejar(async (_req, res) => {
    const canje = await canjes.detalleCanje(res.locals.id as number);
    if (!canje) throw noEncontrado('Canje no encontrado');
    res.json({ datos: canje });
  }),
);

adminRouter.post('/canjes/:id/validar', validarId(idSchema), validarBody(validarCanjeSchema),
  manejar(async (req, res) => {
    const canje = await canjes.validarCanje(res.locals.id as number, req.body.codigo, req.auth!.usuarioId);
    if (!canje) throw noEncontrado('Canje no encontrado');
    res.json({ datos: canje });
  }),
);

adminRouter.post('/canjes/:id/cancelar', validarId(idSchema), validarBody(cancelarCanjeSchema),
  manejar(async (req, res) => {
    const canje = await canjes.cancelarCanje(res.locals.id as number, req.body.motivo, req.auth!.usuarioId);
    if (!canje) throw noEncontrado('Canje no encontrado');
    res.json({ datos: canje });
  }),
);

adminRouter.get(
  '/me',
  manejar(async (req, res) => {
    res.json({ administrador: true, usuario: await perfil(req.auth!.usuarioId) });
  }),
);

adminRouter.post('/categorias', validarBody(nuevaCategoriaSchema), manejar(async (req, res) => {
  res.status(201).json({ datos: await catalogos.crearCategoria(req.body) });
}));

adminRouter.patch('/categorias/:id', validarId(idSchema), validarBody(editarCategoriaSchema), manejar(async (req, res) => {
  const datos = await catalogos.editarCategoria(res.locals.id as number, req.body);
  if (!datos) throw noEncontrado('Categoría no encontrada');
  res.json({ datos });
}));

adminRouter.post('/entidades', validarBody(nuevaEntidadSchema), manejar(async (req, res) => {
  res.status(201).json({ datos: await catalogos.crearEntidad(req.body) });
}));

adminRouter.patch('/entidades/:id', validarId(idSchema), validarBody(editarEntidadSchema), manejar(async (req, res) => {
  const datos = await catalogos.editarEntidad(res.locals.id as number, req.body);
  if (!datos) throw noEncontrado('Entidad no encontrada');
  res.json({ datos });
}));

for (const [accion, activo] of [['desactivar', false], ['reactivar', true]] as const) {
  adminRouter.post(`/categorias/:id/${accion}`, validarId(idSchema), manejar(async (_req, res) => {
    const datos = await catalogos.estadoCategoria(res.locals.id as number, activo);
    if (!datos) throw noEncontrado('Categoría no encontrada');
    res.json({ datos });
  }));
  adminRouter.post(`/entidades/:id/${accion}`, validarId(idSchema), manejar(async (_req, res) => {
    const datos = await catalogos.estadoEntidad(res.locals.id as number, activo);
    if (!datos) throw noEncontrado('Entidad no encontrada');
    res.json({ datos });
  }));
}

adminRouter.get(
  '/puntos',
  validarQuery(filtrosPuntosSchema),
  manejar(async (_req, res) => {
    res.json(await puntos.listarPuntosPanel(res.locals.consulta as FiltrosPuntos));
  }),
);

adminRouter.get('/puntos/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const punto = await puntosAdmin.detallePunto(res.locals.id as number);
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);

adminRouter.patch('/puntos/:id',
  validarId(idSchema), validarBody(editarPuntoSchema),
  manejar(async (req, res) => {
    const punto = await puntosAdmin.editarPunto(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);

adminRouter.get('/puntos/:id/qr',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const qr = await puntosAdmin.obtenerQr(res.locals.id as number);
    if (!qr) throw noEncontrado('Punto no encontrado');
    res.set('Cache-Control', 'no-store').json({ datos: qr });
  }),
);

adminRouter.post('/puntos/:id/qr/rotar',
  validarId(idSchema),
  manejar(async (req, res) => {
    const qr = await puntosAdmin.rotarQr(res.locals.id as number, req.auth!.usuarioId);
    if (!qr) throw noEncontrado('Punto no encontrado');
    res.set('Cache-Control', 'no-store').json({ datos: qr });
  }),
);

adminRouter.get(
  '/categorias',
  manejar(async (_req, res) => {
    res.json({ datos: await puntos.listarCategoriasPanel() });
  }),
);

adminRouter.get(
  '/entidades',
  validarQuery(paginaPanelSchema),
  manejar(async (_req, res) => {
    const { pagina, por_pagina } = res.locals.consulta as { pagina: number; por_pagina: number };
    res.json(await puntos.listarEntidadesPanel(pagina, por_pagina));
  }),
);
