import 'dotenv/config';
import { z } from 'zod';

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'falta DATABASE_URL'),
  DB_SSL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  // Cuántos proxies hay delante de la API (Render/Railway = 1). Con 0 se ignora X-Forwarded-For: si la API
  // está expuesta directo (Docker local) y se confía en esa cabecera, cualquiera la falsifica y se salta
  // el límite de intentos del login.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  // Peticiones por minuto y por IP para toda la API (frena abusos y descargas masivas en bucle).
  LIMITE_GENERAL_POR_MIN: z.coerce.number().int().positive().default(300),
  // Bloqueo de cuenta: tras LOGIN_MAX_INTENTOS contraseñas incorrectas seguidas, la cuenta queda bloqueada LOGIN_BLOQUEO_MIN minutos.
  LOGIN_MAX_INTENTOS: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_BLOQUEO_MIN: z.coerce.number().int().min(1).max(1440).default(15),
  // Recuperación de contraseña: minutos de vida del token y URL del panel (el enlace del correo apunta ahí).
  RECUPERACION_TTL_MIN: z.coerce.number().int().min(5).max(180).default(30),
  FRONTEND_URL: z
    .string()
    .default('http://localhost:5173')
    .transform((v) => v.trim().replace(/\/$/, '')),
  // Acciones sensibles (crear/desactivar puntos, gestionar usuarios, cerrar todas las sesiones): máximo por usuario cada 15 min.
  LIMITE_SENSIBLES_POR_15MIN: z.coerce.number().int().positive().default(30),
  // Correo (verificación de cuenta). Sin SMTP_HOST, en desarrollo se usa Ethereal (correos de mentira).
  SMTP_HOST: z.string().optional().transform((v) => v?.trim() || undefined),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional().transform((v) => v?.trim() || undefined),
  SMTP_PASS: z.string().optional().transform((v) => v || undefined),
  MAIL_FROM: z.string().default('Rebin <no-reply@rebin.local>'),
  // Login de la versión anterior: las cuentas creadas con Supabase Auth se validan contra Supabase
  // la primera vez. Opcional: sin estas dos variables, solo existe el login propio.
  SUPABASE_URL: z
    .string()
    .optional()
    .transform((v) => v?.trim().replace(/\/$/, '') || undefined)
    .refine((v) => !v || /^https:\/\//.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(v), 'SUPABASE_URL debe usar https'),
  SUPABASE_PUBLISHABLE_KEY: z.string().optional().transform((v) => v?.trim() || undefined),
  // Fotos de los depósitos (F2-07 / F3-08): con la clave de servicio, la API firma URLs temporales de Storage.
  // Es SECRETA: solo va en el .env del servidor, nunca en el panel ni en la app. Sin ella, solo se muestran fotos con URL pública.
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().transform((v) => v?.trim() || undefined),
  FOTOS_URL_MINUTOS: z.coerce.number().int().min(1).max(60).default(10),
  // Correos (separados por coma) que reciben el rol "administrador" al confirmar su correo.
  ADMIN_CORREOS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((c) => c.trim().toLowerCase()).filter(Boolean)),
});

const resultado = esquema.safeParse(process.env);

// Si falta algo, la API no arranca (F2-01).
if (!resultado.success) {
  const problemas = resultado.error.issues
    .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  console.error(`Configuración inválida. Revisa tu archivo .env:\n${problemas}`);
  process.exit(1);
}

// En producción los códigos tienen que llegar a correos reales: sin SMTP no se arranca.
if (resultado.data.NODE_ENV === 'production' && !resultado.data.SMTP_HOST) {
  console.error('Configuración inválida. Falta SMTP_HOST: en producción se necesita un servicio de correo (ver .env.example).');
  process.exit(1);
}

// Supabase va completo o no va: con solo una de las dos variables, el login antiguo no puede funcionar.
if (!!resultado.data.SUPABASE_URL !== !!resultado.data.SUPABASE_PUBLISHABLE_KEY) {
  console.error('Configuración inválida. SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY van juntas (o ninguna de las dos).');
  process.exit(1);
}

export const config = {
  ...resultado.data,
  corsOrigins: resultado.data.CORS_ORIGIN.split(',').map((o) => o.trim()),
};
