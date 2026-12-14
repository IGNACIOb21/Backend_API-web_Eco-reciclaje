import { Router } from 'express';
import { contextoDe } from '../lib/auditoria.js';
import { noEncontrado } from '../lib/errors.js';
import { limiteAccionesSensibles } from '../middleware/seguridad.js';
import { validarBody, validarId, validarQuery } from '../middleware/validar.js';
import * as depositos from '../services/depositos.service.js';
import { filtrosDepositosSchema, loteSchema, rechazarSchema, type FiltrosDepositos } from '../validators/depositos.js';
import { idSchema } from '../validators/puntos.js';
import { manejar } from './puntos.js';

/** F3-08: revisión antifraude de depósitos. Se monta dentro de adminRouter (solo administradores). */
export const depositosRouter = Router();

depositosRouter.get(
  '/depositos',
  validarQuery(filtrosDepositosSchema),
  manejar(async (_req, res) => {
    res.json(await depositos.listarDepositos(res.locals.consulta as FiltrosDepositos));
  }),
);

// Revisar varios de una vez. Va antes de /depositos/:id.
depositosRouter.post(
  '/depositos/lote',
  limiteAccionesSensibles,
  validarBody(loteSchema),
  manejar(async (req, res) => {
    res.json({ datos: await depositos.revisarLote(req.body, contextoDe(req)) });
  }),
);

depositosRouter.get(
  '/depositos/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const d = await depositos.detalleDeposito(res.locals.id as number);
    if (!d) throw noEncontrado('Depósito no encontrado');
    res.json({ datos: d });
  }),
);

depositosRouter.post(
  '/depositos/:id/aprobar',
  limiteAccionesSensibles,
  validarId(idSchema),
  manejar(async (req, res) => {
    const r = await depositos.aprobarDeposito(res.locals.id as number, contextoDe(req));
    if (!r) throw noEncontrado('Depósito no encontrado');
    res.json({ datos: r });
  }),
);

depositosRouter.post(
  '/depositos/:id/rechazar',
  limiteAccionesSensibles,
  validarId(idSchema),
  validarBody(rechazarSchema),
  manejar(async (req, res) => {
    const r = await depositos.rechazarDeposito(res.locals.id as number, req.body.motivo as string, contextoDe(req));
    if (!r) throw noEncontrado('Depósito no encontrado');
    res.json({ datos: r });
  }),
);

// Historial de depósitos de un usuario (para ver patrones).
depositosRouter.get(
  '/usuarios/:id/depositos',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const h = await depositos.historialUsuario(res.locals.id as number, 50);
    if (!h) throw noEncontrado('Usuario no encontrado');
    res.json(h);
  }),
);
