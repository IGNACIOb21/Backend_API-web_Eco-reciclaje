import { z } from 'zod';

const correo = z
  .string({ error: 'El correo es obligatorio' })
  .trim()
  .toLowerCase()
  .email('Correo inválido')
  .max(255);

const contrasena = z
  .string({ error: 'La contraseña es obligatoria' })
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128, 'La contraseña es demasiado larga');

const dispositivo = z.string().trim().min(1).max(255).optional();

// Las contraseñas más usadas en filtraciones (y sus variantes en español): son lo primero que prueba un atacante.
const CONTRASENAS_COMUNES = new Set([
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', '12341234', '11223344',
  'password', 'password1', 'password123', 'passw0rd', 'qwertyui', 'qwerty123', 'qwertyuiop', 'asdfghjk',
  'iloveyou', 'sunshine', 'princess', 'football', 'baseball', 'welcome1', 'abc12345', 'abcd1234',
  'letmein1', 'trustno1', 'superman', 'dragon12', 'master12', 'monkey12', 'admin123', 'administrador',
  'contrasena', 'contraseña', 'contrasena1', 'contrasena123', 'clave123', 'clave1234', 'micontrasena',
  'teamo123', 'chile123', 'santiago', 'rebin123', 'rebin1234', 'reciclaje', 'reciclar', 'ecologia',
]);

export const MENSAJE_CONTRASENA_DEBIL = 'Esa contraseña es muy fácil de adivinar. Usa una frase o combina palabras y números';

/** Contraseñas fáciles de adivinar (recomendación OWASP: lista de comunes, sin reglas de "mezcla"). */
export function contrasenaDebil(contrasena: string, nombreUsuario?: string, correoElectronico?: string | null): boolean {
  const clave = contrasena.toLowerCase();
  const correo = correoElectronico?.toLowerCase();
  return (
    CONTRASENAS_COMUNES.has(clave) ||
    /^(.)\1+$/.test(clave) || // "aaaaaaaa"
    (!!nombreUsuario && clave === nombreUsuario.toLowerCase()) ||
    (!!correo && (clave === correo || clave === correo.split('@')[0]))
  );
}

export const registroSchema = z
  .object({
    nombre_usuario: z
      .string({ error: 'El nombre de usuario es obligatorio' })
      .trim()
      .min(3, 'Mínimo 3 caracteres')
      .max(50, 'Máximo 50 caracteres')
      .regex(/^[\p{L}\p{N}_.-]+$/u, 'Solo letras, números, punto, guion y guion bajo'),
    correo_electronico: correo,
    contrasena,
    identificador_dispositivo: dispositivo,
  })
  // Contraseñas fáciles de adivinar (recomendación OWASP: lista de contraseñas comunes, sin reglas de "mezcla").
  .superRefine((d, ctx) => {
    if (contrasenaDebil(d.contrasena, d.nombre_usuario, d.correo_electronico)) {
      ctx.addIssue({ code: 'custom', path: ['contrasena'], message: MENSAJE_CONTRASENA_DEBIL });
    }
  });

// Acepta también los nombres del login anterior ({ email, password }) para no romper a quien ya lo usaba.
const nombresAnteriores = (cuerpo: unknown) => {
  if (!cuerpo || typeof cuerpo !== 'object') return cuerpo;
  const b = cuerpo as Record<string, unknown>;
  return {
    correo_electronico: b.correo_electronico ?? b.email,
    contrasena: b.contrasena ?? b.password,
    identificador_dispositivo: b.identificador_dispositivo,
  };
};

export const loginSchema = z.preprocess(
  nombresAnteriores,
  z.object({
    correo_electronico: correo,
    // En el login no se exige el largo mínimo: solo que venga algo.
    contrasena: z.string({ error: 'La contraseña es obligatoria' }).min(1).max(128),
    identificador_dispositivo: dispositivo,
  }),
);

export const refreshSchema = z.object({
  refresh_token: z.string({ error: 'Falta refresh_token' }).min(20).max(200),
});

export const verificarSchema = z.object({
  correo_electronico: correo,
  codigo: z
    .string({ error: 'Escribe el código' })
    .trim()
    .regex(/^\d{6}$/, 'El código tiene 6 dígitos'),
  // La contraseña con la que se registró la cuenta (ver verificarCorreo).
  contrasena: z.string({ error: 'Escribe tu contraseña' }).min(1, 'Escribe tu contraseña').max(128),
  identificador_dispositivo: dispositivo,
});

export const reenviarSchema = z.object({ correo_electronico: correo });

export const recuperarSchema = z.object({ correo_electronico: correo });

export const restablecerSchema = z.object({
  token: z.string({ error: 'Falta el token' }).trim().min(20, 'Token inválido').max(100, 'Token inválido'),
  contrasena_nueva: z
    .string({ error: 'La contraseña es obligatoria' })
    .min(8, 'La contraseña debe tener al menos 8 caracteres')
    .max(128, 'La contraseña es demasiado larga'),
});

export type RegistroInput = z.infer<typeof registroSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerificarInput = z.infer<typeof verificarSchema>;
export type RestablecerInput = z.infer<typeof restablecerSchema>;
