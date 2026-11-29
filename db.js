/*
 * db.js — Almacenamiento local con IndexedDB.
 * Se usa desde la página Y desde el service worker (importScripts),
 * por eso es un script clásico que expone `DespensaDB` en el ámbito global.
 *
 * Cada gasto tiene la forma:
 * { id, descripcion, monto, categoria, tienda, fecha, foto?, actualizado, pendiente, eliminado? }
 *   - pendiente: true  → cambió en este dispositivo y aún no se sube al servidor
 *   - eliminado: true  → borrado lógico, para que el borrado también se sincronice
 */
(function (global) {
  'use strict';

  const DB_NOMBRE = 'despensa-db';
  const DB_VERSION = 1;
  const STORE = 'gastos';
  let conexion = null;

  function abrir() {
    if (conexion) return conexion;
    conexion = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NOMBRE, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { conexion = null; reject(req.error); };
    });
    return conexion;
  }

  function comoPromesa(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function alTerminar(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function todos() {
    const db = await abrir();
    return comoPromesa(db.transaction(STORE).objectStore(STORE).getAll());
  }

  async function obtener(id) {
    const db = await abrir();
    return comoPromesa(db.transaction(STORE).objectStore(STORE).get(id));
  }

  async function guardar(gasto) {
    const db = await abrir();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(gasto);
    await alTerminar(tx);
    return gasto;
  }

  async function guardarVarios(lista) {
    if (!lista.length) return;
    const db = await abrir();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    lista.forEach((g) => store.put(g));
    await alTerminar(tx);
  }

  async function pendientes() {
    return (await todos()).filter((g) => g.pendiente);
  }

  global.DespensaDB = { todos, obtener, guardar, guardarVarios, pendientes };
})(self);
