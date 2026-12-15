import { Router } from 'express';
import { requireAuth, requerirAdministrador } from '../middleware/auth.js';
import { limiteAccionesSensibles } from '../middleware/seguridad.js';
import { validarBody, validarId, validarQuery } from '../middleware/validar.js';
import { contextoDe } from '../lib/auditoria.js';
import { ErrorApi, noEncontrado } from '../lib/errors.js';
import { pool } from '../db.js';
import * as usuarios from '../services/usuarios.service.js';
import { darRolSchema, filtrosUsuariosSchema, ROL_GESTIONABLE, type FiltrosUsuarios } from '../validators/usuarios.js';
import * as catalogos from '../services/catalogos.service.js';
import { editarCategoriaSchema, editarEntidadSchema, nuevaCategoriaSchema, nuevaEntidadSchema } from '../validators/catalogos.js';
import * as puntos from '../services/puntos.service.js';
import * as puntosAdmin from '../services/puntos-admin.service.js';
import { perfil } from '../services/auth.service.js';
import { editarPuntoSchema, filtrosPuntosSchema, idSchema, paginaPanelSchema, type FiltrosPuntos } from '../validators/puntos.js';
import { cancelarCanjeSchema, editarBeneficioSchema, filtrosCanjesSchema, nuevoBeneficioSchema, paginaBeneficiosSchema, validarCanjeSchema,
  type FiltrosCanjes, type PaginaBeneficios } from '../validators/canjes.js';
import * as canjes from '../services/canjes-admin.service.js';
import * as alertas from '../services/alertas-admin.service.js';
import { asignarAlertaSchema, editarAlertaSchema, filtrosAdministradoresSchema, filtrosAlertasSchema,
  filtrosReportesSchema, notaAlertaSchema,
  type FiltrosAdministradores, type FiltrosAlertas, type FiltrosReportes } from '../validators/alertas.js';
import * as moderacion from '../services/moderacion.service.js';
import { filtrosModeracionSchema, ocultarComentarioSchema, type FiltrosModeracion } from '../validators/moderacion.js';
import * as sugerencias from '../services/sugerencias-admin.service.js';
import { aprobarSugerenciaSchema, filtrosSugerenciasSchema, rechazarSugerenciaSchema,
  type FiltrosSugerencias } from '../validators/sugerencias.js';
import * as gamificacion from '../services/gamificacion-admin.service.js';
import { bonusMisionesSchema, claveConfigSchema, codigoLogroSchema,
  editarFamiliaLogroSchema, editarMisionSchema, editarNivelLogroSchema,
  familiaLogroSchema, filtrosMetasSchema, maxMisionesSchema, metaComunaSchema, misionSchema,
  nivelLogroSchema } from '../validators/gamificacion.js';
import * as eventos from '../services/eventos-admin.service.js';
import { editarEventoSchema, filtrosEventosSchema, nuevoEventoSchema,
  type FiltrosEventos } from '../validators/eventos.js';
import * as servicios from '../services/servicios-admin.service.js';
import { editarServicioSchema, filtrosServiciosSchema, nuevoServicioSchema,
  rechazoServicioSchema, type FiltrosServicios } from '../validators/servicios.js';
import { manejar } from './puntos.js';
import { depositosRouter } from './depositos.js';
import { estadisticasRouter } from './estadisticas.js';
import { reglasRouter } from './reglas.js';

/** Rutas del panel de administración (carpeta admin/). Todas exigen sesión de administrador. */
export const adminRouter = Router();
adminRouter.use(requireAuth, requerirAdministrador);

// Módulos del panel (heredan la protección de arriba): reglas y niveles (F3-07), depósitos (F3-08), estadísticas (F3-18).
adminRouter.use(reglasRouter);
adminRouter.use(depositosRouter);
adminRouter.use(estadisticasRouter);

adminRouter.get('/servicios', validarQuery(filtrosServiciosSchema),
  manejar(async (_req, res) => res.json(
    await servicios.listarServicios(res.locals.consulta as FiltrosServicios))));
adminRouter.get('/servicios/:id', validarId(idSchema),
  manejar(async (_req, res) => {
    const resultado = await servicios.detalleServicio(res.locals.id as number);
    if (!resultado) throw noEncontrado('Servicio no encontrado');
    res.json({ datos: resultado });
  }));
adminRouter.post('/servicios', validarBody(nuevoServicioSchema),
  manejar(async (req, res) => res.status(201).json({
    datos: await servicios.crearServicio(req.body, req.auth!.usuarioId),
  })));
adminRouter.patch('/servicios/:id', validarId(idSchema), validarBody(editarServicioSchema),
  manejar(async (req, res) => {
    const resultado = await servicios.editarServicio(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Servicio no encontrado');
    res.json({ datos: resultado });
  }));
for (const accion of ['aprobar', 'desactivar', 'reactivar'] as const) {
  adminRouter.post(`/servicios/:id/${accion}`, validarId(idSchema),
    manejar(async (req, res) => {
      const resultado = await servicios.cambiarEstado(res.locals.id as number, accion, req.auth!.usuarioId);
      if (!resultado) throw noEncontrado('Servicio no encontrado');
      res.json({ datos: resultado });
    }));
}
adminRouter.post('/servicios/:id/rechazar', validarId(idSchema), validarBody(rechazoServicioSchema),
  manejar(async (req, res) => {
    const resultado = await servicios.cambiarEstado(res.locals.id as number, 'rechazar',
      req.auth!.usuarioId, req.body.motivo);
    if (!resultado) throw noEncontrado('Servicio no encontrado');
    res.json({ datos: resultado });
  }));

// Hasta F2-05 no hay aislamiento seguro de eventos por entidad.
adminRouter.get('/eventos', validarQuery(filtrosEventosSchema),
  manejar(async (_req, res) => res.json(await eventos.listarEventos(res.locals.consulta as FiltrosEventos))));
adminRouter.get('/eventos/:id', validarId(idSchema),
  manejar(async (_req, res) => {
    const resultado = await eventos.detalleEvento(res.locals.id as number);
    if (!resultado) throw noEncontrado('Evento no encontrado');
    res.json({ datos: resultado });
  }));
adminRouter.post('/eventos', validarBody(nuevoEventoSchema),
  manejar(async (req, res) => res.status(201).json({
    datos: await eventos.crearEvento(req.body, req.auth!.usuarioId),
  })));
adminRouter.patch('/eventos/:id', validarId(idSchema), validarBody(editarEventoSchema),
  manejar(async (req, res) => {
    const resultado = await eventos.editarEvento(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Evento no encontrado');
    res.json({ datos: resultado });
  }));
adminRouter.delete('/eventos/:id', validarId(idSchema),
  manejar(async (req, res) => {
    const resultado = await eventos.eliminarEvento(res.locals.id as number, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Evento no encontrado');
    res.json({ datos: resultado });
  }));

// Alcance provisional hasta F2-05: configuración global exclusiva de plataforma.
adminRouter.get('/gamificacion/config',
  manejar(async (_req, res) => res.json({ datos: await gamificacion.listarConfig() })));
adminRouter.patch('/gamificacion/config/:clave',
  manejar(async (req, res) => {
    const clave = claveConfigSchema.safeParse(req.params.clave);
    if (!clave.success) throw new ErrorApi(422, 'DATOS_INVALIDOS', 'Ajuste desconocido');
    const esquema = clave.data === 'max_misiones_semana' ? maxMisionesSchema : bonusMisionesSchema;
    const cuerpo = esquema.safeParse(req.body);
    if (!cuerpo.success) throw new ErrorApi(422, 'DATOS_INVALIDOS', 'Valor de ajuste inválido');
    const resultado = await gamificacion.cambiarConfig(clave.data, cuerpo.data.valor, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Ajuste no instalado');
    res.json({ datos: resultado });
  }));
function codigoFamilia(valor: string | undefined) {
  const codigo = codigoLogroSchema.safeParse(valor);
  if (!codigo.success) throw new ErrorApi(422, 'DATOS_INVALIDOS', 'Código de familia inválido');
  return codigo.data;
}
adminRouter.get('/gamificacion/logros',
  manejar(async (_req, res) => res.json({ datos: await gamificacion.listarFamilias() })));
adminRouter.post('/gamificacion/logros', validarBody(familiaLogroSchema),
  manejar(async (req, res) => res.status(201).json({
    datos: await gamificacion.crearFamilia(req.body, req.auth!.usuarioId),
  })));
adminRouter.patch('/gamificacion/logros/:codigo', validarBody(editarFamiliaLogroSchema),
  manejar(async (req, res) => {
    const resultado = await gamificacion.editarFamilia(codigoFamilia(req.params.codigo),
      req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Familia no encontrada');
    res.json({ datos: resultado });
  }));
adminRouter.post('/gamificacion/logros/:codigo/niveles', validarBody(nivelLogroSchema),
  manejar(async (req, res) => {
    const resultado = await gamificacion.crearNivel(codigoFamilia(req.params.codigo),
      req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Familia no encontrada');
    res.status(201).json({ datos: resultado });
  }));
adminRouter.patch('/gamificacion/logros/:codigo/niveles/:id',
  validarId(idSchema), validarBody(editarNivelLogroSchema),
  manejar(async (req, res) => {
    const resultado = await gamificacion.editarNivel(codigoFamilia(req.params.codigo),
      res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Nivel no encontrado en la familia');
    res.json({ datos: resultado });
  }));
adminRouter.get('/gamificacion/misiones',
  manejar(async (_req, res) => res.json({ datos: await gamificacion.listarMisiones() })));
adminRouter.post('/gamificacion/misiones', validarBody(misionSchema),
  manejar(async (req, res) => res.status(201).json({
    datos: await gamificacion.crearMision(req.body, req.auth!.usuarioId),
  })));
adminRouter.patch('/gamificacion/misiones/:id', validarId(idSchema), validarBody(editarMisionSchema),
  manejar(async (req, res) => {
    const resultado = await gamificacion.editarMision(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Misión no encontrada');
    res.json({ datos: resultado });
  }));
adminRouter.get('/gamificacion/metas', validarQuery(filtrosMetasSchema),
  manejar(async (_req, res) => res.json({
    datos: await gamificacion.listarMetas((res.locals.consulta as { mes?: string }).mes),
  })));
adminRouter.post('/gamificacion/metas', validarBody(metaComunaSchema),
  manejar(async (req, res) => res.status(201).json({
    datos: await gamificacion.guardarMeta(req.body, req.auth!.usuarioId),
  })));
adminRouter.patch('/gamificacion/metas', validarBody(metaComunaSchema),
  manejar(async (req, res) => {
    const resultado = await gamificacion.guardarMeta(req.body, req.auth!.usuarioId, true);
    if (!resultado) throw noEncontrado('Meta comunal no encontrada');
    res.json({ datos: resultado });
  }));

// La bandeja F4-07 pertenece a administración de plataforma, no a entidades.
adminRouter.get('/sugerencias', validarQuery(filtrosSugerenciasSchema),
  manejar(async (_req, res) => res.json(
    await sugerencias.listarSugerencias(res.locals.consulta as FiltrosSugerencias))));
adminRouter.get('/sugerencias/:id', validarId(idSchema),
  manejar(async (_req, res) => {
    const sugerencia = await sugerencias.detalleSugerencia(res.locals.id as number);
    if (!sugerencia) throw noEncontrado('Sugerencia no encontrada');
    res.json({ datos: sugerencia });
  }));
adminRouter.post('/sugerencias/:id/aprobar', validarId(idSchema), validarBody(aprobarSugerenciaSchema),
  manejar(async (req, res) => {
    const resultado = await sugerencias.aprobarSugerencia(res.locals.id as number,
      req.body, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Sugerencia no encontrada');
    res.json({ datos: resultado });
  }));
adminRouter.post('/sugerencias/:id/rechazar', validarId(idSchema), validarBody(rechazarSugerenciaSchema),
  manejar(async (req, res) => {
    const resultado = await sugerencias.rechazarSugerencia(res.locals.id as number,
      req.body.motivo, req.auth!.usuarioId);
    if (!resultado) throw noEncontrado('Sugerencia no encontrada');
    res.json({ datos: resultado });
  }));

adminRouter.get('/moderacion', validarQuery(filtrosModeracionSchema),
  manejar(async (_req, res) => res.json(await moderacion.listarModeracion(res.locals.consulta as FiltrosModeracion))));
adminRouter.post('/moderacion/:id/mantener', validarId(idSchema),
  manejar(async (req, res) => {
    const comentario = await moderacion.moderarComentario(res.locals.id as number, 'mantener', req.auth!.usuarioId);
    if (!comentario) throw noEncontrado('Calificación no encontrada');
    res.json({ datos: comentario });
  }));
adminRouter.post('/moderacion/:id/ocultar', validarId(idSchema), validarBody(ocultarComentarioSchema),
  manejar(async (req, res) => {
    const comentario = await moderacion.moderarComentario(res.locals.id as number,
      'ocultar', req.auth!.usuarioId, req.body.motivo);
    if (!comentario) throw noEncontrado('Calificación no encontrada');
    res.json({ datos: comentario });
  }));

adminRouter.get('/reportes', validarQuery(filtrosReportesSchema),
  manejar(async (_req, res) => res.json(await alertas.listarReportes(res.locals.consulta as FiltrosReportes))));
adminRouter.post('/reportes/:id/alerta', validarId(idSchema),
  manejar(async (req, res) => {
    const creado = await alertas.crearAlerta(res.locals.id as number, req.auth!.usuarioId);
    if (!creado) throw noEncontrado('Reporte no encontrado');
    res.status(201).json({ datos: creado });
  }));
adminRouter.get('/alertas', validarQuery(filtrosAlertasSchema),
  manejar(async (_req, res) => res.json(await alertas.listarAlertas(res.locals.consulta as FiltrosAlertas))));
adminRouter.get('/alertas/administradores', validarQuery(filtrosAdministradoresSchema),
  manejar(async (_req, res) => res.json(
    await alertas.listarAdministradores(res.locals.consulta as FiltrosAdministradores))));
adminRouter.get('/alertas/:id', validarId(idSchema),
  manejar(async (_req, res) => {
    const alerta = await alertas.detalleAlerta(res.locals.id as number);
    if (!alerta) throw noEncontrado('Alerta no encontrada');
    res.json({ datos: alerta });
  }));
adminRouter.patch('/alertas/:id', validarId(idSchema), validarBody(editarAlertaSchema),
  manejar(async (req, res) => {
    const alerta = await alertas.cambiarAlerta(res.locals.id as number, 'editar',
      req.auth!.usuarioId, req.body.notas_mantenimiento);
    if (!alerta) throw noEncontrado('Alerta no encontrada');
    res.json({ datos: alerta });
  }));
adminRouter.post('/alertas/:id/asignar', validarId(idSchema), validarBody(asignarAlertaSchema),
  manejar(async (req, res) => {
    const alerta = await alertas.cambiarAlerta(res.locals.id as number, 'asignar',
      req.auth!.usuarioId, req.body.administrador_id);
    if (!alerta) throw noEncontrado('Alerta no encontrada');
    res.json({ datos: alerta });
  }));
for (const accion of ['iniciar', 'resolver'] as const) {
  adminRouter.post(`/alertas/:id/${accion}`, validarId(idSchema), validarBody(notaAlertaSchema),
    manejar(async (req, res) => {
      const alerta = await alertas.cambiarAlerta(res.locals.id as number, accion,
        req.auth!.usuarioId, req.body.nota);
      if (!alerta) throw noEncontrado('Alerta no encontrada');
      res.json({ datos: alerta });
    }));
}

adminRouter.get('/beneficios', validarQuery(paginaBeneficiosSchema),
  manejar(async (_req, res) => res.json(await canjes.listarBeneficios(res.locals.consulta as PaginaBeneficios))),
);

adminRouter.post('/beneficios', validarBody(nuevoBeneficioSchema),
  manejar(async (req, res) => {
    const beneficio = await canjes.crearBeneficio(req.body, req.auth!.usuarioId);
    res.status(201).json({ datos: beneficio });
  }),
);

adminRouter.patch('/beneficios/:id', validarId(idSchema), validarBody(editarBeneficioSchema),
  manejar(async (req, res) => {
    const beneficio = await canjes.editarBeneficio(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!beneficio) throw noEncontrado('Beneficio no encontrado');
    res.json({ datos: beneficio });
  }),
);

for (const [accion, activo] of [['desactivar', false], ['reactivar', true]] as const) {
  adminRouter.post(`/beneficios/:id/${accion}`, validarId(idSchema),
    manejar(async (req, res) => {
      const beneficio = await canjes.cambiarEstadoBeneficio(res.locals.id as number, activo, req.auth!.usuarioId);
      if (!beneficio) throw noEncontrado('Beneficio no encontrado');
      res.json({ datos: beneficio });
    }),
  );
}

adminRouter.get('/canjes', validarQuery(filtrosCanjesSchema),
  manejar(async (_req, res) => res.json(await canjes.listarCanjes(res.locals.consulta as FiltrosCanjes))),
);

adminRouter.get('/canjes/:id', validarId(idSchema),
  manejar(async (_req, res) => {
    const canje = await canjes.detalleCanje(res.locals.id as number);
    if (!canje) throw noEncontrado('Canje no encontrado');
    res.json({ datos: canje });
  }),
);

adminRouter.post('/canjes/:id/validar', validarId(idSchema), validarBody(validarCanjeSchema),
  manejar(async (req, res) => {
    const canje = await canjes.validarCanje(res.locals.id as number, req.body.codigo, req.auth!.usuarioId);
    if (!canje) throw noEncontrado('Canje no encontrado');
    res.json({ datos: canje });
  }),
);

adminRouter.post('/canjes/:id/cancelar', validarId(idSchema), validarBody(cancelarCanjeSchema),
  manejar(async (req, res) => {
    const canje = await canjes.cancelarCanje(res.locals.id as number, req.body.motivo, req.auth!.usuarioId);
    if (!canje) throw noEncontrado('Canje no encontrado');
    res.json({ datos: canje });
  }),
);

adminRouter.get(
  '/me',
  manejar(async (req, res) => {
    res.json({ administrador: true, usuario: await perfil(req.auth!.usuarioId) });
  }),
);

adminRouter.post('/categorias', validarBody(nuevaCategoriaSchema), manejar(async (req, res) => {
  res.status(201).json({ datos: await catalogos.crearCategoria(req.body) });
}));

adminRouter.patch('/categorias/:id', validarId(idSchema), validarBody(editarCategoriaSchema), manejar(async (req, res) => {
  const datos = await catalogos.editarCategoria(res.locals.id as number, req.body);
  if (!datos) throw noEncontrado('Categoría no encontrada');
  res.json({ datos });
}));

adminRouter.post('/entidades', validarBody(nuevaEntidadSchema), manejar(async (req, res) => {
  res.status(201).json({ datos: await catalogos.crearEntidad(req.body) });
}));

adminRouter.patch('/entidades/:id', validarId(idSchema), validarBody(editarEntidadSchema), manejar(async (req, res) => {
  const datos = await catalogos.editarEntidad(res.locals.id as number, req.body);
  if (!datos) throw noEncontrado('Entidad no encontrada');
  res.json({ datos });
}));

for (const [accion, activo] of [['desactivar', false], ['reactivar', true]] as const) {
  adminRouter.post(`/categorias/:id/${accion}`, validarId(idSchema), manejar(async (_req, res) => {
    const datos = await catalogos.estadoCategoria(res.locals.id as number, activo);
    if (!datos) throw noEncontrado('Categoría no encontrada');
    res.json({ datos });
  }));
  adminRouter.post(`/entidades/:id/${accion}`, validarId(idSchema), manejar(async (_req, res) => {
    const datos = await catalogos.estadoEntidad(res.locals.id as number, activo);
    if (!datos) throw noEncontrado('Entidad no encontrada');
    res.json({ datos });
  }));
}

adminRouter.get(
  '/puntos',
  validarQuery(filtrosPuntosSchema),
  manejar(async (_req, res) => {
    res.json(await puntos.listarPuntosPanel(res.locals.consulta as FiltrosPuntos));
  }),
);

adminRouter.get('/puntos/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const punto = await puntosAdmin.detallePunto(res.locals.id as number);
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);

adminRouter.patch('/puntos/:id',
  validarId(idSchema), validarBody(editarPuntoSchema),
  manejar(async (req, res) => {
    const punto = await puntosAdmin.editarPunto(res.locals.id as number, req.body, req.auth!.usuarioId);
    if (!punto) throw noEncontrado('Punto no encontrado');
    res.json({ datos: punto });
  }),
);

adminRouter.get('/puntos/:id/qr',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const qr = await puntosAdmin.obtenerQr(res.locals.id as number);
    if (!qr) throw noEncontrado('Punto no encontrado');
    res.set('Cache-Control', 'no-store').json({ datos: qr });
  }),
);

adminRouter.post('/puntos/:id/qr/rotar',
  validarId(idSchema),
  manejar(async (req, res) => {
    const qr = await puntosAdmin.rotarQr(res.locals.id as number, req.auth!.usuarioId);
    if (!qr) throw noEncontrado('Punto no encontrado');
    res.set('Cache-Control', 'no-store').json({ datos: qr });
  }),
);

adminRouter.get(
  '/categorias',
  manejar(async (_req, res) => {
    res.json({ datos: await puntos.listarCategoriasPanel() });
  }),
);

adminRouter.get(
  '/entidades',
  validarQuery(paginaPanelSchema),
  manejar(async (_req, res) => {
    const { pagina, por_pagina, buscar } = res.locals.consulta as {
      pagina: number; por_pagina: number; buscar?: string
    };
    res.json(await puntos.listarEntidadesPanel(pagina, por_pagina, buscar));
  }),
);

// ---------- Usuarios y administradores (F3-12) ----------

adminRouter.get(
  '/usuarios',
  validarQuery(filtrosUsuariosSchema),
  manejar(async (_req, res) => {
    res.json(await usuarios.listarUsuarios(res.locals.consulta as FiltrosUsuarios));
  }),
);

adminRouter.get(
  '/usuarios/:id',
  validarId(idSchema),
  manejar(async (_req, res) => {
    const u = await usuarios.detalleUsuario(res.locals.id as number);
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.json({ datos: u });
  }),
);

/** 404 si el rol no existe y 422 si no es uno de los que se gestionan desde el panel. */
async function exigirRolGestionable(rol: number | string) {
  const r = await pool.query<{ nombre: string }>(
    typeof rol === 'number' ? 'SELECT nombre FROM rol WHERE rol_id = $1' : 'SELECT nombre FROM rol WHERE nombre = $1',
    [rol],
  );
  if (!r.rows[0]) throw noEncontrado('Rol no encontrado');
  if (r.rows[0].nombre !== ROL_GESTIONABLE) {
    throw new ErrorApi(422, 'ROL_NO_GESTIONABLE', `Desde el panel solo se da o se quita el rol "${ROL_GESTIONABLE}"`);
  }
}

// Cambios: con límite por usuario y registro en auditoría.
const cambio =
  (accion: (id: number, ctx: ReturnType<typeof contextoDe>) => Promise<unknown>) =>
  manejar(async (req, res) => {
    const u = await accion(res.locals.id as number, contextoDe(req));
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.json({ datos: u });
  });

adminRouter.post('/usuarios/:id/desactivar', limiteAccionesSensibles, validarId(idSchema), cambio(usuarios.desactivarUsuario));
adminRouter.post('/usuarios/:id/activar', limiteAccionesSensibles, validarId(idSchema), cambio(usuarios.activarUsuario));

// Roles: solo se gestiona "administrador". usuario_rol no tiene id propio: la asignación se identifica por
// (usuario, rol), así que el último tramo de la ruta es el rol (su número rol_id, o su nombre).
adminRouter.post(
  '/usuarios/:id/roles',
  limiteAccionesSensibles,
  validarId(idSchema),
  validarBody(darRolSchema),
  manejar(async (req, res) => {
    const { rol, rol_id } = req.body as { rol?: string; rol_id?: number };
    await exigirRolGestionable(rol_id ?? rol!);
    const u = await usuarios.darAdministrador(res.locals.id as number, contextoDe(req));
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.status(201).json({ datos: u });
  }),
);

adminRouter.delete(
  '/usuarios/:id/roles/:rol',
  limiteAccionesSensibles,
  validarId(idSchema),
  manejar(async (req, res) => {
    const rol = String(req.params.rol);
    await exigirRolGestionable(/^\d{1,9}$/.test(rol) ? Number(rol) : rol);
    const u = await usuarios.quitarAdministrador(res.locals.id as number, contextoDe(req));
    if (!u) throw noEncontrado('Usuario no encontrado');
    res.json({ datos: u });
  }),
);
