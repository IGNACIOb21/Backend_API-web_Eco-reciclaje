import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { config } from './config.js';
import { pool } from './db.js';
import { ErrorApi } from './lib/errors.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { puntosRouter } from './routes/puntos.js';
import { idPeticion } from './middleware/peticion.js';
import { cabecerasSeguridad, eventoSeguridad, limiteGeneral } from './middleware/seguridad.js';

export function crearApp() {
  const app = express();
  app.disable('x-powered-by');
  // Solo se confía en X-Forwarded-For si hay un proxy real delante (TRUST_PROXY=1 en Render/Railway).
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(idPeticion);
  app.use(cabecerasSeguridad);
  app.use('/api/v1', limiteGeneral);
  app.use(cors({ origin: config.corsOrigins, maxAge: 600, exposedHeaders: ['X-Request-Id'] })); // el navegador recuerda el preflight 10 min
  app.use(express.json({ limit: '100kb' }));

  // /salud y /api/v1/salud responden lo mismo (la segunda es la ruta que usaba la API anterior).
  app.get(['/salud', '/api/v1/salud'], async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ estado: 'ok', base_de_datos: 'ok' });
    } catch {
      res.status(503).json({ estado: 'degradado', base_de_datos: 'sin conexion' });
    }
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1', puntosRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: { codigo: 'RUTA_NO_ENCONTRADA', mensaje: 'Ruta no encontrada', detalles: null } });
  });

  const manejarErrores: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof ErrorApi) {
      // Login fallido, acceso sin permiso, token robado reutilizado...: queda registrado para detectar ataques.
      if (err.status === 401 || err.status === 403 || err.status === 429 || err.codigo === 'CODIGO_INCORRECTO') {
        eventoSeguridad(err.codigo, req);
      }
      res.status(err.status).json({ error: { codigo: err.codigo, mensaje: err.message, detalles: err.detalles } });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { codigo: 'JSON_INVALIDO', mensaje: 'El cuerpo no es un JSON válido', detalles: null } });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: { codigo: 'CUERPO_MUY_GRANDE', mensaje: 'El cuerpo es demasiado grande', detalles: null } });
      return;
    }
    console.error(JSON.stringify({ evento: 'error_interno', id: req.id, ruta: req.originalUrl.split('?')[0], mensaje: (err as Error)?.message, stack: (err as Error)?.stack }));
    res.status(500).json({ error: { codigo: 'ERROR_INTERNO', mensaje: 'Error interno del servidor', detalles: null } });
  };
  app.use(manejarErrores);

  return app;
}
