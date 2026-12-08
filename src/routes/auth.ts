import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { crearLimite as limitePorIp, limitePorCorreo } from '../middleware/seguridad.js';
import { validarBody } from '../middleware/validar.js';
import * as auth from '../services/auth.service.js';
import {
  loginSchema,
  refreshSchema,
  registroSchema,
  reenviarSchema,
  verificarSchema,
} from '../validators/auth.js';

export const authRouter = Router();

// Límite estricto (F2-08): 20 intentos por IP cada 15 minutos. Cada grupo de rutas tiene su propio contador.
const QUINCE_MIN = 15 * 60 * 1000;
const limiteAuth = limitePorIp(QUINCE_MIN, 20);
const limiteCodigos = limitePorIp(QUINCE_MIN, 20);
// Renovar y cerrar sesión: más holgado (cada pestaña renueva cada 15 min), pero no ilimitado.
const limiteSesion = limitePorIp(QUINCE_MIN, 60);

// Límites por CUENTA (correo), sin importar desde cuántas IPs llegue el ataque:
// - 10 contraseñas o códigos equivocados por correo cada 15 min (fuerza bruta distribuida).
//   Los intentos correctos no cuentan: quien entra bien nunca queda bloqueado.
const MENSAJE_CUENTA = 'Demasiados intentos fallidos para esta cuenta. Espera 15 minutos e inténtalo de nuevo';
const limiteLoginCuenta = limitePorCorreo(QUINCE_MIN, 10, { soloFallos: true, mensaje: MENSAJE_CUENTA });
const limiteVerificarCuenta = limitePorCorreo(QUINCE_MIN, 10, { soloFallos: true, mensaje: MENSAJE_CUENTA });
// - 5 correos con código por dirección cada hora, sumando registro y reenvío (el mismo contador para los dos):
//   nadie puede usar Rebin para llenar de correos la bandeja de otra persona.
const limiteEnviosCorreo = limitePorCorreo(60 * 60 * 1000, 5, {
  mensaje: 'Ya se enviaron varios códigos a este correo. Espera una hora antes de pedir otro',
});

authRouter.post('/registro', limiteAuth, validarBody(registroSchema), limiteEnviosCorreo, async (req, res, next) => {
  try {
    res.status(201).json(await auth.registrar(req.body));
  } catch (e) {
    next(e);
  }
});

authRouter.post('/verificar-correo', limiteCodigos, limiteVerificarCuenta, validarBody(verificarSchema), async (req, res, next) => {
  try {
    res.json(await auth.verificarCorreo(req.body));
  } catch (e) {
    next(e);
  }
});

authRouter.post('/reenviar-codigo', limiteCodigos, validarBody(reenviarSchema), limiteEnviosCorreo, async (req, res, next) => {
  try {
    await auth.reenviarCodigo(req.body.correo_electronico);
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

authRouter.post('/login', limiteAuth, limiteLoginCuenta, validarBody(loginSchema), async (req, res, next) => {
  try {
    res.json(await auth.iniciarSesion(req.body));
  } catch (e) {
    next(e);
  }
});

// /refrescar es el nombre que usaba la versión anterior.
authRouter.post(['/refresh', '/refrescar'], limiteSesion, validarBody(refreshSchema), async (req, res, next) => {
  try {
    res.json(await auth.refrescar(req.body.refresh_token));
  } catch (e) {
    next(e);
  }
});

authRouter.post('/logout', limiteSesion, validarBody(refreshSchema), async (req, res, next) => {
  try {
    await auth.cerrarSesion(req.body.refresh_token);
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

authRouter.post('/logout-todo', requireAuth, async (req, res, next) => {
  try {
    await auth.cerrarTodasLasSesiones(req.auth!.usuarioId);
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    res.json({ usuario: await auth.perfil(req.auth!.usuarioId) });
  } catch (e) {
    next(e);
  }
});
