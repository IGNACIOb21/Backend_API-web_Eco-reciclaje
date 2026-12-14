import { Router } from 'express';
import { requireAuth, requerirAdministrador } from '../middleware/auth.js';
import { limiteAccionesSensibles } from '../middleware/seguridad.js';
import { validarBody, validarId, validarQuery } from '../middleware/validar.js';
import { contextoDe } from '../lib/auditoria.js';
import { ErrorApi, noEncontrado } from '../lib/errors.js';
import { pool } from '../db.js';
import * as usuarios from '../services/usuarios.service.js';
import { darRolSchema, filtrosUsuariosSchema, ROL_GESTIONABLE, type FiltrosUsuarios } from '../validators/usuarios.js';
import * as puntos from '../services/puntos.service.js';
import { perfil } from '../services/auth.service.js';
import { filtrosPuntosSchema, idSchema, paginaPanelSchema, type FiltrosPuntos } from '../validators/puntos.js';
import { manejar } from './puntos.js';
import { depositosRouter } from './depositos.js';
import { estadisticasRouter } from './estadisticas.js';
import { reglasRouter } from './reglas.js';

/** Rutas del panel de administración (carpeta admin/). Todas exigen sesión de administrador. */
export const adminRouter = Router();
adminRouter.use(requireAuth, requerirAdministrador);

// Módulos del panel (heredan la protección de arriba): reglas y niveles (F3-07), depósitos (F3-08), estadísticas (F3-18).
adminRouter.use(reglasRouter);
adminRouter.use(depositosRouter);
adminRouter.use(estadisticasRouter);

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

// ---------- Usuarios y administradores (F3-12) ----------

adminRouter.get(
  '/usuarios',
  validarQuery(filtrosUsuariosSchema),
  manejar(async (_req, res) => {
    res.json(await usuarios.listarUsuarios(res.locals.consulta as FiltrosUsuarios));
  }),
);

adminRouter.get(
  '/usuarios/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const u = await usuarios.detalleUsuario(res.locals.id as number);
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.json({ datos: u });
  }),
);

/** 404 si el rol no existe y 422 si no es uno de los que se gestionan desde el panel. */
async function exigirRolGestionable(rol: number | string) {
  const r = await pool.query<{ nombre: string }>(
    typeof rol === 'number' ? 'SELECT nombre FROM rol WHERE rol_id = $1' : 'SELECT nombre FROM rol WHERE nombre = $1',
    [rol],
  );
  if (!r.rows[0]) throw noEncontrado('Rol no encontrado');
  if (r.rows[0].nombre !== ROL_GESTIONABLE) {
    throw new ErrorApi(422, 'ROL_NO_GESTIONABLE', `Desde el panel solo se da o se quita el rol "${ROL_GESTIONABLE}"`);
  }
}

// Cambios: con límite por usuario y registro en auditoría.
const cambio =
  (accion: (id: number, ctx: ReturnType<typeof contextoDe>) => Promise<unknown>) =>
  manejar(async (req, res) => {
    const u = await accion(res.locals.id as number, contextoDe(req));
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.json({ datos: u });
  });

adminRouter.post('/usuarios/:id/desactivar', limiteAccionesSensibles, validarId(idSchema), cambio(usuarios.desactivarUsuario));
adminRouter.post('/usuarios/:id/activar', limiteAccionesSensibles, validarId(idSchema), cambio(usuarios.activarUsuario));

// Roles: solo se gestiona "administrador". usuario_rol no tiene id propio: la asignación se identifica por
// (usuario, rol), así que el último tramo de la ruta es el rol (su número rol_id, o su nombre).
adminRouter.post(
  '/usuarios/:id/roles',
  limiteAccionesSensibles,
  validarId(idSchema),
  validarBody(darRolSchema),
  manejar(async (req, res) => {
    const { rol, rol_id } = req.body as { rol?: string; rol_id?: number };
    await exigirRolGestionable(rol_id ?? rol!);
    const u = await usuarios.darAdministrador(res.locals.id as number, contextoDe(req));
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.status(201).json({ datos: u });
  }),
);

adminRouter.delete(
  '/usuarios/:id/roles/:rol',
  limiteAccionesSensibles,
  validarId(idSchema),
  manejar(async (req, res) => {
    const rol = String(req.params.rol);
    await exigirRolGestionable(/^\d{1,9}$/.test(rol) ? Number(rol) : rol);
    const u = await usuarios.quitarAdministrador(res.locals.id as number, contextoDe(req));
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.json({ datos: u });
  }),
);
