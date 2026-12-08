import http from 'node:http';
import { crearApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

const app = crearApp();
// Contra ataques "Slowloris" (enviar la petición muy lento para ocupar todas las conexiones):
// las cabeceras deben llegar en 10 s y la petición completa en 30 s (por defecto Node espera 5 minutos),
// y esos plazos se revisan cada 2 s (por defecto cada 30 s).
const servidor = http
  .createServer({ headersTimeout: 10_000, requestTimeout: 30_000, connectionsCheckingInterval: 2_000 }, app)
  .listen(config.PORT, () => {
    console.log(`API de Rebin lista en http://localhost:${config.PORT}  (salud: /salud)`);
  });

// Limpieza: refresh tokens y códigos ya vencidos (sin esto, cada login y renovación suma filas para siempre).
// Los revocados que aún no vencen se conservan: sirven para detectar si alguien reutiliza un token robado.
async function limpiarVencidos() {
  try {
    const t = await pool.query("DELETE FROM refresh_token WHERE expira_en < now() - interval '1 day'");
    const c = await pool.query("DELETE FROM codigo_verificacion WHERE expira_en < now() - interval '1 day'");
    if (t.rowCount || c.rowCount) console.log(`Limpieza: ${t.rowCount} tokens y ${c.rowCount} códigos vencidos borrados`);
  } catch (e) {
    console.error('No se pudo limpiar tokens vencidos:', (e as Error).message);
  }
}
void limpiarVencidos();
const limpieza = setInterval(() => void limpiarVencidos(), 6 * 60 * 60 * 1000);
limpieza.unref();

const apagar = () => {
  clearInterval(limpieza);
  servidor.close(() => void pool.end().finally(() => process.exit(0)));
};
process.on('SIGINT', apagar);
process.on('SIGTERM', apagar);
