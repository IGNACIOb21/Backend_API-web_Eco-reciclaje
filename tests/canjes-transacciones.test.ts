// PostgreSQL real, con esquema nuevo por ejecución. No toca tablas preexistentes.
// Ejecutar con scripts/probar-canjes-aislado.ps1, o CANJES_DATABASE_URL_TEST explícita.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const urlPruebas = process.env.CANJES_DATABASE_URL_TEST;
const esquema = `canjes_test_${randomUUID().replaceAll('-', '')}`;
let administracion: pg.Pool | undefined;
let pool: pg.Pool | undefined;
let servicio: typeof import('../src/services/canjes-admin.service.js');

describe.skipIf(!urlPruebas)('F3-09: transacciones reales de canjes', () => {
  beforeAll(async () => {
    administracion = new pg.Pool({ connectionString: urlPruebas!, ssl: false });
    await administracion.query(`CREATE SCHEMA ${esquema}`);
    const url = new URL(urlPruebas!);
    url.searchParams.set('options', `-c search_path=${esquema}`);
    process.env.DATABASE_URL = url.toString();
    process.env.DB_SSL = 'false';
    ({ pool } = await import('../src/db.js'));
    servicio = await import('../src/services/canjes-admin.service.js');
    // Subconjunto del esquema oficial de fase 1 necesario para estas operaciones.
    await pool.query(`
      CREATE TYPE estado_canje_enum AS ENUM ('pendiente', 'aprobado', 'entregado', 'cancelado', 'rechazado');
      CREATE TYPE tipo_movimiento_enum AS ENUM ('canje_beneficio', 'devolucion_canje', 'reciclaje');
      CREATE TABLE usuario (usuario_id integer PRIMARY KEY);
      CREATE TABLE canjeo_beneficio (
        canjeo_beneficio_id integer PRIMARY KEY, costo_puntos integer NOT NULL CHECK (costo_puntos > 0),
        cantidad_disponible integer CHECK (cantidad_disponible >= 0)
      );
      CREATE TABLE canjeo (
        canjeo_id integer PRIMARY KEY, usuario_id integer NOT NULL REFERENCES usuario,
        canjeo_beneficio_id integer NOT NULL REFERENCES canjeo_beneficio,
        estado_canje estado_canje_enum DEFAULT 'pendiente', fecha timestamptz DEFAULT now(),
        codigo_canje varchar(12) UNIQUE, fecha_validacion timestamptz,
        validado_por integer REFERENCES usuario, motivo_cancelacion text
      );
      CREATE TABLE movimiento_punto (
        movimiento_punto_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id integer REFERENCES usuario, comunidad_id integer,
        tipo_movimiento tipo_movimiento_enum NOT NULL,
        cantidad_puntos integer NOT NULL CHECK (cantidad_puntos <> 0),
        id_referencia integer, fecha_movimiento timestamptz DEFAULT now(),
        CHECK (num_nonnulls(usuario_id, comunidad_id) = 1)
      );
      CREATE TABLE auditoria (
        auditoria_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id integer REFERENCES usuario, accion varchar(40) NOT NULL,
        tabla varchar(60) NOT NULL, registro_id text, antes jsonb, despues jsonb,
        fecha timestamptz DEFAULT now()
      );
    `);
  });

  beforeEach(async () => {
    await pool!.query(`
      TRUNCATE auditoria, movimiento_punto, canjeo, canjeo_beneficio, usuario;
      INSERT INTO usuario VALUES (1), (2), (3);
      INSERT INTO canjeo_beneficio VALUES (10, 999, 1);
      INSERT INTO canjeo (canjeo_id, usuario_id, canjeo_beneficio_id, codigo_canje)
        VALUES (7, 2, 10, 'ABC12345'), (8, 3, 10, 'DEF67890');
      INSERT INTO movimiento_punto (usuario_id, tipo_movimiento, cantidad_puntos, id_referencia)
        VALUES (2, 'canje_beneficio', -120, 7),
               (3, 'canje_beneficio', -300, 8),
               (2, 'reciclaje', 50, 7);
    `);
  });

  afterAll(async () => {
    await pool?.end();
    if (administracion) {
      try { await administracion.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`); }
      finally { await administracion.end(); }
    }
  });

  it('entrega el canje por código y deja actor, fecha y auditoría', async () => {
    const r = await servicio.validarCanje(7, ' abc12345 ', 1);
    expect(r).toMatchObject({ estado_canje: 'entregado', validado_por: 1 });
    expect(r!.fecha_validacion).toBeInstanceOf(Date);
    const auditoria = await pool!.query("SELECT * FROM auditoria WHERE accion = 'validar'");
    expect(auditoria.rows).toHaveLength(1);
    expect(auditoria.rows[0]).toMatchObject({
      usuario_id: 1, registro_id: '7', antes: { estado_canje: 'pendiente' }, despues: { estado_canje: 'entregado' },
    });
    await expect(servicio.validarCanje(7, 'ABC12345', 1)).rejects.toMatchObject({ status: 409 });
    await expect(servicio.cancelarCanje(7, 'Ya entregado', 1)).rejects.toMatchObject({ status: 409 });
  });

  it('no modifica nada si el código pertenece a otro canje o el id no existe', async () => {
    await expect(servicio.validarCanje(7, 'DEF67890', 1)).rejects.toMatchObject({ codigo: 'CODIGO_INCORRECTO' });
    expect(await servicio.validarCanje(999, 'ABC12345', 1)).toBeNull();
    expect(await servicio.cancelarCanje(999, 'No existe', 1)).toBeNull();
    expect((await pool!.query('SELECT * FROM auditoria')).rowCount).toBe(0);
    expect((await pool!.query('SELECT estado_canje FROM canjeo WHERE canjeo_id = 7')).rows[0].estado_canje).toBe('pendiente');
  });

  it('devuelve el cargo histórico del dueño y conserva la capacidad del beneficio', async () => {
    const r = await servicio.cancelarCanje(7, '  Sin disponibilidad  ', 1);
    expect(r).toMatchObject({
      estado_canje: 'cancelado', validado_por: 1, motivo_cancelacion: 'Sin disponibilidad', puntos_devueltos: 120,
    });
    const devoluciones = await pool!.query("SELECT * FROM movimiento_punto WHERE tipo_movimiento = 'devolucion_canje'");
    expect(devoluciones.rows).toHaveLength(1);
    expect(devoluciones.rows[0]).toMatchObject({ usuario_id: 2, cantidad_puntos: 120, id_referencia: 7 });
    expect((await pool!.query('SELECT cantidad_disponible FROM canjeo_beneficio WHERE canjeo_beneficio_id = 10'))
      .rows[0].cantidad_disponible).toBe(1);
    expect((await pool!.query("SELECT despues FROM auditoria WHERE accion = 'cancelar'"))
      .rows[0].despues.puntos_devueltos).toBe(120);
    await expect(servicio.cancelarCanje(7, 'Otra vez', 1)).rejects.toMatchObject({ status: 409 });
    await expect(servicio.validarCanje(7, 'ABC12345', 1)).rejects.toMatchObject({ status: 409 });
  });

  it('serializa dos cancelaciones concurrentes sin duplicar el saldo ni la auditoría', async () => {
    const resultados = await Promise.allSettled([
      servicio.cancelarCanje(7, 'Primera solicitud', 1),
      servicio.cancelarCanje(7, 'Solicitud repetida', 1),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rechazo.reason).toMatchObject({ status: 409 });
    const devoluciones = await pool!.query("SELECT * FROM movimiento_punto WHERE tipo_movimiento = 'devolucion_canje'");
    expect(devoluciones.rows).toHaveLength(1);
    expect(devoluciones.rows[0].cantidad_puntos).toBe(120);
    expect((await pool!.query("SELECT * FROM auditoria WHERE accion = 'cancelar'")).rowCount).toBe(1);
  });

  it('permite una sola transición cuando entrega y cancelación compiten', async () => {
    const resultados = await Promise.allSettled([
      servicio.validarCanje(7, 'ABC12345', 1),
      servicio.cancelarCanje(7, 'Cancelar a la vez', 1),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const estado = (await pool!.query('SELECT estado_canje FROM canjeo WHERE canjeo_id = 7')).rows[0].estado_canje;
    const devoluciones = await pool!.query("SELECT * FROM movimiento_punto WHERE tipo_movimiento = 'devolucion_canje'");
    expect(devoluciones.rowCount).toBe(estado === 'cancelado' ? 1 : 0);
    expect((await pool!.query('SELECT * FROM auditoria')).rowCount).toBe(1);
  });

  it('revierte estado y devolución si falla la auditoría', async () => {
    await pool!.query("ALTER TABLE auditoria ADD CONSTRAINT fallar_auditoria CHECK (accion <> 'cancelar')");
    try {
      await expect(servicio.cancelarCanje(7, 'Forzar rollback', 1)).rejects.toMatchObject({ code: '23514' });
      expect((await pool!.query('SELECT estado_canje FROM canjeo WHERE canjeo_id = 7')).rows[0].estado_canje).toBe('pendiente');
      expect((await pool!.query("SELECT * FROM movimiento_punto WHERE tipo_movimiento = 'devolucion_canje'")).rowCount).toBe(0);
    } finally {
      await pool!.query('ALTER TABLE auditoria DROP CONSTRAINT fallar_auditoria');
    }
    expect(await servicio.cancelarCanje(7, 'Reintento válido', 1)).toMatchObject({ puntos_devueltos: 120 });
  });

  it('no inventa créditos para un canje sin cargo y acepta el estado aprobado', async () => {
    await pool!.query("DELETE FROM movimiento_punto WHERE id_referencia = 7 AND tipo_movimiento = 'canje_beneficio'");
    await pool!.query("UPDATE canjeo SET estado_canje = 'aprobado' WHERE canjeo_id = 7");
    expect(await servicio.cancelarCanje(7, 'Sin cobro previo', 1)).toMatchObject({ puntos_devueltos: 0 });
    expect((await pool!.query("SELECT * FROM movimiento_punto WHERE tipo_movimiento = 'devolucion_canje'")).rowCount).toBe(0);
  });

  it('rechaza una devolución preexistente aunque el canje siga pendiente', async () => {
    await pool!.query(`INSERT INTO movimiento_punto (usuario_id, tipo_movimiento, cantidad_puntos, id_referencia)
      VALUES (2, 'devolucion_canje', 120, 7)`);
    await expect(servicio.cancelarCanje(7, 'Datos inconsistentes', 1))
      .rejects.toMatchObject({ codigo: 'CANJE_YA_REEMBOLSADO' });
    expect((await pool!.query("SELECT * FROM movimiento_punto WHERE tipo_movimiento = 'devolucion_canje'")).rowCount).toBe(1);
    expect((await pool!.query('SELECT * FROM auditoria')).rowCount).toBe(0);
  });
});
