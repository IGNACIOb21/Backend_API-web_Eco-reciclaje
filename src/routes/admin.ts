import { Router } from 'express';
import { requireAuth, requireRol } from '../middleware/auth.js';
import { validarQuery } from '../middleware/validar.js';
import { ROLES_ADMIN } from '../lib/roles.js';
import * as puntos from '../services/puntos.service.js';
import { perfil } from '../services/auth.service.js';
import { filtrosPuntosSchema, paginaPanelSchema, type FiltrosPuntos } from '../validators/puntos.js';
import { manejar } from './puntos.js';

/** Rutas del panel de administración (carpeta admin/). Todas exigen sesión de administrador. */
export const adminRouter = Router();
adminRouter.use(requireAuth, requireRol(...ROLES_ADMIN));

adminRouter.get(
  '/me',
  manejar(async (req, res) => {
    res.json({ administrador: true, usuario: await perfil(req.auth!.usuarioId) });
  }),
);

adminRouter.get(
  '/puntos',
  validarQuery(filtrosPuntosSchema),
  manejar(async (_req, res) => {
    res.json(await puntos.listarPuntosPanel(res.locals.consulta as FiltrosPuntos));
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
