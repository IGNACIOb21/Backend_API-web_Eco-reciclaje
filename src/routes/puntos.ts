import { Router, type RequestHandler } from 'express';
import { noEncontrado } from '../lib/errors.js';
import { contextoDe } from '../lib/auditoria.js';
import { requireAuth, requerirAdministrador } from '../middleware/auth.js';
import { limiteAccionesSensibles } from '../middleware/seguridad.js';
import { validarBody, validarId, validarQuery } from '../middleware/validar.js';
import * as puntos from '../services/puntos.service.js';
import { idSchema, nuevoPuntoSchema, paginaPublicaSchema } from '../validators/puntos.js';
import * as moderacion from '../services/moderacion.service.js';
import { alertarComentarioSchema } from '../validators/moderacion.js';

/** Envuelve un handler async para que sus errores lleguen al manejador central. */
export const manejar =
  (fn: (...a: Parameters<RequestHandler>) => Promise<unknown>): RequestHandler =>
  (req, res, next) =>
    void fn(req, res, next).catch(next);

// 401 sin sesión, 403 sin rol de administrador, 429 si la cuenta hace demasiadas acciones sensibles seguidas.
const soloAdmin = [requireAuth, requerirAdministrador, limiteAccionesSensibles];

export const puntosRouter = Router();

// Usuarios del JWT propio: una alerta por autor y comentario, nunca autoalertas.
puntosRouter.post('/calificaciones/:id/alertar', requireAuth,
  validarId(idSchema), validarBody(alertarComentarioSchema),
  manejar(async (req, res) => {
    const alerta = await moderacion.alertarComentario(res.locals.id as number,
      req.auth!.usuarioId, req.body.motivo);
    if (!alerta) throw noEncontrado('Calificación no encontrada');
    res.status(201).json({ datos: alerta });
  }));

// ---------- Consultas públicas (app móvil y web) ----------

puntosRouter.get(
  '/puntos',
  validarQuery(paginaPublicaSchema),
  manejar(async (_req, res) => {
    const { pagina, limite } = res.locals.consulta as { pagina: number; limite: number };
    res.json({ datos: await puntos.listarPuntos(pagina, limite), paginacion: { pagina, limite } });
  }),
);

puntosRouter.get(
  '/puntos/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const punto = await puntos.buscarPunto(res.locals.id as number);
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);

puntosRouter.get(
  '/puntos/:id/materiales',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const materiales = await puntos.materialesDelPunto(res.locals.id as number);
    if (!materiales) throw noEncontrado('Punto no encontrado');
    res.json({ datos: materiales });
  }),
);

puntosRouter.get(
  '/materiales',
  manejar(async (_req, res) => {
    res.json({ datos: await puntos.listarMateriales() });
  }),
);

puntosRouter.get(
  '/entidades',
  manejar(async (_req, res) => {
    res.json({ datos: await puntos.listarEntidades() });
  }),
);

// ---------- Escrituras: requieren sesión de administrador ----------

puntosRouter.post(
  '/puntos',
  ...soloAdmin,
  validarBody(nuevoPuntoSchema),
  manejar(async (req, res) => {
    res.status(201).json({ datos: await puntos.crearPunto(req.body, contextoDe(req)) });
  }),
);

puntosRouter.post(
  '/puntos/:id/desactivar',
  ...soloAdmin,
  validarId(idSchema),
  manejar(async (req, res) => {
    const punto = await puntos.desactivarPunto(res.locals.id as number, contextoDe(req));
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);

puntosRouter.post(
  '/puntos/:id/reactivar',
  ...soloAdmin,
  validarId(idSchema),
  manejar(async (req, res) => {
    const punto = await puntos.reactivarPunto(res.locals.id as number, contextoDe(req));
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);
