import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Identificador único de la petición (también va en la cabecera X-Request-Id y en los logs). */
      id?: string;
    }
  }
}

/**
 * Asigna un id a cada petición y deja una línea JSON de log al terminar.
 * Acepta el X-Request-Id que mande el cliente o el proxy solo si es seguro (así no se puede inyectar
 * texto raro en los logs); si no, genera uno nuevo.
 */
export function idPeticion(req: Request, res: Response, next: NextFunction) {
  const entrante = req.headers['x-request-id'];
  req.id = typeof entrante === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(entrante) ? entrante : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);

  const inicio = process.hrtime.bigint();
  res.on('finish', () => {
    if (config.NODE_ENV === 'test' || req.path === '/salud' || req.path === '/api/v1/salud') return;
    console.log(
      JSON.stringify({
        evento: 'peticion',
        id: req.id,
        fecha: new Date().toISOString(),
        metodo: req.method,
        ruta: req.originalUrl.split('?')[0], // sin query: ahí podrían ir datos sensibles
        estado: res.statusCode,
        ms: Math.round(Number(process.hrtime.bigint() - inicio) / 1e5) / 10,
        usuario_id: req.auth?.usuarioId,
        ip: req.ip,
      }),
    );
  });
  next();
}
