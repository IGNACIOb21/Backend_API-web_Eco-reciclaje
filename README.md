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
| `0005_catalogos.sql` | Siempre | Completa `icono`, `correo_contacto` y `activo` para catálogos; equivalente de desarrollo a `backend/eco_reciclaje/16_estado_catalogos.sql` |
| `0006_puntos_qr.sql` | Siempre | Compatibilidad de desarrollo: horario/contacto, QR y auditoría. La base oficial ya tiene esas estructuras desde F1-04/F1-05 |
| `0007_beneficios_vigencia.sql` | Siempre | Crea el catálogo de beneficios en desarrollo si falta; añade URL de imagen, fechas y restricciones. La app requiere además el SQL oficial `17_beneficios_vigencia.sql` |
| `0008_alertas_mantenimiento.sql` | Si existen reportes y tickets | F3-10: responsable y estado previo del punto para alertas; índice único de ticket por reporte. En la base nueva mínima se omite hasta instalar el esquema oficial. En la base oficial usar también `18_alertas_mantenimiento.sql` |
| `0009_moderacion.sql` | Si existen calificaciones | F3-11: tabla e índice de alertas únicas por comentario/usuario. En la base oficial aplicar también `19_moderacion_calificaciones.sql` para añadir el id en el RPC de la app |
| `0010_sugerencias_tipo.sql` | Siempre, en transacción separada | F4-07: añade `sugerencia_punto` al enum de notificaciones; en la base oficial aplicar también `20_notificacion_sugerencia.sql` fuera de una transacción |
| `0011_sugerencias.sql` | Después de `0010` | Tablas e índice de desarrollo para sugerencias y notificaciones; el esquema oficial ya contiene las tablas |
| `0012_gamificacion.sql` | En bases mínimas de desarrollo | F3-13: crea `mision`, `meta_comuna` y `logro` si faltan; el esquema oficial ya las contiene desde `12_tablas_panel.sql` y `06_logros.sql` |
| `0013_eventos.sql` | En bases mínimas de desarrollo | F3-16: crea eventos e inscripciones si faltan; añade lugar y cupos. En la base oficial aplicar `21_eventos_cupos.sql` |
| `0014_servicios.sql` | En bases mínimas de desarrollo | F3-19: crea la tabla de servicios si falta; el esquema oficial ya la contiene |
| `0015_config_gamificacion.sql` | En bases mínimas de desarrollo | F3-13: ajustes tipados de misiones. En la base oficial aplicar `24_config_gamificacion.sql` después de 22 y 23 |
| `0016_eventos_aforo.sql` | Después de `0013` | F3-16: triggers para inscripciones concurrentes y reducción de aforo. En la base oficial aplicar `25_eventos_aforo.sql` después de 21 |

Si la tabla `usuario` ya existe (el Supabase del equipo), `0001` y `0002` se saltan. Las otras solo **agregan** lo que falta: no borran ni cambian datos existentes.

> `0006` se revisó contra el Supabase del equipo el 2026-12-13 (solo lectura): mismos nombres de columnas, `estado_validacion` = `aprobado | en_revision | rechazado`, `tipo_movimiento` como enum y descuento con `reciclaje_personal` negativo, igual que `api_revisar_reciclaje`. En ese momento no había movimientos duplicados, así que los índices únicos se pueden crear.
>
> ⚠️ **Antes de ejecutar `db:migrate` sobre el Supabase compartido**, acuérdalo con el equipo y haz un respaldo. La migración permite cuentas sin `auth_id` y crea un índice único por correo (si hay correos repetidos, falla sin aplicar ese cambio).
>
> **Cuentas antiguas de Supabase Auth (login de la versión anterior):** con `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en el `.env`, entran con su contraseña de siempre. La API la comprueba en Supabase la primera vez, la guarda como propia (argon2id) y desde entonces ya no consulta a Supabase. Sin esas variables, `npm run db:seed-admin` con su correo le asigna una contraseña nueva y mantiene sus roles.

### Gestión de puntos y QR (F3-01)

Todas las rutas siguientes requieren el rol administrador; F2-05 definirá el
alcance final por entidad. No se cambia ni se borra el QR al desactivar puntos.

| Método | Ruta | Para qué |
|---|---|---|
| GET | `/api/v1/admin/puntos/:id` | Detalle para edición, con horario/contacto y materiales, sin secreto QR |
| PATCH | `/api/v1/admin/puntos/:id` | Editar datos, horario JSON, contacto y/o reemplazar materiales |
| GET | `/api/v1/admin/puntos/:id/qr` | Ver código, contenido del QR y fecha; `Cache-Control: no-store` |
| POST | `/api/v1/admin/puntos/:id/qr/rotar` | Renovar secreto y dejar constancia en auditoría sin registrar el secreto |

El contenido es `rebin://punto/<codigo>?s=<secreto>&id=<id>`. Trátalo como
credencial: no registrarlo en logs, no ponerlo en rutas públicas y no incluirlo
en la auditoría. Crear, editar, desactivar y reactivar puntos dejan registro de
auditoría con el usuario del JWT. Como `api_rotar_qr` requiere `auth.uid()` de
Supabase Auth, esta API JWT hace la rotación autorizada directamente en SQL
dentro de una transacción; no llama esa función sin contexto.

Esta rama necesita aún pruebas de integración con PostgreSQL y la revisión de
permisos F2-05. La representación visual y descarga del QR corresponden a F4-05.
No ejecutar migraciones sobre la base compartida sin coordinación y respaldo.

### Catálogos del panel (F3-02, en desarrollo)

Las rutas administrativas requieren un token con rol `administrador` o `super_admin`.
Este control es provisional hasta integrar los permisos de F2-05.

| Método | Ruta | Cuerpo |
|---|---|---|
| POST | `/api/v1/admin/categorias` | `nombre_categoria`, `codigo`, `codigo_color` (`#RRGGBB`); opcionales `icono`, `descripcion_categoria`, `destino_reciclaje` |
| PATCH | `/api/v1/admin/categorias/:id` | Uno o más de esos campos |
| POST | `/api/v1/admin/entidades` | `nombre_entidad`, `tipo_entidad`; opcional `correo_contacto` |
| PATCH | `/api/v1/admin/entidades/:id` | Uno o más de esos campos |
| POST | `/api/v1/admin/categorias/:id/desactivar` o `/reactivar` | Sin cuerpo; conserva el registro |
| POST | `/api/v1/admin/entidades/:id/desactivar` o `/reactivar` | Sin cuerpo; conserva el registro |

Las rutas y consultas SQL tienen pruebas aisladas; todavía necesitan pruebas
de integración contra PostgreSQL y conexión con las pantallas del panel.
La baja lógica conserva los datos históricos; los listados públicos omiten los
catálogos inactivos y el alta de puntos no acepta catálogos desactivados.
Los listados administrativos sí los muestran. Falta integrar la política en
los consumidores de la app móvil y los permisos definitivos de F2-05.
No aplicar la migración nueva a la base compartida sin revisión y respaldo.

Para el selector de eventos, `GET /admin/entidades` acepta `buscar` (nombre,
máximo 100 caracteres) además de `pagina` y `por_pagina`; `GET /admin/puntos`
acepta `entidad_administradora_id` junto a `buscar`. Ambos filtran antes de
paginar y tratan `%` y `_` como texto en la búsqueda. Se probaron en un
esquema PostgreSQL temporal con más de 100 puntos; no cambian el alcance
provisional de los roles.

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
## Avance local F3-09

`GET /api/v1/admin/beneficios`, `GET /api/v1/admin/canjes?estado=pendiente`
y `GET /api/v1/admin/canjes/:id` ofrecen listados paginados y detalle para
administradores, con validación de filtros. `POST /api/v1/admin/beneficios`,
`PATCH /api/v1/admin/beneficios/:id` y las rutas `POST .../:id/desactivar`
y `POST .../:id/reactivar` gestionan los campos presentes en la tabla, en
transacción con auditoría.

Los beneficios aceptan `imagen_url` (HTTP/HTTPS, hasta 2048 caracteres),
`vigencia_inicio` y `vigencia_fin` (ISO 8601 con zona horaria, por ejemplo
`2026-12-31T23:59:59-03:00`). Son opcionales al crear; `null` elimina la imagen
o deja esa fecha sin límite. En PATCH los campos omitidos se conservan.
Se rechaza un fin anterior al inicio, incluso al editar una sola fecha contra
la otra almacenada. El listado administrativo incluye esos tres campos y
también beneficios futuros/vencidos para poder gestionarlos.

El archivo oficial `Eco_Reciclaje/backend/eco_reciclaje/17_beneficios_vigencia.sql`
actualiza el catálogo `app_beneficios()` para ocultar beneficios fuera de vigencia
y agrega un trigger que impide emitir nuevos canjes fuera de fecha. Conserva
la firma de esa función y permite entregar/cancelar canjes ya emitidos.
La API administra una URL de imagen, no sube archivos. Su visualización en la
app requiere adaptar el cliente; no se agregó una columna al contrato RPC
existente de la app.

| Método | Ruta | Cuerpo y resultado |
|---|---|---|
| POST | `/api/v1/admin/canjes/:id/validar` | `{ "codigo": "ABC12345" }`: exige el código del canje solicitado y marca entregado con actor y fecha |
| POST | `/api/v1/admin/canjes/:id/cancelar` | `{ "motivo": "Sin disponibilidad" }`: cancela y devuelve el cargo histórico; responde `datos.puntos_devueltos` |

Ambas operaciones aceptan únicamente canjes `pendiente` o `aprobado`, bloquean
la misma fila con `FOR UPDATE` y guardan la auditoría en la misma transacción.
Una repetición o una transición incompatible responde 409; código incorrecto
o cuerpo inválido, 422; canje inexistente, 404.
El actor procede del JWT, nunca del cuerpo. Las rutas conservan la protección
actual para `administrador` y `super_admin`.

La devolución se calcula con los movimientos `canje_beneficio` del usuario y
canje, no con el costo actual del beneficio. Un canje sin cargo se cancela con
devolución cero. Si existe una devolución previa, se rechaza la operación.
El stock oficial es una capacidad: la app descuenta los canjes no cancelados ni
rechazados; cancelar libera un cupo sin incrementar `cantidad_disponible`.

Las funciones oficiales `api_validar_canje`/`api_cancelar_canje` requieren
`auth.uid()` de Supabase; estas rutas realizan SQL transaccional equivalente
con el actor del JWT propio, sin invocarlas con un contexto de sesión falso.

### Pruebas F3-09

- Aisladas: `npx vitest run tests/canjes-admin.test.ts tests/canjes-admin-consultas.test.ts`.
- PostgreSQL temporal en Windows (requiere `initdb` y `pg_ctl` en PATH):
  `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probar-canjes-aislado.ps1`.
  La política de ejecución se establece solo para ese proceso. El script crea
  una instancia en un directorio temporal nuevo, usa un puerto libre y una
  contraseña aleatoria, ejecuta las tres suites y apaga/elimina esa instancia.
- Alternativa en una base de pruebas explícita: definir `CANJES_DATABASE_URL_TEST`
  y ejecutar `npx vitest run tests/canjes-transacciones.test.ts`.
  La suite crea y elimina únicamente un esquema aleatorio propio; sin esa
  variable se omite. Usa un subconjunto de tablas/constraints de fase 1.
- Se verifican concurrencia (cancelar/cancelar y entregar/cancelar), devolución
  única, cargo histórico, ausencia de cargo, rollback por fallo de auditoría,
  persistencia de imagen/fechas y PATCH parciales sin pérdida de campos.
- Si existe el repositorio hermano `Eco_Reciclaje`, el script usa automáticamente
  `17_beneficios_vigencia.sql` y su prueba SQL. En otra ubicación, establecer
  `F309_SQL_OFICIAL` con la carpeta `backend/eco_reciclaje`. Se sustituye únicamente
  el namespace `public` por el esquema aleatorio de pruebas; se verifica que
  las migraciones puedan ejecutarse dos veces. Si no se indica la carpeta,
  se omite solo la prueba del catálogo/trigger oficial.

**Pendiente para cerrar la tarjeta:** aplicar el SQL oficial al entorno acordado,
integrar permisos por entidad de F2-05 y el alta de canjes de F3-07, conectar las
pantallas F4-09 y validar el flujo completo con la app y el esquema oficial.
Las pruebas temporales no equivalen a esa validación de punta a punta.

## Avance local F3-10: reportes y alertas

Rutas administrativas con JWT (`administrador`/`super_admin`):

| Método | Ruta | Resultado |
|---|---|---|
| GET | `/admin/reportes?pagina&por_pagina&estado` | Reportes paginados, con `foto_disponible` y ticket asociado |
| POST | `/admin/reportes/:id/alerta` | Crea un ticket único y pone el reporte `en_revision` |
| GET | `/admin/alertas?pagina&por_pagina&estado&urgente` | Bandeja paginada, urgentes primero (`danio_estructura`); `urgente=true` filtra |
| GET | `/admin/alertas/administradores?pagina&por_pagina&buscar` | Administradores activos asignables, por nombre o ID; solo ID y nombre |
| GET | `/admin/alertas/:id` | Detalle del ticket y reporte |
| PATCH | `/admin/alertas/:id` | `{ "notas_mantenimiento": "..." }`, solo si está abierto |
| POST | `/admin/alertas/:id/asignar` | `{ "administrador_id": 2 }`, solo si está pendiente |
| POST | `/admin/alertas/:id/iniciar` | `{ "nota": "..." }`, solo el asignado |
| POST | `/admin/alertas/:id/resolver` | `{ "nota": "..." }`, solo el asignado |

Crear/asignar/iniciar/resolver se ejecutan en transacción con auditoría y actor
del JWT. Iniciar cambia el punto a `mantenimiento` y guarda su estado anterior;
resolver restaura el estado si no quedan otras alertas en proceso y el punto
sigue en mantenimiento. Un punto puesto `fuera_servicio` mientras tanto no se
reactiva. Las transiciones repetidas responden 409; no se permiten puntos fuera
de servicio al iniciar.

**Foto:** se devuelve solo `foto_disponible`, nunca `ruta_foto` privada. La URL
firmada, su expiración y el permiso de lectura esperan la integración F2-07;
no se inventa una URL pública. Los permisos por entidad esperan F2-05.
Antes de aplicar `0008` o `18` a la base acordada, revisar duplicados de
`ticket_mantenimiento.reporte_punto_id`: el índice único fallaría si los hay.

Verificación: `npx vitest run tests/alertas-rutas.test.ts` y
`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probar-canjes-aislado.ps1`.
La segunda orden ejecuta también los casos F3-10 en un esquema aislado de una
instancia PostgreSQL temporal. Faltan la integración con F4-10, fotos firmadas,
permisos por entidad y una prueba de punta a punta con la base oficial.

## Avance local F3-11: moderación de calificaciones

| Método | Ruta | Uso |
|---|---|---|
| GET | `/admin/moderacion?estado=pendiente&pagina=1&por_pagina=20` | Lista comentarios paginados, pendientes con más alertas primero; `conteos` incluye pendientes/mantenidos/ocultos |
| POST | `/admin/moderacion/:id/mantener` | Mantiene un comentario pendiente y registra actor y fecha |
| POST | `/admin/moderacion/:id/ocultar` | `{ "motivo": "..." }` obligatorio (hasta 50 caracteres), registra actor y fecha |
| POST | `/calificaciones/:id/alertar` | Usuario autenticado envía `{ "motivo": "..." }` (hasta 500 caracteres), una sola alerta por usuario/comentario |

El endpoint de alertas rechaza la propia calificación y las opiniones ocultas.
Las acciones de moderación solo aceptan comentarios pendientes; bloquean la
fila, auditan dentro de la misma transacción y no borran las calificaciones.
Los conteos excluyen calificaciones sin comentario. En el SQL oficial
`19_moderacion_calificaciones.sql`, `app_opiniones_punto` incorpora `id` a cada
opinión y omite las ocultas **también del conteo de etiquetas**. La tabla nueva tiene RLS
activado y no concede acceso directo a `anon` ni `authenticated`; las alertas
de esta API usan su propio JWT, **no** el token de Supabase de la app.

Pruebas: `npx vitest run tests/moderacion-rutas.test.ts` y el script aislado
anterior, que incluye PostgreSQL y la prueba SQL oficial en un esquema temporal.
**Pendiente:** conectar el cliente de la app a un mecanismo autorizado para
alertar opiniones, integrar F4-10 y F2-05, y validar en el entorno acordado.
No se aplicaron migraciones en la base compartida.

## Avance local F4-07: revisión de sugerencias de puntos

| Método | Ruta | Uso |
|---|---|---|
| GET | `/admin/sugerencias?estado=pendiente&pagina=1&por_pagina=20` | Bandeja filtrada y paginada |
| GET | `/admin/sugerencias/:id` | Detalle, con `foto_disponible` pero sin `ruta_foto` privada |
| POST | `/admin/sugerencias/:id/aprobar` | Cuerpo del alta de puntos (`nombre_punto`, dirección, comuna, coordenadas, entidad y `materiales`); crea punto, categorías y QR mediante el trigger |
| POST | `/admin/sugerencias/:id/rechazar` | `{ "motivo": "..." }` obligatorio, hasta 500 caracteres |

Solo `super_admin` puede consultar o revisar. La fila se bloquea en una
transacción: una segunda revisión devuelve 409; aprobación o rechazo deja
auditoría y notificación al autor cuando existe. Si falla cualquier paso,
se revierte la operación completa. No se devuelve el secreto QR.

Pruebas: `npx vitest run tests/sugerencias-rutas.test.ts` y
`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probar-canjes-aislado.ps1`
(PostgreSQL temporal, sin tocar la base compartida). La foto espera URLs
firmadas F2-07; el alcance definitivo por entidad depende de F2-05.
Faltan validación con API real, SQL oficial en el entorno acordado y
prueba de punta a punta con la app.

## Avance parcial F3-13: misiones y metas mensuales

Solo `super_admin` puede usar provisionalmente estas rutas de configuración
global, hasta definir F2-05:

| Método | Ruta | Uso |
|---|---|---|
| GET, POST | `/admin/gamificacion/misiones` | Lista y crea misiones con código, título, detalle, métrica, meta, puntos, bonus y estado |
| PATCH | `/admin/gamificacion/misiones/:id` | Edita campos de la misión sin cambiar su código |
| GET | `/admin/gamificacion/metas?mes=YYYY-MM-01` | Lista metas por comuna y mes |
| POST, PATCH | `/admin/gamificacion/metas` | Crea o cambia `{ "comuna": "...", "mes": "YYYY-MM-01", "objetivo": 100 }` |
| GET, POST | `/admin/gamificacion/logros` | Lista familias con niveles o crea una familia con uno a cinco niveles de metas crecientes |
| PATCH | `/admin/gamificacion/logros/:codigo` | Edita nombre o descripción de todos los niveles de la familia |
| POST | `/admin/gamificacion/logros/:codigo/niveles` | Añade un nivel con meta mayor que la última; máximo cinco |
| PATCH | `/admin/gamificacion/logros/:codigo/niveles/:id` | Edita meta o recompensa sin romper el orden |

Las escrituras dejan auditoría en la misma transacción. Una misión repetida
o una meta existente en POST devuelve 409; PATCH de una meta inexistente
devuelve 404. Los logros conservan el código y la métrica de su familia:
`app_logros()` en el SQL oficial agrupa sus filas por código. Al crear un logro
`categoria:<codigo>`, la API exige que exista una categoría activa para que
la app pueda medir su progreso. Verificar con
`npx vitest run tests/gamificacion-rutas.test.ts`
y `scripts/probar-canjes-aislado.ps1` (PostgreSQL temporal).

**No está terminada F3-13:** los ajustes y el progreso comunal ya están
preparados; falta desplegar SQL oficial en un entorno acordado, probar
misiones y logros con la app real e integrar permisos F2-05. En la base
compartida `app_misiones_semana()` aún devuelve una lista vacía y
`app_comunidad_hoy()` entrega `objetivo: null`. No se alteró esa base.

En la rama SQL local `tarea/f3-13-misiones-app` se prepararon
`22_tipo_recompensa_mision.sql` y `23_misiones_app.sql`: lista semanal y
reclamo transaccional con una recompensa única por usuario y semana. La
prueba `tests/misiones-app-sql.test.ts` usa un esquema PostgreSQL temporal,
incluido el rol `authenticated`, pago concurrente y la prueba SQL oficial
con `ROLLBACK`. **No desplegado**: antes de activarlo hay que comprobar que
los escaneos y depósitos de F2 se registran como reciclajes sin/con punto,
respectivamente, y probar con la app conectada al entorno acordado.

La rama `tarea/f3-13-ajustes` agrega
`GET /admin/gamificacion/config` y `PATCH /admin/gamificacion/config/:clave`
para `max_misiones_semana` (entero 1–50) y
`bonus_misiones_habilitado` (booleano). Solo `super_admin` puede cambiar
los ajustes y cada escritura queda auditada. El SQL oficial
`24_config_gamificacion.sql` aplica esos valores a la lista semanal y al
reclamo; no se desplegó en la base compartida.

`GET /admin/gamificacion/metas` incluye `actual` (artículos aprobados en el
mes y comuna) y `vecinos` (usuarios distintos), además de `objetivo`.
Un reciclaje se cuenta una sola vez si coincide la comuna del usuario **o**
del punto, con límites de mes en `America/Santiago`. El SQL local
`26_meta_comuna_app.sql` entrega el objetivo real a `app_comunidad_hoy` y
usa el mismo criterio. Está probado en PostgreSQL temporal; no desplegado.

## Avance parcial F3-16: eventos de reciclaje

`GET /admin/eventos` lista eventos paginados con número de inscritos;
`GET /admin/eventos/:id` incluye la lista de usuarios inscritos. `POST`,
`PATCH` y `DELETE` permiten gestionar nombre, entidad, punto opcional, lugar,
descripción, fechas, cupos opcionales y puntos de bonificación. No se puede
reducir el aforo por debajo del número de inscritos ni eliminar un evento
con inscripciones; las operaciones dejan auditoría. Hasta F2-05 solo
`super_admin` tiene acceso.

Pruebas: `npx vitest run tests/eventos-rutas.test.ts` y el script de
PostgreSQL temporal `scripts/probar-canjes-aislado.ps1`, que comprueba además
el SQL oficial `21_eventos_cupos.sql` en un esquema independiente. Ni ese SQL
ni las migraciones se aplicaron a la base compartida.

**Pendiente:** el SQL local `27_eventos_app.sql` prepara
`app_eventos_proximos(pagina,por_pagina)` y `app_inscribirse_evento(id)`.
La lista entrega cupos disponibles e inscripción propia; la escritura
serializa por evento, exige sesión y fecha futura. Se probó con el rol
`authenticated`, sin acceso directo a `evento_usuario`, y con dos
inscripciones simultáneas. Falta conectar la app real, aplicar SQL en
un entorno acordado y definir permisos por entidad con F2-05.
`0016_eventos_aforo.sql` y el SQL oficial `25_eventos_aforo.sql` preparan
una garantía adicional en la base: incluso las inserciones concurrentes
en `evento_usuario` esperan el bloqueo del evento y nunca superan `cupos`.
El control se probó en PostgreSQL temporal; **no está desplegado** ni
reemplaza la conexión de la app al flujo de inscripción. Inscribirse no
otorga los puntos extra: necesitará validación de asistencia separada.

## Avance parcial F3-19: servicios de terceros

`GET /admin/servicios` lista con filtro de estado y paginación; `GET
/admin/servicios/:id` detalla. `POST` crea un servicio activo desde el
panel, `PATCH /admin/servicios/:id` edita uno activo o inactivo; las acciones
`POST /admin/servicios/:id/aprobar`, `/rechazar` (motivo obligatorio),
`/desactivar` y `/reactivar` solo permiten transiciones válidas. Las
escrituras auditan la decisión en la misma transacción. Hasta F2-05
solo `super_admin` tiene acceso.

El SQL oficial ya incluye `servicio_tercero` y `app_servicios()`, que muestra
solo los servicios activos; no se modifica la base compartida. Verificaciones:
`npx vitest run tests/servicios-rutas.test.ts` y PostgreSQL temporal en
`scripts/probar-canjes-aislado.ps1`. La prueba aislada ejecuta las funciones
reales `app_postular_servicio`, `app_mis_postulaciones` y `app_servicios` de
`02_funciones_app.sql`: una propuesta no se publica hasta aprobarla y deja
de aparecer al desactivarla; `anon` no puede postular. **Pendiente:** probar
el recorrido en la app y el esquema oficial completo y definir el acceso
por entidad F2-05.
