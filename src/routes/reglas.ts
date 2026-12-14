import { Router } from 'express';
import { contextoDe } from '../lib/auditoria.js';
import { noEncontrado } from '../lib/errors.js';
import { limiteAccionesSensibles } from '../middleware/seguridad.js';
import { validarBody, validarId, validarQuery } from '../middleware/validar.js';
import * as reglas from '../services/reglas.service.js';
import { idSchema } from '../validators/puntos.js';
import {
  editarNivelSchema,
  editarReglaSchema,
  filtrosReglasSchema,
  nuevaReglaSchema,
  vistaPreviaSchema,
  type FiltrosReglas,
  type VistaPrevia,
} from '../validators/reglas.js';
import { manejar } from './puntos.js';

/**
 * F3-07: reglas de puntuación y niveles. Se monta dentro de adminRouter, así que todas las rutas
 * ya exigen sesión de administrador (401/403).
 */
export const reglasRouter = Router();

reglasRouter.get(
  '/reglas',
  validarQuery(filtrosReglasSchema),
  manejar(async (_req, res) => {
    res.json(await reglas.listarReglas(res.locals.consulta as FiltrosReglas));
  }),
);

// Antes de /reglas/:id para que "vista-previa" no se lea como un id.
reglasRouter.get(
  '/reglas/vista-previa',
  validarQuery(vistaPreviaSchema),
  manejar(async (_req, res) => {
    res.json({ datos: await reglas.vistaPrevia(res.locals.consulta as VistaPrevia) });
  }),
);

reglasRouter.get(
  '/reglas/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const r = await reglas.buscarRegla(res.locals.id as number);
    if (!r) throw noEncontrado('Regla no encontrada');
    res.json({ datos: r });
  }),
);

reglasRouter.post(
  '/reglas',
  limiteAccionesSensibles,
  validarBody(nuevaReglaSchema),
  manejar(async (req, res) => {
    res.status(201).json({ datos: await reglas.crearRegla(req.body, contextoDe(req)) });
  }),
);

// Si la regla ya empezó y cambian los puntos, responde con la versión NUEVA y versionada: true.
reglasRouter.patch(
  '/reglas/:id',
  limiteAccionesSensibles,
  validarId(idSchema),
  validarBody(editarReglaSchema),
  manejar(async (req, res) => {
    const r = await reglas.editarRegla(res.locals.id as number, req.body, contextoDe(req));
    if (!r) throw noEncontrado('Regla no encontrada');
    res.json({ datos: r.regla, versionada: r.versionada });
  }),
);

for (const accion of ['desactivar', 'reactivar'] as const) {
  reglasRouter.post(
    `/reglas/:id/${accion}`,
    limiteAccionesSensibles,
    validarId(idSchema),
    manejar(async (req, res) => {
      const fn = accion === 'desactivar' ? reglas.desactivarRegla : reglas.reactivarRegla;
      const r = await fn(res.locals.id as number, contextoDe(req));
      if (!r) throw noEncontrado('Regla no encontrada');
      res.json({ datos: r });
    }),
  );
}

reglasRouter.get(
  '/niveles',
  manejar(async (_req, res) => {
    res.json({ datos: await reglas.listarNiveles() });
  }),
);

reglasRouter.patch(
  '/niveles/:id',
  limiteAccionesSensibles,
  validarId(idSchema),
  validarBody(editarNivelSchema),
  manejar(async (req, res) => {
    const n = await reglas.editarNivel(res.locals.id as number, req.body, contextoDe(req));
    if (!n) throw noEncontrado('Nivel no encontrado');
    res.json({ datos: n });
  }),
);
