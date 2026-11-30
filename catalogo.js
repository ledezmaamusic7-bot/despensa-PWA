/*
 * catalogo.js — Catálogo de productos comunes de despensa (datos JSON).
 * Se carga de /data/catalogo.json con la estrategia Network First del service worker,
 * así que también funciona sin internet.
 *
 * Se usa para:
 *   - Autocompletar el campo "Producto" del formulario.
 *   - Elegir la categoría sola según lo que escribas o lo que se lea del ticket.
 */
(function (global) {
  'use strict';

  const URL_CATALOGO = '/data/catalogo.json';
  let productos = [];
  let promesa = null;

  // " LECHE LALA 1L" → mayúsculas, sin acentos ni símbolos, con espacio al inicio
  function normalizar(texto) {
    return ' ' + String(texto || '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9Ñ]+/g, ' ')
      .trim();
  }

  function cargar() {
    promesa ||= fetch(URL_CATALOGO, { headers: { Accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : { productos: [] }))
      .then((datos) => {
        productos = (datos.productos || []).map((p) => ({
          ...p,
          clavesNorm: (p.claves || []).map((c) => normalizar(c).trim()).filter(Boolean)
        }));
        return productos;
      })
      .catch(() => {
        promesa = null;
        return [];
      });
    return promesa;
  }

  // Busca la clave más específica (la más larga) que aparezca al inicio de una palabra.
  // "AGUACATE HASS" → gana AGUACATE (Frutas y verduras) sobre AGUA (Bebidas).
  function categoria(nombre) {
    const n = normalizar(nombre);
    let mejor = null;
    let largo = 0;
    for (const p of productos) {
      for (const clave of p.clavesNorm) {
        if (clave.length > largo && n.includes(' ' + clave)) {
          mejor = p.categoria;
          largo = clave.length;
        }
      }
    }
    return mejor;
  }

  function nombres() {
    return productos.map((p) => p.nombre);
  }

  global.DespensaCatalogo = { cargar, categoria, nombres };
})(self);
