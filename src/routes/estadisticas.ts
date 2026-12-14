import { Router, type Response } from 'express';
import { validarQuery } from '../middleware/validar.js';
import * as est from '../services/estadisticas.service.js';
import { filtrosEstadisticasSchema, type FiltrosEstadisticas } from '../validators/estadisticas.js';
import { manejar } from './puntos.js';

/** F3-18: datos del dashboard. Se monta dentro de adminRouter (solo administradores). Todas aceptan ?formato=csv. */
export const estadisticasRouter = Router();

function enviarCsv(res: Response, nombre: string, f: FiltrosEstadisticas, filas: Record<string, unknown>[], columnas?: string[]) {
  const sufijo = [f.desde, f.hasta].filter(Boolean).join('_') || 'ultimos-30-dias';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="rebin-${nombre}-${sufijo}.csv"`);
  res.send(est.aCsv(filas, columnas));
}

const ruta = (
  camino: string,
  obtener: (f: FiltrosEstadisticas) => Promise<Record<string, unknown>>,
  csv: (datos: Record<string, unknown>) => { filas: Record<string, unknown>[]; columnas?: string[] },
) =>
  estadisticasRouter.get(
    `/estadisticas/${camino}`,
    validarQuery(filtrosEstadisticasSchema),
    manejar(async (_req, res) => {
      const f = res.locals.consulta as FiltrosEstadisticas;
      const datos = await obtener(f);
      if (f.formato === 'csv') {
        const { filas, columnas } = csv(datos);
        enviarCsv(res, camino, f, filas, columnas);
      } else {
        res.json(datos);
      }
    }),
  );

ruta('resumen', est.resumen, (d) => {
  const { periodo, ...cifras } = d as { periodo: { desde: string; hasta: string; entidad_administradora_id: number | null } };
  return {
    filas: Object.entries(cifras).map(([indicador, valor]) => ({
      indicador,
      valor,
      desde: periodo.desde,
      hasta: periodo.hasta,
      entidad_administradora_id: periodo.entidad_administradora_id ?? 'todas',
    })),
  };
});

ruta('reciclaje', est.reciclajePorCategoria, (d) => ({
  filas: d.datos as Record<string, unknown>[],
  columnas: ['periodo', 'categoria_residuo_id', 'nombre_categoria', 'reciclajes', 'articulos', 'kilos'],
}));

ruta('puntos', est.puntosPorPeriodo, (d) => ({ filas: d.datos as Record<string, unknown>[], columnas: ['periodo', 'emitidos', 'canjeados'] }));

ruta('beneficios', est.beneficiosMasCanjeados, (d) => ({
  filas: d.datos as Record<string, unknown>[],
  columnas: ['canjeo_beneficio_id', 'nombre_beneficio', 'nombre_entidad', 'canjes', 'puntos'],
}));

ruta('reportes', est.reportes, (d) => ({
  filas: d.abiertos as Record<string, unknown>[],
  columnas: ['estado_reporte', 'tipo_reporte', 'reportes'],
}));
