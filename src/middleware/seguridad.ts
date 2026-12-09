import type { NextFunction, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config.js';

/**
 * Cabeceras de seguridad (lo esencial de helmet, sin dependencia extra). La API solo responde JSON,
 * así que la política es la más cerrada posible: no se puede incrustar ni ejecutar nada.
 */
export function cabecerasSeguridad(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (config.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  // Sesiones y datos del panel nunca deben quedar en cachés (navegador, proxies).
  if (req.path.startsWith('/api/v1/auth') || req.path.startsWith('/api/v1/admin')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
}

// ---------- Registro de eventos de seguridad ----------

/** "juan.perez@gmail.com" → "ju***@gmail.com": se puede seguir un ataque sin guardar el correo completo. */
export function enmascararCorreo(correo: unknown): string | undefined {
  if (typeof correo !== 'string' || !correo.includes('@')) return undefined;
  const [usuario, dominio] = correo.trim().toLowerCase().split('@');
  return `${(usuario ?? '').slice(0, 2)}***@${dominio}`;
}

/**
 * Deja una línea JSON por cada evento sospechoso (login fallido, límite superado, token reutilizado...).
 * Nunca incluye contraseñas, códigos ni tokens. Sirve para detectar ataques en `docker compose logs api`.
 */
export function eventoSeguridad(tipo: string, req: Request, extra: Record<string, unknown> = {}) {
  if (config.NODE_ENV === 'test') return;
  const cuerpo = (req.body ?? {}) as Record<string, unknown>;
  console.warn(
    JSON.stringify({
      evento_seguridad: tipo,
      fecha: new Date().toISOString(),
      ip: req.ip,
      metodo: req.method,
      ruta: req.originalUrl.split('?')[0],
      correo: enmascararCorreo(cuerpo.correo_electronico ?? cuerpo.email),
      ...extra,
    }),
  );
}

// ---------- Límites de peticiones ----------

// En pruebas no se limita, salvo en las que prueban justamente los límites (PROBAR_LIMITES=1).
const sinLimites = () => config.NODE_ENV === 'test' && process.env.PROBAR_LIMITES !== '1';

const responder429 = (mensaje: string, tipo: string) => (req: Request, res: Response) => {
  eventoSeguridad(tipo, req);
  res.status(429).json({ error: { codigo: 'DEMASIADOS_INTENTOS', mensaje, detalles: null } });
};

/** Crea un limitador por IP con la respuesta de error de la API. En pruebas no limita. */
export const crearLimite = (windowMs: number, limit: number) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: sinLimites,
    handler: responder429('Demasiadas peticiones. Espera unos minutos', 'LIMITE_IP'),
  });

/** Correo normalizado del cuerpo (acepta también "email", el nombre del login anterior). */
const correoDelCuerpo = (req: Request) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const c = b.correo_electronico ?? b.email;
  return typeof c === 'string' && c.trim() ? c.trim().toLowerCase().slice(0, 255) : null;
};

/**
 * Limitador por CUENTA (por correo), además del límite por IP: frena la fuerza bruta distribuida
 * (muchas IPs contra una sola cuenta) y el bombardeo de correos a una persona.
 * Cuenta igual exista o no el correo, así que la respuesta no revela qué cuentas existen.
 * - soloFallos: las respuestas exitosas no suman (un usuario que entra bien nunca se bloquea).
 */
export const limitePorCorreo = (
  windowMs: number,
  limit: number,
  opciones: { soloFallos?: boolean; mensaje: string },
) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: !!opciones.soloFallos,
    skip: sinLimites,
    // Sin correo en el cuerpo, se cuenta por IP (la validación lo rechazará igual).
    keyGenerator: (req) => {
      const correo = correoDelCuerpo(req);
      return correo ? `correo:${correo}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
    },
    handler: responder429(opciones.mensaje, 'LIMITE_CUENTA'),
  });

/** Límite general para toda la API. */
export const limiteGeneral = crearLimite(60 * 1000, config.LIMITE_GENERAL_POR_MIN);
