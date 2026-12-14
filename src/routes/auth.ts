import { Router } from 'express';
import { config } from '../config.js';
import { contextoDe } from '../lib/auditoria.js';
import { requireAuth } from '../middleware/auth.js';
import { crearLimite as limitePorIp, limiteAccionesSensibles, limitePorCorreo } from '../middleware/seguridad.js';
import { validarBody } from '../middleware/validar.js';
import * as auth from '../services/auth.service.js';
import { MENSAJE_CUENTA_BLOQUEADA } from '../services/auth.service.js';
import {
  loginSchema,
  recuperarSchema,
  refreshSchema,
  registroSchema,
  reenviarSchema,
  restablecerSchema,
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
// - LOGIN_MAX_INTENTOS contraseñas o códigos equivocados por correo en LOGIN_BLOQUEO_MIN minutos (fuerza bruta distribuida).
//   Es el mismo número con el que la base bloquea la cuenta, para que desde afuera no se note si el correo existe.
//   Los intentos correctos no cuentan: quien entra bien nunca queda bloqueado.
const VENTANA_CUENTA = config.LOGIN_BLOQUEO_MIN * 60 * 1000;
const limiteLoginCuenta = limitePorCorreo(VENTANA_CUENTA, config.LOGIN_MAX_INTENTOS, { soloFallos: true, mensaje: MENSAJE_CUENTA_BLOQUEADA });
const limiteVerificarCuenta = limitePorCorreo(VENTANA_CUENTA, 10, { soloFallos: true, mensaje: MENSAJE_CUENTA_BLOQUEADA });
// - 5 pedidos de recuperación por correo cada hora (no se usa Rebin para llenar de correos la bandeja de otra persona).
const limiteRecuperacion = limitePorCorreo(60 * 60 * 1000, 5, {
  mensaje: 'Ya se pidieron varios enlaces para este correo. Espera una hora antes de pedir otro',
});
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
    res.json(await auth.iniciarSesion(req.body, contextoDe(req)));
  } catch (e) {
    next(e);
  }
});

// Recuperar contraseña: siempre 204, exista o no el correo.
authRouter.post('/recuperar-contrasena', limiteCodigos, validarBody(recuperarSchema), limiteRecuperacion, async (req, res, next) => {
  try {
    await auth.solicitarRecuperacion(req.body.correo_electronico, contextoDe(req));
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

authRouter.post('/restablecer-contrasena', limiteCodigos, validarBody(restablecerSchema), async (req, res, next) => {
  try {
    await auth.restablecerContrasena(req.body, contextoDe(req));
    res.status(204).end();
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

authRouter.post('/logout-todo', requireAuth, limiteAccionesSensibles, async (req, res, next) => {
  try {
    await auth.cerrarTodasLasSesiones(req.auth!.usuarioId, contextoDe(req));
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
