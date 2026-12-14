# Rebin v2 — API (backend)

Backend de Rebin. El panel de administración (frontend) está en su propio repositorio, en la carpeta `API-web_Eco-reciclaje1`.

| Carpeta | Qué es | Origen |
|---|---|---|
| `src/` | Web API (Node.js + Express + TypeScript + PostgreSQL) | Login de Joaquín + puntos, materiales y entidades de la API anterior |
| `db/migrations/` | Migraciones SQL de la base | Nuevas (se pueden repetir sin perder datos) |
| `tests/` | Pruebas automáticas (vitest + supertest) | Login de Joaquín + puntos y panel |

## Con Docker (API + base de datos)

Necesitas Docker Desktop y el archivo `.env` (copia `.env.example` y completa al menos `JWT_SECRET`).

```powershell
docker compose up -d --build     # API en http://localhost:3000, PostgreSQL en localhost:5434
docker compose exec api node dist/scripts/seed-admin.js   # primer administrador (ADMIN_EMAIL y ADMIN_PASSWORD del .env)
docker compose logs -f api       # ver la consola de la API
docker compose down              # apagar (los datos quedan en el volumen rebin-datos)
```

Al arrancar, el contenedor aplica las migraciones. Dentro de Docker, `DATABASE_URL`, `DB_SSL`, `PORT` y `CORS_ORIGIN` los fija `docker-compose.yml` (base del contenedor `db`, puerto 3000 y panel en `http://localhost:5173`); el resto se lee del `.env`.

Después levanta el panel desde su carpeta: `cd ..\API-web_Eco-reciclaje1; docker compose up -d --build` → http://localhost:5173

La API se conecta directo a PostgreSQL (`DATABASE_URL`), que puede ser el Supabase del equipo o una base local.
El inicio de sesión es propio: contraseñas con argon2id, verificación del correo con un código de 6 dígitos y tokens JWT con refresh rotativo. **Ya no se usa Supabase Auth.**

## Empezar

Necesitas Node.js 20.19 o superior.

```powershell
npm install
Copy-Item .env.example .env      # y completa DATABASE_URL y JWT_SECRET
npm run db:migrate               # crea o completa las tablas
npm run db:seed-admin            # crea el primer administrador (usa ADMIN_EMAIL y ADMIN_PASSWORD del .env)
npm run dev                      # API en http://localhost:3000
```

Panel de administración: ver el README de `API-web_Eco-reciclaje1`.

Entra al panel con la cuenta de `db:seed-admin`. Solo entran cuentas con rol `administrador` (el único rol de panel).

Otra forma de tener cuenta de administrador: pon tu correo en `ADMIN_CORREOS` (en `.env`), crea la cuenta en `/crear-cuenta` y confirma el código. Al confirmarlo quedas como administrador y el panel te lleva directo a **Puntos de reciclaje**. Solo los correos de esa lista reciben el rol, y si alguien registra antes tu correo con otra contraseña, al confirmarlo tú la cuenta queda con la tuya.

### Base de datos local con Docker (opcional)

```powershell
docker run -d --name rebin-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=rebin -p 127.0.0.1:5432:5432 postgres:17-alpine
```

Con `DATABASE_URL=postgres://postgres:postgres@localhost:5432/rebin` y `DB_SSL=false`, `npm run db:migrate` crea todo el esquema y algunos datos de ejemplo.

## Migraciones

| Archivo | Cuándo se aplica | Qué hace |
|---|---|---|
| `0001_esquema_base.sql` | Solo en una base nueva | Tablas de usuarios, roles, entidades, materiales y puntos |
| `0002_datos_base.sql` | Solo en una base nueva | Roles, materiales y puntos de ejemplo |
| `0003_login.sql` | Siempre | Columnas de login en `usuario`, tablas `codigo_verificacion` y `refresh_token`, roles `ciudadano` y `administrador`. Copia el correo de las cuentas antiguas desde `auth.users` |
| `0004_panel.sql` | Siempre | Columna `actualizado_en` en `punto_reciclaje` |
| `0005_seguridad.sql` | Siempre | Columnas `intentos_fallidos` y `bloqueado_hasta` en `usuario` y tabla `auditoria` (con la misma forma que en la base del equipo: `tabla`, `registro_id`, `antes`, `despues`, `ip`, `fecha`), y la tabla nueva `token_recuperacion` (cerrada a `anon` y `authenticated`). Solo agrega lo que falta: si ya existen en la base del equipo, no las toca |
| `0006_reglas_depositos.sql` | Siempre | En una base nueva crea `nivel`, `regla_puntuacion`, `reciclaje`, `movimiento_punto` y las tablas de canjes, reportes y tickets con la misma forma que en la nube. En la nube solo **agrega**: `nivel.descripcion`; `activa`, `creado_en` y `reemplaza_a` en `regla_puntuacion`; `foto_url`, `foto_hash`, `latitud_captura`, `longitud_captura`, `peso_kg` y `regla_puntuacion_id` en `reciclaje`; y dos índices únicos en `movimiento_punto` (un crédito y un descuento por depósito). No cambia tipos, restricciones ni datos |

Si la tabla `usuario` ya existe (el Supabase del equipo), `0001` y `0002` se saltan. Las otras solo **agregan** lo que falta: no borran ni cambian datos existentes.

> `0006` se revisó contra el Supabase del equipo el 2026-12-13 (solo lectura): mismos nombres de columnas, `estado_validacion` = `aprobado | en_revision | rechazado`, `tipo_movimiento` como enum y descuento con `reciclaje_personal` negativo, igual que `api_revisar_reciclaje`. En ese momento no había movimientos duplicados, así que los índices únicos se pueden crear.
>
> ⚠️ **Antes de ejecutar `db:migrate` sobre el Supabase compartido**, acuérdalo con el equipo y haz un respaldo. La migración permite cuentas sin `auth_id` y crea un índice único por correo (si hay correos repetidos, falla sin aplicar ese cambio).
>
> **Cuentas antiguas de Supabase Auth (login de la versión anterior):** con `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en el `.env`, entran con su contraseña de siempre. La API la comprueba en Supabase la primera vez, la guarda como propia (argon2id) y desde entonces ya no consulta a Supabase. Sin esas variables, `npm run db:seed-admin` con su correo le asigna una contraseña nueva y mantiene sus roles.

## Endpoints (`/api/v1`)

Errores siempre con la forma `{ "error": { "codigo", "mensaje", "detalles" } }`.

### Públicos

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/salud` (también `/salud` sin prefijo) | `{ estado, base_de_datos }` |
| GET | `/puntos?pagina=1&limite=25` | `{ datos[], paginacion: { pagina, limite } }` |
| GET | `/puntos/:id` | `{ datos }` o 404 |
| GET | `/puntos/:id/materiales` | `{ datos[] }` o 404 |
| GET | `/materiales` | `{ datos[] }` |
| GET | `/entidades` | `{ datos[] }` |

### Cuentas (`/auth`)

| Método | Ruta | Envía | Respuesta |
|---|---|---|---|
| POST | `/auth/registro` | `{ nombre_usuario, correo_electronico, contrasena }` | 201 `{ correo_electronico, codigo_enviado, ... }` (envía el código por correo) |
| POST | `/auth/verificar-correo` | `{ correo_electronico, codigo }` | `{ usuario, sesion }` |
| POST | `/auth/reenviar-codigo` | `{ correo_electronico }` | 204 |
| POST | `/auth/login` | `{ correo_electronico, contrasena }` (también `{ email, password }`, como antes) | `{ usuario, sesion: { access_token, refresh_token, expires_in } }` |
| POST | `/auth/recuperar-contrasena` | `{ correo_electronico }` | 204 siempre, exista o no el correo. Envía un enlace `FRONTEND_URL/restablecer-contrasena#token=...` |
| POST | `/auth/restablecer-contrasena` | `{ token, contrasena_nueva }` | 204. El token sirve una vez y vence a los `RECUPERACION_TTL_MIN` minutos; cierra todas las sesiones y quita el bloqueo. 422 `TOKEN_INVALIDO` o contraseña débil (esta última no gasta el token) |
| POST | `/auth/refresh` (o `/auth/refrescar`, como antes) | `{ refresh_token }` | `{ access_token, refresh_token, expires_in }` |
| POST | `/auth/logout` | `{ refresh_token }` | 204 |
| POST | `/auth/logout-todo` | Bearer | 204 |
| GET | `/auth/me` | Bearer | `{ usuario }` |

**Bloqueo por intentos:** tras `LOGIN_MAX_INTENTOS` (5) contraseñas incorrectas seguidas, la cuenta queda bloqueada `LOGIN_BLOQUEO_MIN` (15) minutos y `/auth/login` responde 429 aunque la contraseña sea la correcta. Entrar bien o restablecer la contraseña reinicia el contador. El mensaje es el mismo del límite por correo, para no revelar qué cuentas existen.

### Solo administradores (Bearer con rol `administrador`)

| Método | Ruta | Para qué |
|---|---|---|
| POST | `/puntos` | Crear punto (`nombre_punto`, `direccion_completa`, `comuna`, `coordenada_latitud`, `coordenada_longitud`, `entidad_administradora_id`, `materiales[]`) |
| POST | `/puntos/:id/desactivar` | Dejarlo `fuera_servicio` |
| POST | `/puntos/:id/reactivar` | Volver a `operativo` (409 si no estaba desactivado) |
| GET | `/admin/me` | Comprobar acceso al panel |
| GET | `/admin/puntos` | Lista del panel con filtros: `pagina`, `por_pagina`, `orden`, `buscar`, `estado_operativo`, `comuna`, `categoria_residuo_id` |
| GET | `/admin/categorias` | Materiales para los filtros |
| GET | `/admin/entidades` | Entidades, paginadas |

Sin sesión responde 401; con sesión pero sin rol de administrador, 403. El rol se confirma en la base en **cada** petición: si le quitan el rol o desactivan la cuenta, pierde el acceso al instante. En cambio, un rol **nuevo** aparece en el próximo login o renovación del token.

### Usuarios y administradores (solo administradores)

| Método | Ruta | Para qué |
|---|---|---|
| GET | `/admin/usuarios` | Lista paginada: `pagina`, `por_pagina`, `orden` (`nombre`, `correo`, `id`, con `-` para invertir), `buscar` (nombre o correo), `rol`, `activo` (`true`/`false`) |
| GET | `/admin/usuarios/:id` | Detalle: roles, estado, bloqueo, intentos y últimos 20 movimientos de auditoría |
| POST | `/admin/usuarios/:id/desactivar` | Desactiva la cuenta y cierra sus sesiones (409 si es uno mismo o el último administrador) |
| POST | `/admin/usuarios/:id/activar` | Reactiva la cuenta y le quita el bloqueo |
| POST | `/admin/usuarios/:id/roles` | Da el rol: cuerpo `{ "rol": "administrador" }` o `{ "rol_id": 2 }`. 201; 409 si ya lo tiene o la cuenta está desactivada; 422 `ROL_NO_GESTIONABLE` con otro rol |
| DELETE | `/admin/usuarios/:id/roles/:rol` | Quita el rol (`:rol` = `administrador` o su `rol_id`, porque `usuario_rol` no tiene id propio) (409 `ULTIMO_ADMINISTRADOR` si dejaría al sistema sin administradores activos) |

### Reglas de puntuación y niveles (F3-07, solo administradores)

| Método | Ruta | Para qué |
|---|---|---|
| GET | `/admin/reglas` | Lista con filtros `categoria_residuo_id`, `entidad_administradora_id` (id o `general`), `activa` (`true`/`false`), `vigente_en` (fecha), `pagina`, `por_pagina` |
| GET | `/admin/reglas/vista-previa?categoria_residuo_id=&cantidad=&fecha=&entidad_administradora_id=` | Qué regla se aplicaría y cuántos puntos daría. Primero busca la de la entidad, luego la general |
| POST | `/admin/reglas` | Crear: `categoria_residuo_id`, `entidad_administradora_id?`, `puntos_unitarios`, `fecha_inicio_vigencia?` (por defecto hoy), `fecha_fin_vigencia?`. 409 `REGLA_TRASLAPADA` (con `detalles.traslapa_con`) si choca con otra activa de la misma categoría y entidad; 422 `VIGENCIA_EN_EL_PASADO` |
| GET / PATCH | `/admin/reglas/:id` | Ver o editar. Si la regla ya empezó y cambian los puntos, **no se reescribe**: se cierra ayer y se crea una versión nueva desde hoy (`versionada: true`, `reemplaza_a`), para que los depósitos pasados mantengan su cálculo |
| POST | `/admin/reglas/:id/desactivar` · `/reactivar` | Activar o desactivar (409 si ya estaba así o si traslapa al reactivar) |
| GET | `/admin/niveles` | Niveles por puntos mínimos |
| PATCH | `/admin/niveles/:id` | Cambiar `nombre`, `puntos_minimos` o `descripcion` (409 `NIVEL_DUPLICADO`; el primer nivel debe partir en 0) |

Las fechas de vigencia se comparan en hora de Chile (`America/Santiago`). Crear y editar reglas se hace con un bloqueo para que dos administradores no creen reglas traslapadas a la vez.

### Depósitos dudosos (F3-08, solo administradores)

| Método | Ruta | Para qué |
|---|---|---|
| GET | `/admin/depositos` | Cola paginada. `estado` = `por_revisar` (= `en_revision`, por defecto), `en_revision`, `aprobado`, `rechazado` o `todos`; filtros `punto_reciclaje_id`, `usuario_id`, `desde`, `hasta`, `con_senales=true` |
| GET | `/admin/depositos/:id` | Detalle con señales, URL firmada de la foto (`foto_url_firmada`) e historial del usuario |
| POST | `/admin/depositos/:id/aprobar` | Aprueba y acredita los puntos si aún no estaban acreditados |
| POST | `/admin/depositos/:id/rechazar` | `{ motivo }` (mínimo 3 letras). Si los puntos ya estaban acreditados, crea un movimiento `reciclaje_personal` **negativo** con el mismo `id_referencia`, igual que `api_revisar_reciclaje` (el saldo puede quedar negativo si ya los gastó) |
| POST | `/admin/depositos/lote` | `{ ids: [...] (hasta 100), accion: "aprobar" \| "rechazar", motivo? }`. Cada id va en su propia transacción y responde el resultado por id |
| GET | `/admin/usuarios/:id/depositos` | Historial de depósitos de un usuario |

Solo se revisan depósitos `en_revision`; uno ya revisado responde 409 `DEPOSITO_YA_REVISADO`. Los índices únicos de `movimiento_punto` impiden acreditar o revertir dos veces el mismo depósito, aunque lleguen dos clics a la vez.

**Señales** (se calculan al consultar, no se guardan): distancia entre la captura y el punto mayor a **200 m**; más de **10 depósitos** del mismo usuario en 24 h; **foto repetida** (mismo `foto_hash` en otro depósito); cantidad mayor a **3 veces la mediana** de la categoría (con al menos 5 depósitos de muestra). Los umbrales vienen en la respuesta (`umbrales`) y están en `src/services/depositos.service.ts`.

**Fotos:** si `foto_url` es una ruta del bucket, la API la firma con `SUPABASE_SERVICE_ROLE_KEY` por `FOTOS_URL_MINUTOS` (10) minutos. Sin esa variable, `foto_url_firmada` es `null` y el panel muestra que no hay foto. Una URL `http(s)` se devuelve tal cual.

> **Lo que falta en la app (no en el panel):** hoy `app_registrar_reciclaje` guarda todo como `aprobado`, no guarda foto, ubicación ni kilos, y elige la regla solo por categoría (ignora `activa` y la entidad). Mientras no cambie: la cola queda vacía hasta que algo marque depósitos `en_revision`, solo funcionan las señales de frecuencia y cantidad atípica, los kilos salen en 0, y **desactivar una regla o crear una por entidad no cambia los puntos que da la app** (cerrar su vigencia sí).
>
> No se llama a `api_revisar_reciclaje` de Supabase por la misma razón que `api_exigir_administrador()` (ver al final): usa `auth.uid()`, que con esta API sería nulo. La lógica equivalente vive en `depositos.service.ts`.

### Estadísticas (F3-18, solo administradores)

Todas aceptan `desde`, `hasta` (por defecto los últimos 30 días, hora de Chile), `entidad_administradora_id` y `formato=csv` (descarga `rebin-{ruta}-{desde}_{hasta}.csv`, separado por `;`, con BOM para Excel y protegido contra fórmulas).

| Ruta | Qué entrega |
|---|---|
| `/admin/estadisticas/resumen` | Usuarios activos, reciclajes, artículos, kilos, puntos emitidos y canjeados, y la foto de hoy: reportes abiertos, tickets pendientes y depósitos por revisar |
| `/admin/estadisticas/reciclaje` | Reciclajes, artículos y kilos por categoría y periodo (`agrupar` = `dia`, `semana` o `mes`; por día, máximo 366 días) |
| `/admin/estadisticas/puntos` | Puntos emitidos y canjeados por periodo (los periodos sin datos vienen en 0) |
| `/admin/estadisticas/beneficios` | Beneficios más canjeados (`limite`, por defecto 10) |
| `/admin/estadisticas/reportes` | Reportes abiertos por tipo y estado, y creados en el periodo |

Definiciones: los depósitos **rechazados no cuentan**. *Emitidos* = puntos de depósitos + recompensas de logros (estas solo sin filtro de entidad, porque no pertenecen a una). *Canjeados* = costo de los canjes `aprobado` o `entregado`. *Abiertos* y *pendientes* son una foto del momento, no del periodo.

### Auditoría

Las acciones sensibles quedan en la tabla `auditoria` (quién, qué, sobre qué tabla y registro, IP, fecha e id de la petición dentro de `despues`): crear, desactivar y reactivar puntos; activar y desactivar usuarios; dar y quitar el rol; cerrar todas las sesiones; bloqueo de cuenta; pedir y completar una recuperación de contraseña; crear, editar, versionar, activar y desactivar reglas; editar niveles; y aprobar y rechazar depósitos. Los cambios de estado guardan el valor anterior en `antes` y el nuevo en `despues`. Se guarda en la misma transacción que la acción: si la acción falla, no queda registro. Nunca se guardan contraseñas, códigos ni tokens.

### Límites y logs

- Acciones sensibles: máximo `LIMITE_SENSIBLES_POR_15MIN` (30) por **usuario** cada 15 minutos, en total entre todas; luego responde 429 `DEMASIADOS_INTENTOS`.
- Cada respuesta lleva `X-Request-Id` (el panel puede leerlo) y cada petición deja una línea JSON en el log con ese id, la ruta (sin query), el estado, la duración y el usuario. El mismo id queda en `auditoria.despues.peticion_id` y en los eventos de seguridad, para seguir un caso de punta a punta.
- Cabeceras de seguridad con `helmet`.

## Pruebas

Usan una base **descartable**: la borran y la recrean. Nunca apuntes `DATABASE_URL_TEST` a una base con datos reales.

```powershell
docker run -d --name rebin-test-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=rebin_test -p 127.0.0.1:5432:5432 postgres:17-alpine
$env:DATABASE_URL_TEST = "postgres://postgres:postgres@localhost:5432/rebin_test"
npm test
npm run typecheck
npm run audit        # npm audit: falla si hay vulnerabilidades altas o críticas
```

`tests/permisos.test.ts` recorre todas las rutas de administrador (incluidas reglas, depósitos y estadísticas) y comprueba 401 sin sesión y 403 sin el rol.

## Correo

Sin `SMTP_HOST`, en desarrollo los códigos se envían a Ethereal (correos de prueba) y el enlace para verlos sale en la consola. En producción `SMTP_HOST` es obligatorio. Para probar la configuración SMTP: `npm run smtp:probar`.

## Cambios respecto de la API anterior

- Las rutas públicas mantienen sus respuestas. Los datos inválidos responden **422** `DATOS_INVALIDOS` (antes 400 `VALIDACION_INVALIDA`).
- Las escrituras ya no dependen de `REBIN_ESCRITURAS_LOCALES/COMPARTIDAS` ni de funciones SQL de Supabase: las protege la sesión de administrador.
- Se quitaron el panel HTML anterior (`web/`), la configuración de Supabase local, los scripts `preparar-*` y las pruebas antiguas. Quedan en la rama `respaldo/2026-11-29` y en el historial de git.

## Permisos y la base del equipo (leer antes de apuntar a Supabase)

- `requerirAdministrador` aplica la misma regla que `api_exigir_administrador()` (cuenta **activa** con el rol `administrador`), pero **no llama a esa función**: ella identifica a la persona con `auth.uid()` de Supabase Auth, y esta API usa sus propios tokens y se conecta con un rol de servicio, así que `auth.uid()` sería siempre nulo y rechazaría a todos. La comprobación se hace por `usuario_id` en cada petición.
- Las funciones `api_*` (crear/desactivar puntos, revisar reciclajes, validar canjes…) son la vía de Supabase Auth. Esta API escribe las mismas tablas directamente y deja su propio registro en `auditoria` con las mismas columnas.
- La única tabla nueva es `token_recuperacion`. Si el equipo prefiere mantener todo el SQL de la base en `backend/eco_reciclaje`, copien `db/migrations/0005_seguridad.sql` allí con su número y su prueba en `pruebas/`.
