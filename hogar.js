/*
 * hogar.js — Despensa compartida (TicketeoMex).
 *
 * Varias cuentas (por ejemplo, una familia) forman un "hogar" con un código de invitación.
 * Cada quien sigue registrando sus gastos en su cuenta; en esta pestaña se ven juntos:
 *   - presupuesto compartido del mes y cuánto queda entre todos,
 *   - cuánto lleva gastado cada miembro,
 *   - los últimos gastos de la casa y su estado de cuenta.
 * Los datos vienen de /api/hogar (necesita internet); se guarda una copia para verla sin conexión.
 * Todo se dibuja con textContent (nunca innerHTML).
 */
(function (global) {
  'use strict';

  const raiz = document.querySelector('#hogar-contenido');
  let ctx = null;
  let vista = null;          // última respuesta de /api/hogar
  let cargando = false;
  let editandoPresupuesto = false;

  /* ---------- Utilidades ---------- */

  function h(etiqueta, clase, ...hijos) {
    const e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    hijos.flat().forEach((x) => {
      if (x == null || x === false) return;
      e.append(typeof x === 'string' || typeof x === 'number' ? document.createTextNode(String(x)) : x);
    });
    return e;
  }

  function boton(texto, clase, alClic, tipo = 'button') {
    const b = h('button', clase, texto);
    b.type = tipo;
    if (alClic) b.addEventListener('click', alClic);
    return b;
  }

  async function api(ruta, opciones = {}) {
    const sesion = await DespensaDB.leerSesion();
    if (!sesion) throw new Error('Inicia sesión.');
    let res;
    try {
      res = await fetch('/api/hogar' + ruta, {
        ...opciones,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sesion.token }
      });
    } catch (e) {
      throw new Error('Necesitas internet para esto.');
    }
    const datos = await res.json().catch(() => ({}));
    if (res.status === 401) { DespensaAuth.sesionExpirada(); throw new Error('Tu sesión expiró.'); }
    if (!res.ok) throw new Error(datos.error || 'No se pudo completar. Intenta de nuevo.');
    return datos;
  }

  async function recibir(datos) {
    vista = datos && datos.hogar ? datos : null;
    await DespensaDB.guardarExtra('hogar', vista);
    document.querySelector('#reporte-alcance').hidden = !vista;
    dibujar();
  }

  /* ---------- Cargar ---------- */

  async function actualizar() {
    if (!ctx || cargando) return;
    if (vista === null) {
      const copia = await DespensaDB.leerExtra('hogar');
      if (copia) { vista = copia; dibujar(); }
    }
    if (!navigator.onLine) { dibujar(); return; }
    cargando = true;
    if (!vista) dibujarCargando();
    try {
      await recibir(await api(''));
    } catch (e) {
      dibujar(e.message);
    } finally {
      cargando = false;
    }
  }

  /* ---------- Pantallas ---------- */

  function dibujarCargando() {
    raiz.replaceChildren(h('section', 'tarjeta', h('p', 'nota centro', 'Cargando tu hogar…')));
  }

  function sinHogar(mensajeError) {
    const intro = h('section', 'tarjeta hogar-intro',
      h('h2', '', 'Despensa compartida'),
      h('p', 'nota', 'Junta a tu familia o a quienes viven contigo en un "hogar": cada quien registra sus compras en su cuenta y aquí ven el presupuesto de la casa, cuánto lleva cada quien y el estado de cuenta de todos.'));
    if (mensajeError) intro.append(h('p', 'aviso', mensajeError));

    const formCrear = h('form', 'hogar-form');
    const nombre = h('input');
    nombre.name = 'nombre';
    nombre.maxLength = 40;
    nombre.placeholder = 'Ej. Casa López';
    nombre.setAttribute('aria-label', 'Nombre del hogar');
    formCrear.append(nombre, boton('Crear hogar', 'btn btn-primario', null, 'submit'));
    formCrear.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await recibir(await api('/crear', { method: 'POST', body: JSON.stringify({ nombre: nombre.value }) }));
        ctx.avisar('Hogar creado. Comparte el código con tu familia.');
      } catch (err) { ctx.avisar(err.message); }
    });

    const formUnirse = h('form', 'hogar-form');
    const codigo = h('input', 'input-codigo-hogar');
    codigo.name = 'codigo';
    codigo.maxLength = 8;
    codigo.placeholder = 'Código de 6 letras';
    codigo.autocapitalize = 'characters';
    codigo.setAttribute('aria-label', 'Código del hogar');
    formUnirse.append(codigo, boton('Unirme', 'btn btn-secundario', null, 'submit'));
    formUnirse.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await recibir(await api('/unirse', { method: 'POST', body: JSON.stringify({ codigo: codigo.value }) }));
        ctx.avisar(`Te uniste a "${vista.hogar.nombre}".`);
      } catch (err) { ctx.avisar(err.message); }
    });

    const crear = h('section', 'tarjeta', h('h2', '', 'Crear un hogar'), h('p', 'nota', 'Tú serás el primer miembro y recibirás un código para invitar.'), formCrear);
    const unirse = h('section', 'tarjeta', h('h2', '', 'Unirme con un código'), h('p', 'nota', 'Pídele el código a quien creó el hogar.'), formUnirse);
    if (!navigator.onLine) {
      raiz.replaceChildren(intro, h('p', 'aviso', 'Necesitas internet para crear o unirte a un hogar.'));
      return;
    }
    raiz.replaceChildren(intro, crear, unirse);
  }

  function conHogar(mensajeError) {
    const { hogar, miembros, gastos } = vista;
    const yo = ctx.sesion() ? ctx.sesion().usuario.id : null;
    const mes = ctx.hoyISO().slice(0, 7);
    const delMes = gastos.filter((g) => (g.fecha || '').startsWith(mes));
    const total = delMes.reduce((s, g) => s + Number(g.monto || 0), 0);
    const pres = (vista.presupuestos || []).find((p) => p.mes === mes);
    const nombreDe = new Map(miembros.map((m) => [m.id, m.id === yo ? 'Tú' : m.nombre]));
    const nombreMes = new Date(mes + '-01T00:00:00Z').toLocaleDateString('es-MX', { month: 'long', timeZone: 'UTC' });

    /* Encabezado del hogar con el código para invitar */
    const codigo = h('strong', 'hogar-codigo', hogar.codigo);
    const compartir = boton('Invitar', 'btn btn-chico btn-secundario', async () => {
      const texto = `Únete a nuestra despensa "${hogar.nombre}" en TicketeoMex: entra a ${location.origin}, abre la pestaña Hogar y escribe el código ${hogar.codigo}`;
      try {
        if (navigator.share) await navigator.share({ title: 'TicketeoMex', text: texto });
        else { await navigator.clipboard.writeText(texto); ctx.avisar('Invitación copiada. Pégala en WhatsApp.'); }
      } catch (e) { /* el usuario canceló */ }
    });
    const cab = h('section', 'tarjeta hogar-cab',
      h('div', 'hogar-titulo', h('div', '', h('p', 'etiqueta', 'Despensa compartida'), h('h2', '', hogar.nombre)), compartir),
      h('p', 'nota', 'Código para invitar: ', codigo, ` · ${miembros.length} ${miembros.length === 1 ? 'miembro' : 'miembros'}`));
    if (mensajeError) cab.append(h('p', 'aviso', mensajeError + ' Se muestra la última copia guardada.'));

    /* Presupuesto compartido */
    const presTarjeta = h('section', 'tarjeta');
    const editar = boton(pres ? 'Editar' : 'Definir', 'btn-texto', () => { editandoPresupuesto = true; dibujar(); });
    presTarjeta.append(h('div', 'presupuesto-cab', h('h2', '', `Presupuesto de la casa · ${nombreMes}`), editandoPresupuesto ? null : editar));
    if (editandoPresupuesto || !pres) {
      const form = h('form', 'form-presupuesto');
      const fila = h('div', 'form-pres-fila');
      const monto = h('input');
      monto.type = 'number';
      monto.inputMode = 'decimal';
      monto.min = '1';
      monto.step = '0.01';
      monto.required = true;
      monto.placeholder = 'Ej. 8000';
      monto.value = pres ? pres.monto : '';
      monto.setAttribute('aria-label', 'Presupuesto compartido del mes');
      fila.append(monto, boton('Guardar', 'btn btn-primario', null, 'submit'));
      if (pres) fila.append(boton('Cancelar', 'btn btn-claro', () => { editandoPresupuesto = false; dibujar(); }));
      form.append(fila);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await recibir(await api('/presupuesto', { method: 'PUT', body: JSON.stringify({ mes, monto: Number(monto.value) }) }));
          editandoPresupuesto = false;
          dibujar();
          ctx.avisar('Presupuesto de la casa guardado para todos.');
        } catch (err) { ctx.avisar(err.message); }
      });
      if (!pres) presTarjeta.append(h('p', 'nota', '¿Cuánto quieren gastar entre todos este mes?'));
      presTarjeta.append(form);
    }
    if (pres && !editandoPresupuesto) {
      const restante = pres.monto - total;
      const pct = (total / pres.monto) * 100;
      const estado = pct > 100 ? 'excedido' : pct >= 80 ? 'alerta' : '';
      const medidor = h('div', 'medidor' + (estado ? ' ' + estado : ''), h('span'));
      medidor.firstChild.style.width = Math.min(pct, 100).toFixed(1) + '%';
      medidor.setAttribute('role', 'progressbar');
      medidor.setAttribute('aria-valuenow', String(Math.round(Math.min(pct, 100))));
      presTarjeta.append(
        h('p', 'restante-etiqueta', restante < 0 ? 'Se pasaron por' : 'Les quedan'),
        h('p', 'restante' + (restante < 0 ? ' excedido' : ''), ctx.dinero.format(Math.abs(restante))),
        medidor,
        h('div', 'medidor-texto', h('span', '', 'Gastado ', h('b', '', ctx.dinero.format(total))), h('span', '', 'de ', h('b', '', ctx.dinero.format(pres.monto)), ` · ${Math.round(pct)}%`)));
    } else if (!pres) {
      presTarjeta.append(h('p', 'nota', `Este mes llevan ${ctx.dinero.format(total)} entre todos.`));
    }

    /* Cuánto lleva cada miembro */
    const porMiembro = miembros.map((m) => ({
      ...m, gastado: delMes.filter((g) => g.autor === m.id).reduce((s, g) => s + Number(g.monto || 0), 0)
    })).sort((a, b) => b.gastado - a.gastado);
    const filas = porMiembro.map((m) => {
      const fila = h('div', 'categoria');
      const barra = h('div', 'barra', h('span'));
      barra.firstChild.style.width = (total ? (m.gastado / total) * 100 : 0).toFixed(1) + '%';
      fila.append(h('span', '', (m.id === yo ? 'Tú' : m.nombre) + (m.usuario ? ` (@${m.usuario})` : '')), h('span', 'monto', ctx.dinero.format(m.gastado)), barra);
      return fila;
    });
    const miembrosTarjeta = h('section', 'tarjeta', h('h2', '', 'Quién lleva cuánto este mes'), h('div', 'categorias', filas));

    /* Últimos gastos de la casa */
    const recientes = [...gastos].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')).slice(0, 15);
    const listaGastos = h('ul', 'lista lista-compacta', recientes.map((g) => h('li', 'gasto gasto-compacto',
      h('div', 'icono-cat', ctx.iconos[g.categoria] || '🛒'),
      h('div', 'info', h('div', 'desc', g.descripcion), h('div', 'meta', [nombreDe.get(g.autor) || '—', g.tienda,
        g.fecha ? new Date(g.fecha + 'T00:00:00Z').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''].filter(Boolean).join(' · '))),
      h('div', 'derecha', h('span', 'monto', ctx.dinero.format(Number(g.monto || 0)))))));
    const recientesTarjeta = h('section', '', h('h2', 'titulo-seccion', 'Últimos gastos de la casa'),
      recientes.length ? listaGastos : h('p', 'vacio', 'Todavía no hay gastos sincronizados de este hogar.'),
      h('p', 'nota centro', 'Los gastos de cada quien aparecen aquí cuando su celular se sincroniza.'));

    /* Acciones */
    const reporte = boton('Ver estado de cuenta de la casa', 'btn btn-secundario btn-bloque', () => DespensaReporte.abrir(mes, { alcance: 'hogar' }));
    const recargar = boton('Actualizar', 'btn btn-claro', () => actualizar());
    const salir = boton('Salir del hogar', 'btn btn-claro btn-peligro', async () => {
      if (!confirm(`¿Salir de "${hogar.nombre}"? Tus gastos siguen en tu cuenta.`)) return;
      try { await recibir(await api('/salir', { method: 'POST' })); ctx.avisar('Saliste del hogar.'); } catch (err) { ctx.avisar(err.message); }
    });
    const acciones = h('div', 'hogar-acciones', reporte, h('div', 'acciones', recargar, salir));

    raiz.replaceChildren(cab, presTarjeta, miembrosTarjeta, recientesTarjeta, acciones);
  }

  function dibujar(mensajeError) {
    if (!ctx) return;
    if (vista && vista.hogar) conHogar(mensajeError);
    else sinHogar(mensajeError);
  }

  function iniciar(contexto) {
    ctx = contexto;
    // Carga en segundo plano para saber si hay hogar (y mostrar la opción en el estado de cuenta)
    DespensaDB.leerExtra('hogar').then((copia) => {
      vista = copia;
      document.querySelector('#reporte-alcance').hidden = !vista;
      if (navigator.onLine) api('').then(recibir).catch(() => {});
    });
  }

  // Para el estado de cuenta del hogar
  function datos() { return vista; }

  global.DespensaHogar = { iniciar, actualizar, datos };
})(window);
