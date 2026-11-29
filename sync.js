/*
 * sync.js — Sincronización de datos JSON.
 * También lo carga el service worker para la Background Sync.
 *
 * Fuentes de datos:
 *   GET  /data/gastos.json  → datos iniciales (archivo JSON estático del sitio)
 *   GET  /api/sync          → gastos guardados en la nube (Netlify Function)
 *   POST /api/sync          → sube los gastos pendientes y devuelve la lista completa
 *
 * Regla de fusión: gana la versión con el `actualizado` más reciente,
 * pero nunca se pisa un cambio local que todavía está pendiente de subir
 * si es más nuevo que el remoto.
 */
(function (global) {
  'use strict';

  const URL_API = '/api/sync';
  const URL_JSON = '/data/gastos.json';

  function esRespuestaJSON(res) {
    return res.ok && (res.headers.get('content-type') || '').includes('application/json');
  }

  // Une una lista remota con lo que hay en IndexedDB.
  // `subirNuevos`: los registros nuevos quedan pendientes para subirlos a la nube
  // (se usa con el archivo JSON inicial, que todavía no existe en el servidor).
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
        // Ya está igual en ambos lados: no hay nada que cambiar.
      } else if (!subirNuevos && tRemoto >= (Number(local.actualizado) || 0)) {
        // El remoto (nube) es igual o más nuevo: lo tomamos, conservando la foto local.
        cambios.push({ ...local, ...r, foto: local.foto, pendiente: false });
      }
      // Si el local es más nuevo, se conserva tal cual (y sigue pendiente si lo estaba).
    }
    await db.guardarVarios(cambios);
    return cambios.length;
  }

  // Sube los pendientes y baja la lista completa del servidor.
  async function sincronizar() {
    const pendientes = await global.DespensaDB.pendientes();
    // Las fotos se quedan en el dispositivo para no mandar megas por la red.
    const cuerpo = pendientes.map(({ foto, pendiente, ...resto }) => ({ ...resto, tieneFoto: Boolean(foto) }));

    const res = await fetch(URL_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gastos: cuerpo })
    });
    if (!esRespuestaJSON(res)) {
      throw new Error('El servidor de sincronización no está disponible. Tus gastos siguen guardados en el celular.');
    }
    const datos = await res.json();
    const actualizados = await fusionar(datos.gastos);
    return { enviados: pendientes.length, recibidos: actualizados, total: (datos.gastos || []).length };
  }

  // Botón "Cargar datos": lee el JSON del sitio y, si existe, el de la nube.
  // Gracias al service worker (Network First) funciona también sin internet.
  async function cargarDatos() {
    const resultado = { registros: 0, fuentes: [], desdeCache: false };

    const fuentes = [
      { nombre: 'archivo JSON', url: URL_JSON, subirNuevos: true },
      { nombre: 'nube', url: URL_API, subirNuevos: false }
    ];

    for (const f of fuentes) {
      try {
        const res = await fetch(f.url, { headers: { Accept: 'application/json' } });
        if (!esRespuestaJSON(res)) continue;
        const datos = await res.json();
        resultado.registros += await fusionar(datos.gastos, { subirNuevos: f.subirNuevos });
        resultado.fuentes.push(f.nombre);
        if (res.headers.get('X-Desde-Cache')) resultado.desdeCache = true;
      } catch (e) {
        // Sin red y sin copia en caché: se ignora esta fuente.
      }
    }

    if (!resultado.fuentes.length) {
      throw new Error('No se pudieron cargar datos (sin conexión y sin copia en caché).');
    }
    return resultado;
  }

  global.DespensaSync = { sincronizar, cargarDatos, fusionar };
})(self);
