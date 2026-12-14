/**
 * Roles con acceso al panel y a las escrituras. En la base existe un solo rol de panel: "administrador"
 * (los otros son "ciudadano" y "trabajador"). Coincide con lo que exige api_exigir_administrador().
 */
export const ROLES_ADMIN = ['administrador'] as const;
