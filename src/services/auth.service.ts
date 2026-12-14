import crypto from 'node:crypto';
import argon2 from 'argon2';
import type pg from 'pg';
import { config } from '../config.js';
import { pool, transaccion, type Consulta } from '../db.js';
import { conflicto, ErrorApi, noAutenticado, noEncontrado, prohibido } from '../lib/errors.js';
import { firmarAcceso, generarRefresh, hashRefresh } from '../lib/tokens.js';
import { enviarCodigoVerificacion, enviarRecuperacion } from '../lib/correo.js';
import { supabaseConfigurado, verificarEnSupabase } from '../lib/supabase.js';
import { auditar, type ContextoAuditoria } from '../lib/auditoria.js';
import {
  contrasenaDebil,
  MENSAJE_CONTRASENA_DEBIL,
  type LoginInput,
  type RegistroInput,
  type RestablecerInput,
  type VerificarInput,
} from '../validators/auth.js';

/** Mismo mensaje del límite por cuenta de la ruta: bloqueada o limitada se ve igual desde afuera. */
export const MENSAJE_CUENTA_BLOQUEADA = `Demasiados intentos fallidos para esta cuenta. Espera ${config.LOGIN_BLOQUEO_MIN} minutos e inténtalo de nuevo`;

// argon2id con los parámetros recomendados por OWASP (19 MiB, 2 pasadas, 1 hilo).
const OPCIONES_ARGON = { type: argon2.argon2id as 2, memoryCost: 19456, timeCost: 2, parallelism: 1 };

// Hash falso para gastar el mismo tiempo cuando el correo no existe (evita adivinar correos por tiempo de respuesta).
let hashFalso: Promise<string> | undefined;
const obtenerHashFalso = () => (hashFalso ??= argon2.hash('contrasena-falsa-rebin', OPCIONES_ARGON));

export interface Sesion {
  token_type: 'Bearer';
  access_token: string;
  expires_in: number; // segundos
  refresh_token: string;
}

export interface UsuarioPublico {
  usuario_id: number;
  nombre_usuario: string;
  correo_electronico: string | null;
  roles: string[];
}

async function rolesDe(db: Consulta, usuarioId: number): Promise<string[]> {
  const r = await db.query<{ nombre: string }>(
    `SELECT r.nombre FROM usuario_rol ur JOIN rol r ON r.rol_id = ur.rol_id
      WHERE ur.usuario_id = $1 ORDER BY r.nombre`,
    [usuarioId],
  );
  return r.rows.map((x) => x.nombre);
}

/** Crea un refresh token (guardando solo su hash) y firma el token de acceso. */
async function emitirSesion(
  db: Consulta,
  usuarioId: number,
  opciones: { familiaId?: string; dispositivo?: string | undefined } = {},
): Promise<Sesion> {
  const roles = await rolesDe(db, usuarioId);
  const refresh = generarRefresh();
  const expira = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  await db.query(
    `INSERT INTO refresh_token (usuario_id, familia_id, token_hash, expira_en, identificador_dispositivo)
     VALUES ($1, $2, $3, $4, $5)`,
    [usuarioId, opciones.familiaId ?? crypto.randomUUID(), refresh.hash, expira, opciones.dispositivo ?? null],
  );
  return {
    token_type: 'Bearer',
    access_token: firmarAcceso(usuarioId, roles),
    expires_in: config.ACCESS_TOKEN_TTL_MIN * 60,
    refresh_token: refresh.token,
  };
}

// ---------- Verificación de correo ----------
const CODIGO_MINUTOS = 15;
const MAX_INTENTOS = 5;
const ESPERA_REENVIO_S = 60;

const hashCodigo = (usuarioId: number, codigo: string) =>
  crypto.createHmac('sha256', config.JWT_SECRET).update(`${usuarioId}:${codigo}`).digest('hex');

/** Crea un código de 6 dígitos (anula los anteriores). Se guarda solo su hash; el envío va después. */
async function crearCodigo(db: Consulta, usuarioId: number): Promise<string> {
  const codigo = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  await db.query('UPDATE codigo_verificacion SET usado = true WHERE usuario_id = $1 AND NOT usado', [usuarioId]);
  await db.query(
    `INSERT INTO codigo_verificacion (usuario_id, codigo_hash, expira_en)
     VALUES ($1, $2, now() + make_interval(mins => $3))`,
    [usuarioId, hashCodigo(usuarioId, codigo), CODIGO_MINUTOS],
  );
  return codigo;
}

async function enviarCodigo(correo: string, nombre: string, codigo: string): Promise<boolean> {
  try {
    await enviarCodigoVerificacion(correo, nombre, codigo, CODIGO_MINUTOS);
    return true;
  } catch (err) {
    console.error('No se pudo enviar el correo de verificación:', (err as Error).message);
    return false;
  }
}

export interface RegistroRespuesta {
  correo_electronico: string;
  codigo_enviado: boolean;
  codigo_valido_minutos: number;
  reenvio_en_segundos: number;
}

/** Crea la cuenta SIN verificar y envía el código. La sesión se entrega recién al verificar el correo. */
export async function registrar(input: RegistroInput): Promise<RegistroRespuesta> {
  const porCorreo = await pool.query<{ usuario_id: number; verificado: boolean; segundos: number | null }>(
    `SELECT u.usuario_id, u.correo_verificado_en IS NOT NULL AS verificado,
            (SELECT extract(epoch FROM now() - max(k.creado_en))::float8
               FROM codigo_verificacion k WHERE k.usuario_id = u.usuario_id) AS segundos
       FROM usuario u WHERE lower(u.correo_electronico) = $1`,
    [input.correo_electronico],
  );
  const pendiente = porCorreo.rows[0];
  if (pendiente?.verificado) throw conflicto('CORREO_EN_USO', 'Ese correo ya está registrado');

  const porNombre = await pool.query(
    'SELECT 1 FROM usuario WHERE lower(nombre_usuario) = lower($1) AND usuario_id <> $2',
    [input.nombre_usuario, pendiente?.usuario_id ?? -1],
  );
  if (porNombre.rowCount) throw conflicto('NOMBRE_USUARIO_EN_USO', 'Ese nombre de usuario ya está en uso');

  // Correo con una cuenta SIN verificar: quien se registra ahora la reemplaza (nombre y contraseña) y los
  // códigos anteriores dejan de servir. Así, quien confirma el correo es quien queda con la contraseña:
  // nadie puede "reservar" un correo ajeno con su propia contraseña (pre-apropiación de cuentas).
  if (pendiente) {
    if (pendiente.segundos !== null && pendiente.segundos < ESPERA_REENVIO_S) {
      const falta = Math.ceil(ESPERA_REENVIO_S - pendiente.segundos);
      throw new ErrorApi(429, 'ESPERA_REENVIO', `Espera ${falta} segundos antes de pedir otro código`);
    }
    const hashNuevo = await argon2.hash(input.contrasena, OPCIONES_ARGON);
    const codigo = await transaccion(async (c) => {
      const act = await c.query(
        `UPDATE usuario SET nombre_usuario = $2, contrasena_hash = $3
          WHERE usuario_id = $1 AND correo_verificado_en IS NULL`,
        [pendiente.usuario_id, input.nombre_usuario, hashNuevo],
      );
      if (!act.rowCount) throw conflicto('CORREO_EN_USO', 'Ese correo ya está registrado'); // se verificó justo ahora
      await c.query('UPDATE refresh_token SET revocado = true WHERE usuario_id = $1', [pendiente.usuario_id]);
      return crearCodigo(c, pendiente.usuario_id); // anula los códigos anteriores
    });
    const enviado = await enviarCodigo(input.correo_electronico, input.nombre_usuario, codigo);
    return {
      correo_electronico: input.correo_electronico,
      codigo_enviado: enviado,
      codigo_valido_minutos: CODIGO_MINUTOS,
      reenvio_en_segundos: ESPERA_REENVIO_S,
    };
  }

  const hash = await argon2.hash(input.contrasena, OPCIONES_ARGON);

  try {
    const { codigo } = await transaccion(async (c) => {
      const u = await c.query<{ usuario_id: number }>(
        `INSERT INTO usuario (nombre_usuario, correo_electronico, contrasena_hash)
         VALUES ($1, $2, $3) RETURNING usuario_id`,
        [input.nombre_usuario, input.correo_electronico, hash],
      );
      const usuarioId = u.rows[0]!.usuario_id;

      // Todo usuario nuevo recibe el rol base "ciudadano".
      const rol = await c.query(
        `INSERT INTO usuario_rol (usuario_id, rol_id)
         SELECT $1, rol_id FROM rol WHERE nombre = 'ciudadano'`,
        [usuarioId],
      );
      if (rol.rowCount !== 1) {
        throw new Error("Falta el rol 'ciudadano' en la tabla rol. Ejecuta npm run db:migrate");
      }
      return { codigo: await crearCodigo(c, usuarioId) };
    });

    // El correo se envía con la transacción ya confirmada. Si falla, la cuenta queda y se puede reenviar.
    const enviado = await enviarCodigo(input.correo_electronico, input.nombre_usuario, codigo);
    return {
      correo_electronico: input.correo_electronico,
      codigo_enviado: enviado,
      codigo_valido_minutos: CODIGO_MINUTOS,
      reenvio_en_segundos: ESPERA_REENVIO_S,
    };
  } catch (err) {
    // Carrera: dos registros simultáneos con el mismo correo. La restricción UNIQUE de la base gana.
    if ((err as pg.DatabaseError).code === '23505') {
      throw conflicto('CORREO_EN_USO', 'Ese correo ya está registrado');
    }
    throw err;
  }
}

/** Comprueba el código. Si es correcto, marca el correo como verificado y entrega la sesión. */
export async function verificarCorreo(
  input: VerificarInput,
): Promise<{ usuario: UsuarioPublico; sesion: Sesion }> {
  const r = await transaccion(async (c) => {
    const u = await c.query<{
      usuario_id: number;
      nombre_usuario: string;
      correo_electronico: string | null;
      activo: boolean | null;
      verificado: boolean;
      contrasena_hash: string | null;
    }>(
      `SELECT usuario_id, nombre_usuario, correo_electronico, activo, contrasena_hash,
              correo_verificado_en IS NOT NULL AS verificado
         FROM usuario WHERE lower(correo_electronico) = $1 FOR UPDATE`,
      [input.correo_electronico],
    );
    const usr = u.rows[0];
    if (!usr) return { error: 'incorrecto' as const, restantes: 0 }; // mismo mensaje que un código malo
    if (usr.verificado) return { error: 'ya_verificado' as const };
    if (!usr.activo) return { error: 'desactivada' as const };

    const k = await c.query<{ codigo_verificacion_id: number; codigo_hash: string; intentos: number }>(
      `SELECT codigo_verificacion_id, codigo_hash, intentos FROM codigo_verificacion
        WHERE usuario_id = $1 AND NOT usado AND expira_en > now()
        ORDER BY creado_en DESC LIMIT 1 FOR UPDATE`,
      [usr.usuario_id],
    );
    const cod = k.rows[0];
    if (!cod) return { error: 'vencido' as const };
    if (cod.intentos >= MAX_INTENTOS) return { error: 'bloqueado' as const };

    const correcto = crypto.timingSafeEqual(
      Buffer.from(cod.codigo_hash, 'hex'),
      Buffer.from(hashCodigo(usr.usuario_id, input.codigo), 'hex'),
    );
    // Además del código se exige la contraseña de la cuenta: así quien confirma el correo es quien eligió
    // la contraseña. Si otra persona volvió a registrar el correo con la suya, el dueño del correo no la
    // conoce y no puede confirmarla "sin querer" (y quien la conoce no recibe el código).
    const claveCorrecta = usr.contrasena_hash
      ? await argon2.verify(usr.contrasena_hash, input.contrasena).catch(() => false)
      : false;
    if (!correcto || !claveCorrecta) {
      await c.query('UPDATE codigo_verificacion SET intentos = intentos + 1 WHERE codigo_verificacion_id = $1', [
        cod.codigo_verificacion_id,
      ]);
      return { error: 'incorrecto' as const, restantes: MAX_INTENTOS - cod.intentos - 1 };
    }

    await c.query('UPDATE codigo_verificacion SET usado = true WHERE codigo_verificacion_id = $1', [
      cod.codigo_verificacion_id,
    ]);
    await c.query('UPDATE usuario SET correo_verificado_en = now() WHERE usuario_id = $1', [usr.usuario_id]);
    // Los correos de ADMIN_CORREOS quedan como administradores al confirmar (antes de firmar la sesión,
    // para que el token ya lleve el rol). Solo después de verificar: así nadie lo obtiene con un correo ajeno.
    if (usr.correo_electronico && config.ADMIN_CORREOS.includes(usr.correo_electronico.toLowerCase())) {
      await c.query(
        `INSERT INTO usuario_rol (usuario_id, rol_id)
         SELECT $1, rol_id FROM rol WHERE nombre = 'administrador'
         ON CONFLICT DO NOTHING`,
        [usr.usuario_id],
      );
    }
    const sesion = await emitirSesion(c, usr.usuario_id, { dispositivo: input.identificador_dispositivo });
    return {
      usuario: {
        usuario_id: usr.usuario_id,
        nombre_usuario: usr.nombre_usuario,
        correo_electronico: usr.correo_electronico,
        roles: await rolesDe(c, usr.usuario_id),
      },
      sesion,
    };
  }); // los intentos fallidos se confirman: por eso los errores se lanzan DESPUÉS de la transacción

  if (r.sesion && r.usuario) return { usuario: r.usuario, sesion: r.sesion };
  const restantes = r.restantes ?? 0;
  switch (r.error) {
    case 'ya_verificado':
      throw conflicto('CORREO_YA_VERIFICADO', 'Ese correo ya está verificado. Inicia sesión');
    case 'desactivada':
      throw prohibido('La cuenta está desactivada');
    case 'vencido':
      throw new ErrorApi(422, 'CODIGO_VENCIDO', 'El código venció. Pide uno nuevo');
    case 'bloqueado':
      throw new ErrorApi(429, 'CODIGO_BLOQUEADO', 'Demasiados intentos. Pide un código nuevo');
    default:
      throw new ErrorApi(
        422,
        'CODIGO_INCORRECTO',
        restantes > 0
          ? `El código o la contraseña no son correctos. Te quedan ${restantes} ${restantes === 1 ? 'intento' : 'intentos'}`
          : 'El código o la contraseña no son correctos. Pide un código nuevo',
      );
  }
}

/** Envía un código nuevo. Responde igual exista o no el correo (no revela qué correos están registrados). */
export async function reenviarCodigo(correo: string): Promise<void> {
  const r = await pool.query<{
    usuario_id: number;
    nombre_usuario: string;
    activo: boolean | null;
    segundos: number | null;
  }>(
    `SELECT u.usuario_id, u.nombre_usuario, u.activo,
            (SELECT extract(epoch FROM now() - max(k.creado_en))::float8
               FROM codigo_verificacion k WHERE k.usuario_id = u.usuario_id) AS segundos
       FROM usuario u
      WHERE lower(u.correo_electronico) = $1 AND u.correo_verificado_en IS NULL AND u.contrasena_hash IS NOT NULL`,
    [correo],
  );
  const u = r.rows[0];
  if (!u || !u.activo) return;

  if (u.segundos !== null && u.segundos < ESPERA_REENVIO_S) {
    const falta = Math.ceil(ESPERA_REENVIO_S - u.segundos);
    throw new ErrorApi(429, 'ESPERA_REENVIO', `Espera ${falta} segundos antes de pedir otro código`);
  }
  const codigo = await transaccion((c) => crearCodigo(c, u.usuario_id));
  if (!(await enviarCodigo(correo, u.nombre_usuario, codigo))) {
    throw new ErrorApi(503, 'CORREO_NO_ENVIADO', 'No se pudo enviar el correo. Inténtalo de nuevo en unos minutos');
  }
}

// Todo login fallido dura al menos esto, sea cual sea la causa (correo inexistente, contraseña mala o cuenta
// antigua validada en Supabase). Así el tiempo de respuesta no revela qué correos existen ni cuáles son antiguos.
const PAUSA_MINIMA_FALLO_MS = config.NODE_ENV === 'test' ? 0 : 1500;

export async function iniciarSesion(
  input: LoginInput,
  ctx: ContextoAuditoria = { usuarioId: null },
): Promise<{ usuario: UsuarioPublico; sesion: Sesion }> {
  const inicio = Date.now();
  try {
    return await iniciarSesionSinPausa(input, ctx);
  } catch (e) {
    const falta = inicio + PAUSA_MINIMA_FALLO_MS - Date.now();
    if (falta > 0) await new Promise((r) => setTimeout(r, falta));
    throw e;
  }
}

/**
 * Suma un intento fallido a la cuenta, de forma atómica (un solo UPDATE: si llegan muchos intentos a la vez no se
 * pierde ninguno). Al llegar a LOGIN_MAX_INTENTOS la cuenta queda bloqueada LOGIN_BLOQUEO_MIN minutos.
 * Si el bloqueo anterior ya venció, la cuenta empieza a contar de nuevo desde 1.
 */
async function registrarIntentoFallido(usuarioId: number, ctx: ContextoAuditoria): Promise<void> {
  const nuevo = `CASE WHEN bloqueado_hasta IS NOT NULL AND bloqueado_hasta <= now() THEN 1
                      ELSE coalesce(intentos_fallidos, 0) + 1 END`;
  const r = await pool.query<{ intentos_fallidos: number; bloqueada: boolean }>(
    `UPDATE usuario
        SET intentos_fallidos = ${nuevo},
            bloqueado_hasta = CASE WHEN ${nuevo} >= $2 THEN now() + make_interval(mins => $3) ELSE NULL END
      WHERE usuario_id = $1
      RETURNING intentos_fallidos, (bloqueado_hasta IS NOT NULL) AS bloqueada`,
    [usuarioId, config.LOGIN_MAX_INTENTOS, config.LOGIN_BLOQUEO_MIN],
  );
  const fila = r.rows[0];
  if (fila?.bloqueada && fila.intentos_fallidos === config.LOGIN_MAX_INTENTOS) {
    await auditar(pool, { ...ctx, usuarioId }, 'cuenta_bloqueada', 'usuario', usuarioId, {
      intentos: fila.intentos_fallidos,
      minutos: config.LOGIN_BLOQUEO_MIN,
    });
  }
}

async function iniciarSesionSinPausa(
  input: LoginInput,
  ctx: ContextoAuditoria,
): Promise<{ usuario: UsuarioPublico; sesion: Sesion }> {
  const r = await pool.query<{
    usuario_id: number;
    nombre_usuario: string;
    correo_electronico: string | null;
    contrasena_hash: string | null;
    activo: boolean | null;
    correo_verificado_en: Date | null;
    auth_id: string | null;
    intentos_fallidos: number;
    bloqueado_hasta: Date | null;
  }>(
    `SELECT u.usuario_id, u.nombre_usuario, u.correo_electronico, u.contrasena_hash, u.activo, u.correo_verificado_en,
            coalesce(u.intentos_fallidos, 0) AS intentos_fallidos, u.bloqueado_hasta,
            to_jsonb(u) ->> 'auth_id' AS auth_id
       FROM usuario u WHERE lower(u.correo_electronico) = $1`,
    [input.correo_electronico],
  );
  const u = r.rows[0];

  // Cuenta bloqueada por intentos fallidos: ni con la contraseña correcta se entra hasta que venza el bloqueo.
  // La respuesta es la misma que la del límite por correo, así no se distingue si la cuenta existe.
  if (u?.bloqueado_hasta && u.bloqueado_hasta.getTime() > Date.now()) {
    throw new ErrorApi(429, 'DEMASIADOS_INTENTOS', MENSAJE_CUENTA_BLOQUEADA);
  }

  // Cuenta antigua de Supabase Auth (login de la versión anterior): aún no tiene contraseña propia.
  if (u && !u.contrasena_hash && u.auth_id && supabaseConfigurado()) {
    const cuenta = await verificarEnSupabase(input.correo_electronico, input.contrasena);
    if (!cuenta || cuenta.id !== u.auth_id) {
      await registrarIntentoFallido(u.usuario_id, ctx);
      throw noAutenticado('Correo o contraseña incorrectos');
    }
    if (!u.activo) throw prohibido('La cuenta está desactivada');
    // La contraseña es correcta: se guarda como propia (argon2id). Desde ahora entra sin pasar por Supabase.
    const hash = await argon2.hash(input.contrasena, OPCIONES_ARGON);
    const act = await pool.query<{ correo_verificado_en: Date | null }>(
      `UPDATE usuario
          SET contrasena_hash = $2,
              correo_verificado_en = coalesce(correo_verificado_en, CASE WHEN $3 THEN now() END)
        WHERE usuario_id = $1 AND contrasena_hash IS NULL
        RETURNING correo_verificado_en`,
      [u.usuario_id, hash, cuenta.correoConfirmado],
    );
    u.contrasena_hash = hash;
    u.correo_verificado_en = act.rows[0]?.correo_verificado_en ?? u.correo_verificado_en;
  } else {
    // Siempre se verifica un hash, exista o no el usuario: mismo tiempo y mismo mensaje.
    const valido = await argon2
      .verify(u?.contrasena_hash ?? (await obtenerHashFalso()), input.contrasena)
      .catch(() => false);
    if (!u || !u.contrasena_hash || !valido) {
      if (u) await registrarIntentoFallido(u.usuario_id, ctx);
      throw noAutenticado('Correo o contraseña incorrectos');
    }
  }

  if (!u.activo) throw prohibido('La cuenta está desactivada');
  if (!u.correo_verificado_en) {
    throw new ErrorApi(403, 'CORREO_NO_VERIFICADO', 'Falta verificar tu correo. Revisa tu bandeja o pide un código nuevo');
  }

  // Entró bien: el contador de intentos vuelve a cero.
  if (u.intentos_fallidos > 0 || u.bloqueado_hasta) {
    await pool.query('UPDATE usuario SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario_id = $1', [u.usuario_id]);
  }
  const sesion = await emitirSesion(pool, u.usuario_id, { dispositivo: input.identificador_dispositivo });
  return {
    usuario: {
      usuario_id: u.usuario_id,
      nombre_usuario: u.nombre_usuario,
      correo_electronico: u.correo_electronico,
      roles: await rolesDe(pool, u.usuario_id),
    },
    sesion,
  };
}

// ---------- Recuperar y restablecer contraseña ----------
const RECUPERACION_ESPERA_S = 60;
const hashTokenRecuperacion = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * Envía un enlace para elegir contraseña nueva. Responde igual exista o no el correo (no revela qué correos
 * están registrados): si la cuenta no existe, no está verificada o está desactivada, simplemente no pasa nada.
 * El token es aleatorio (256 bits), sirve una sola vez, y en la base solo queda su hash.
 */
export async function solicitarRecuperacion(correo: string, ctx: ContextoAuditoria): Promise<void> {
  const r = await pool.query<{ usuario_id: number; nombre_usuario: string; segundos: number | null }>(
    `SELECT u.usuario_id, u.nombre_usuario,
            (SELECT extract(epoch FROM now() - max(t.creado_en))::float8
               FROM token_recuperacion t WHERE t.usuario_id = u.usuario_id) AS segundos
       FROM usuario u
      WHERE lower(u.correo_electronico) = $1 AND u.activo IS TRUE AND u.correo_verificado_en IS NOT NULL`,
    [correo],
  );
  const u = r.rows[0];
  if (!u) return;
  if (u.segundos !== null && u.segundos < RECUPERACION_ESPERA_S) return; // pidió hace poco: se ignora en silencio

  const token = crypto.randomBytes(32).toString('base64url');
  await transaccion(async (c) => {
    await c.query('UPDATE token_recuperacion SET usado = true WHERE usuario_id = $1 AND NOT usado', [u.usuario_id]);
    await c.query(
      `INSERT INTO token_recuperacion (usuario_id, token_hash, expira_en)
       VALUES ($1, $2, now() + make_interval(mins => $3))`,
      [u.usuario_id, hashTokenRecuperacion(token), config.RECUPERACION_TTL_MIN],
    );
    await auditar(c, { ...ctx, usuarioId: u.usuario_id }, 'recuperacion_solicitada', 'usuario', u.usuario_id);
  });

  // El envío va "por detrás" para que la respuesta tarde lo mismo exista o no el correo.
  const enlace = `${config.FRONTEND_URL}/restablecer-contrasena#token=${token}`;
  void enviarRecuperacion(correo, u.nombre_usuario, token, enlace, config.RECUPERACION_TTL_MIN).catch((err) =>
    console.error('No se pudo enviar el correo de recuperación:', (err as Error).message),
  );
}

/**
 * Cambia la contraseña con el token del correo. El token se gasta al usarlo; además se anulan los demás
 * tokens pendientes, se cierran todas las sesiones de la cuenta y se quita cualquier bloqueo por intentos.
 * Una contraseña débil se rechaza SIN gastar el token (la persona puede elegir otra).
 */
export async function restablecerContrasena(input: RestablecerInput, ctx: ContextoAuditoria): Promise<void> {
  const resultado = await transaccion(async (c) => {
    const t = await c.query<{
      usuario_id: number;
      nombre_usuario: string;
      correo_electronico: string | null;
      activo: boolean | null;
    }>(
      `SELECT t.usuario_id, u.nombre_usuario, u.correo_electronico, u.activo
         FROM token_recuperacion t JOIN usuario u ON u.usuario_id = t.usuario_id
        WHERE t.token_hash = $1 AND NOT t.usado AND t.expira_en > now()
          FOR UPDATE OF t`,
      [hashTokenRecuperacion(input.token)],
    );
    const fila = t.rows[0];
    if (!fila || !fila.activo) return 'invalido' as const;
    if (contrasenaDebil(input.contrasena_nueva, fila.nombre_usuario, fila.correo_electronico)) return 'debil' as const;

    const hash = await argon2.hash(input.contrasena_nueva, OPCIONES_ARGON);
    await c.query(
      'UPDATE usuario SET contrasena_hash = $2, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario_id = $1',
      [fila.usuario_id, hash],
    );
    await c.query('UPDATE token_recuperacion SET usado = true WHERE usuario_id = $1 AND NOT usado', [fila.usuario_id]);
    await c.query('UPDATE refresh_token SET revocado = true WHERE usuario_id = $1 AND NOT revocado', [fila.usuario_id]);
    await auditar(c, { ...ctx, usuarioId: fila.usuario_id }, 'contrasena_restablecida', 'usuario', fila.usuario_id);
    return 'ok' as const;
  });

  if (resultado === 'debil') {
    throw new ErrorApi(422, 'DATOS_INVALIDOS', 'Hay datos que corregir', { contrasena_nueva: [MENSAJE_CONTRASENA_DEBIL] });
  }
  if (resultado === 'invalido') {
    throw new ErrorApi(422, 'TOKEN_INVALIDO', 'El enlace no es válido o venció. Pide uno nuevo');
  }
}

/**
 * Renueva la sesión. El refresh token se usa UNA sola vez (rotación).
 * Si llega uno ya usado, se asume robo y se revoca toda la familia de sesiones.
 */
export async function refrescar(refreshToken: string): Promise<Sesion> {
  const resultado = await transaccion(async (c) => {
    const r = await c.query<{
      refresh_token_id: number;
      usuario_id: number;
      familia_id: string;
      revocado: boolean;
      expira_en: Date;
      identificador_dispositivo: string | null;
      activo: boolean | null;
    }>(
      `SELECT t.refresh_token_id, t.usuario_id, t.familia_id, t.revocado, t.expira_en,
              t.identificador_dispositivo, u.activo
         FROM refresh_token t JOIN usuario u ON u.usuario_id = t.usuario_id
        WHERE t.token_hash = $1 FOR UPDATE OF t`,
      [hashRefresh(refreshToken)],
    );
    const t = r.rows[0];
    if (!t) return { error: 'invalido' as const };

    if (t.revocado) {
      await c.query('UPDATE refresh_token SET revocado = true WHERE familia_id = $1', [t.familia_id]);
      return { error: 'reutilizado' as const };
    }
    if (t.expira_en.getTime() <= Date.now() || !t.activo) return { error: 'invalido' as const };

    await c.query('UPDATE refresh_token SET revocado = true WHERE refresh_token_id = $1', [
      t.refresh_token_id,
    ]);
    const sesion = await emitirSesion(c, t.usuario_id, {
      familiaId: t.familia_id,
      dispositivo: t.identificador_dispositivo ?? undefined,
    });
    return { sesion };
  });

  if (resultado.sesion) return resultado.sesion;
  const reutilizado = resultado.error === 'reutilizado';
  throw new ErrorApi(
    401,
    reutilizado ? 'REFRESH_REUTILIZADO' : 'REFRESH_INVALIDO',
    reutilizado ? 'Sesión revocada por seguridad. Vuelve a iniciar sesión' : 'Sesión inválida o vencida',
  );
}

/** Cierra la sesión (revoca toda su familia de tokens). Es idempotente. */
export async function cerrarSesion(refreshToken: string): Promise<void> {
  await pool.query(
    `UPDATE refresh_token SET revocado = true
      WHERE familia_id IN (SELECT familia_id FROM refresh_token WHERE token_hash = $1)`,
    [hashRefresh(refreshToken)],
  );
}

export async function cerrarTodasLasSesiones(usuarioId: number, ctx?: ContextoAuditoria): Promise<void> {
  await transaccion(async (c) => {
    await c.query('UPDATE refresh_token SET revocado = true WHERE usuario_id = $1 AND NOT revocado', [usuarioId]);
    if (ctx) await auditar(c, ctx, 'sesiones_cerradas', 'usuario', usuarioId);
  });
}

export async function perfil(usuarioId: number): Promise<UsuarioPublico> {
  const r = await pool.query<{
    usuario_id: number;
    nombre_usuario: string;
    correo_electronico: string | null;
    activo: boolean | null;
  }>('SELECT usuario_id, nombre_usuario, correo_electronico, activo FROM usuario WHERE usuario_id = $1', [
    usuarioId,
  ]);
  const u = r.rows[0];
  if (!u) throw noEncontrado('Usuario no encontrado');
  if (!u.activo) throw prohibido('La cuenta está desactivada');
  return {
    usuario_id: u.usuario_id,
    nombre_usuario: u.nombre_usuario,
    correo_electronico: u.correo_electronico,
    roles: await rolesDe(pool, usuarioId),
  };
}
