/*
 * lista.js — Lista del súper de TicketeoMex.
 *
 * - Escribes lo que necesitas comprar; se guarda en el celular (IndexedDB, almacén "lista")
 *   y se sincroniza con tu cuenta como los gastos (funciona sin internet).
 * - Al registrar un gasto o un ticket, los productos de la lista que coinciden se palomean solos.
 * - "Quizá te falte": sugiere lo que compras seguido y ya toca volver a comprar
 *   (según cada cuántos días lo compras normalmente).
 * Todo se dibuja con textContent (nunca innerHTML).
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const PALABRAS_VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'sin', 'para', 'y', 'en', 'pza', 'pzas', 'pz', 'kg', 'gr', 'lt', 'ml']);

  let ctx = null;
  let ultimosGastos = [];

  const el = {
    form: $('#form-lista'),
    lista: $('#lista-super'),
    vacia: $('#lista-super-vacia'),
    limpiar: $('#btn-limpiar-lista'),
    badge: $('#badge-lista'),
    bloqueSug: $('#bloque-sugerencias'),
    sugerencias: $('#lista-sugerencias')
  };

  /* ---------- Comparar nombres de productos ---------- */

  const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\(x[\d.]+\)/g, ' ').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();

  const palabras = (t) => normalizar(t).split(' ').filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p) && !/^\d+[a-z]*$/.test(p));

  // "leche" coincide con "Leche Lala 1L x4"; "papel higienico" con "Papel Hig Petalo 4 rollos"
  function coincide(renglon, descripcion) {
    const buscadas = palabras(renglon);
    const tiene = palabras(descripcion);
    if (!buscadas.length || !tiene.length) return false;
    const esta = (p) => tiene.some((t) => t.startsWith(p.slice(0, 5)) || p.startsWith(t.slice(0, 5)));
    const encontradas = buscadas.filter(esta).length;
    return esta(buscadas[0]) && encontradas >= Math.ceil(buscadas.length / 2);
  }

  /* ---------- Datos ---------- */

  async function renglones() {
    return (await DespensaDB.lista()).filter((x) => !x.eliminado);
  }

  async function guardar(cambios) {
    await DespensaDB.guardarLista(cambios.map((x) => ({ ...x, actualizado: Date.now(), pendiente: true })));
    await render(ultimosGastos);
    ctx.actualizarPendientes();
    ctx.avisarPestanas();
    ctx.programarSync();
  }

  async function agregar(nombre, cantidad = '') {
    nombre = String(nombre).trim().slice(0, 80);
    if (!nombre) return;
    const existente = (await renglones()).find((x) => !x.hecho && normalizar(x.nombre) === normalizar(nombre));
    if (existente) { ctx.avisar(`"${existente.nombre}" ya está en tu lista.`); return; }
    await guardar([{ id: ctx.nuevoId(), nombre, cantidad: String(cantidad).trim().slice(0, 20), hecho: false }]);
  }

  // Se llama al guardar gastos: palomea lo que se compró. Devuelve cuántos renglones se palomearon.
  async function palomear(gastos) {
    if (!ctx) return 0;
    const pendientes = (await renglones()).filter((x) => !x.hecho);
    const comprados = pendientes.filter((x) => gastos.some((g) => coincide(x.nombre, g.descripcion)));
    if (comprados.length) await guardar(comprados.map((x) => ({ ...x, hecho: true })));
    return comprados.length;
  }

  /* ---------- Sugerencias: lo que compras seguido ---------- */

  function sugerencias(gastos, enLista) {
    const hoy = new Date(ctx.hoyISO() + 'T00:00:00Z');
    const grupos = new Map();
    for (const g of gastos) {
      if (!g.fecha) continue;
      const clave = palabras(g.descripcion).slice(0, 2).join(' ');
      if (!clave) continue;
      const grupo = grupos.get(clave) || { nombre: g.descripcion.replace(/\s*\(x[\d.]+\)/, ''), fechas: new Set(), ultima: '' };
      grupo.fechas.add(g.fecha);
      if (g.fecha > grupo.ultima) { grupo.ultima = g.fecha; grupo.nombre = g.descripcion.replace(/\s*\(x[\d.]+\)/, ''); }
      grupos.set(clave, grupo);
    }
    const lista = [];
    for (const grupo of grupos.values()) {
      const fechas = [...grupo.fechas].sort();
      if (fechas.length < 2) continue;
      const dias = (a, b) => (new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000;
      const cada = dias(fechas[0], fechas[fechas.length - 1]) / (fechas.length - 1);
      const desde = dias(grupo.ultima, hoy.toISOString().slice(0, 10));
      if (cada < 2 || desde < 3 || desde < cada * 0.9 || desde > 120) continue;
      if (enLista.some((x) => !x.hecho && coincide(x.nombre, grupo.nombre))) continue;
      lista.push({ nombre: grupo.nombre, desde: Math.round(desde), cada: Math.round(cada), urgencia: desde / cada });
    }
    return lista.sort((a, b) => b.urgencia - a.urgencia).slice(0, 6);
  }

  /* ---------- Dibujar ---------- */

  function crearRenglon(x) {
    const li = document.createElement('li');
    li.className = 'renglon' + (x.hecho ? ' hecho' : '');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = Boolean(x.hecho);
    check.setAttribute('aria-label', (x.hecho ? 'Desmarcar ' : 'Marcar ') + x.nombre);
    check.addEventListener('change', () => guardar([{ ...x, hecho: check.checked }]));
    const nombre = document.createElement('span');
    nombre.className = 'renglon-nombre';
    nombre.textContent = x.nombre;
    const cant = document.createElement('span');
    cant.className = 'renglon-cant';
    cant.textContent = x.cantidad || '';
    const quitar = document.createElement('button');
    quitar.type = 'button';
    quitar.className = 'btn-icono-texto';
    quitar.setAttribute('aria-label', 'Quitar ' + x.nombre);
    quitar.textContent = '✕';
    quitar.addEventListener('click', () => guardar([{ ...x, eliminado: true }]));
    const etiqueta = document.createElement('label');
    etiqueta.className = 'renglon-check';
    etiqueta.append(check, nombre);
    li.append(etiqueta, cant, quitar);
    return li;
  }

  async function render(gastos) {
    if (!ctx) return;
    ultimosGastos = gastos || ultimosGastos;
    const todos = await renglones();
    const faltan = todos.filter((x) => !x.hecho).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const hechos = todos.filter((x) => x.hecho).sort((a, b) => (b.actualizado || 0) - (a.actualizado || 0));
    el.lista.replaceChildren(...faltan.map(crearRenglon), ...hechos.map(crearRenglon));
    el.vacia.hidden = todos.length > 0;
    el.limpiar.hidden = hechos.length === 0;
    el.badge.hidden = faltan.length === 0;
    el.badge.textContent = faltan.length > 9 ? '9+' : String(faltan.length);

    const sug = sugerencias(ultimosGastos, todos);
    el.bloqueSug.hidden = sug.length === 0;
    el.sugerencias.replaceChildren(...sug.map((s) => {
      const li = document.createElement('li');
      const texto = document.createElement('div');
      const nombre = document.createElement('strong');
      nombre.textContent = s.nombre;
      const detalle = document.createElement('span');
      detalle.className = 'nota';
      detalle.textContent = `Lo compraste hace ${s.desde} días · sueles comprarlo cada ${s.cada} días`;
      texto.append(nombre, detalle);
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.className = 'btn btn-chico btn-secundario';
      boton.textContent = '+ Agregar';
      boton.addEventListener('click', () => agregar(s.nombre));
      li.append(texto, boton);
      return li;
    }));
  }

  function iniciar(contexto) {
    ctx = contexto;
    el.form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await agregar(el.form.nombre.value, el.form.cantidad.value);
      el.form.reset();
      el.form.nombre.focus();
    });
    el.limpiar.addEventListener('click', async () => {
      const hechos = (await renglones()).filter((x) => x.hecho);
      await guardar(hechos.map((x) => ({ ...x, eliminado: true })));
      ctx.avisar(`Se quitaron ${hechos.length} producto(s) comprados.`);
    });
  }

  global.DespensaLista = { iniciar, render, palomear, agregar, coincide };
})(window);
