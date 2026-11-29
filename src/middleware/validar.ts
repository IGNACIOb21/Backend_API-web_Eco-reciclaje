import type { NextFunction, Request, Response } from 'express';
import type { ZodError, ZodTypeAny } from 'zod';
import { ErrorApi } from '../lib/errors.js';

function errorDeValidacion(error: ZodError, porDefecto: string) {
  const detalles: Record<string, string[]> = {};
  for (const i of error.issues) {
    const campo = i.path.join('.') || porDefecto;
    (detalles[campo] ??= []).push(i.message);
  }
  return new ErrorApi(422, 'DATOS_INVALIDOS', 'Hay datos que corregir', detalles);
}

/** Valida (y normaliza) req.body con un esquema zod. Si falla: 422 con el detalle por campo. */
export const validarBody = (esquema: ZodTypeAny) => (req: Request, _res: Response, next: NextFunction) => {
  const r = esquema.safeParse(req.body ?? {});
  if (!r.success) return next(errorDeValidacion(r.error, 'cuerpo'));
  req.body = r.data;
  next();
};

/** Valida los parámetros de la URL (?pagina=...). El resultado queda en res.locals.consulta. */
export const validarQuery = (esquema: ZodTypeAny) => (req: Request, res: Response, next: NextFunction) => {
  const r = esquema.safeParse(req.query);
  if (!r.success) return next(errorDeValidacion(r.error, 'consulta'));
  res.locals.consulta = r.data;
  next();
};

/** Valida :id en la ruta. El resultado queda en res.locals.id. */
export const validarId = (esquema: ZodTypeAny) => (req: Request, res: Response, next: NextFunction) => {
  const r = esquema.safeParse(req.params.id);
  if (!r.success) return next(new ErrorApi(422, 'DATOS_INVALIDOS', 'El número de la ruta no es válido', { id: ['Debe ser un entero positivo'] }));
  res.locals.id = r.data;
  next();
};
