/*
 * sync.js — Sincronización de datos JSON.
 * También lo carga el service worker para la Background Sync.
 *
 * Fuentes de datos:
 *   GET  /data/gastos.json  → datos iniciales (archivo JSON estático del sitio)
 *   GET  /api/sync          → gastos del usuario guardados en la nube (requiere sesión)
 *   POST /api/sync          → sube los gastos pendientes y devuelve la lista completa del usuario
 *
 * Regla de fusión: gana la versión con el `actualizado` más reciente,
 * pero nunca se pisa un cambio local pendiente que sea más nuevo que el remoto.
 */
(function (global) {
  'use strict';

  const URL_API = '/api/sync';
  const URL_JSON = '/data/gastos.json';

  function esRespuestaJSON(res) {
    return res.ok && (res.headers.get('content-type') || '').includes('application/json');
  }

  function errorSesion(mensaje) {
    const e = new Error(mensaje);
    e.sinSesion = true;
    return e;
  }

  async function encabezadosAuth() {
    const sesion = await global.DespensaDB.leerSesion();
    if (!sesion || !sesion.token) throw errorSesion('Inicia sesión para sincronizar.');
    return { Authorization: 'Bearer ' + sesion.token };
  }

  // Une una lista remota con lo que hay en IndexedDB.
  // `subirNuevos`: los registros nuevos quedan pendientes para subirlos a la nube
  // (se usa con el archivo JSON inicial, que todavía no existe en la cuenta).
  async function fusionar(remotos, { subirNuevos = false } = {}) {
    const db = global.DespensaDB;
    const cambios = [];
    for (const r of remotos || []) {
      if (!r || !r.id) continue;
      const local = await db.obtener(r.id);
      const tRemoto = Number(r.actualizado) || 0;
      if (!local) {
        cambios.push({ ...r, pendiente: subirNuevos });
      } else if (!local.pendiente && tRemoto === Number(local.actualizado)) {
        // Ya está igual en ambos lados.
      } else if (!subirNuevos && tRemoto >= (Number(local.actualizado) || 0)) {
        // El remoto (nube) es igual o más nuevo: lo tomamos, conservando la foto local.
        cambios.push({ ...local, ...r, foto: local.foto, pendiente: false });
      }
    }
    await db.guardarVarios(cambios);
    return cambios.length;
  }

  // Sube los pendientes y baja la lista completa del usuario.
  async function sincronizar() {
    const auth = await encabezadosAuth();
    const pendientes = await global.DespensaDB.pendientes();
    // Las fotos se quedan en el dispositivo para no gastar datos.
    const cuerpo = pendientes.map(({ foto, pendiente, ...resto }) => ({ ...resto, tieneFoto: Boolean(foto) }));

    const res = await fetch(URL_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ gastos: cuerpo })
    });
    if (res.status === 401) throw errorSesion('Tu sesión expiró. Vuelve a iniciar sesión.');
    if (!esRespuestaJSON(res)) {
      throw new Error('El servidor de sincronización no está disponible. Tus gastos siguen guardados en el celular.');
    }
    const datos = await res.json();
    await fusionar(datos.gastos);
    return { enviados: pendientes.length, total: (datos.gastos || []).length };
  }

  // Botón "Cargar datos": lee el JSON del sitio y los gastos del usuario en la nube.
  // El JSON usa Network First en el service worker, así que funciona sin internet.
  async function cargarDatos() {
    const resultado = { registros: 0, fuentes: [], desdeCache: false };

    // 1) Archivo JSON con datos iniciales
    try {
      const res = await fetch(URL_JSON, { headers: { Accept: 'application/json' } });
      if (esRespuestaJSON(res)) {
        const datos = await res.json();
        resultado.registros += await fusionar(datos.gastos, { subirNuevos: true });
        resultado.fuentes.push('archivo JSON');
        if (res.headers.get('X-Desde-Cache')) resultado.desdeCache = true;
      }
    } catch (e) { /* sin red y sin copia en caché */ }

    // 2) Gastos de la cuenta en la nube
    try {
      const res = await fetch(URL_API, { headers: { Accept: 'application/json', ...(await encabezadosAuth()) } });
      if (esRespuestaJSON(res)) {
        const datos = await res.json();
        resultado.registros += await fusionar(datos.gastos);
        resultado.fuentes.push('tu cuenta');
      }
    } catch (e) { /* sin internet: se queda lo local */ }

    if (!resultado.fuentes.length) {
      throw new Error('No se pudieron cargar datos (sin conexión y sin copia en caché).');
    }
    return resultado;
  }

  global.DespensaSync = { sincronizar, cargarDatos, fusionar };
})(self);
