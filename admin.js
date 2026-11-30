/*
 * admin.js — Panel de administrador de Mi Despensa.
 * Solo funciona para las cuentas que estén en la variable ADMIN_USUARIOS de Netlify:
 * el servidor revisa el permiso en cada petición, así que nadie más puede usarlo.
 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const fechaCorta = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const fechaHora = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  const SEMANA = 7 * 24 * 60 * 60 * 1000;
  const ICONOS = {
    'Abarrotes': '🥫', 'Frutas y verduras': '🥕', 'Carnes': '🥩', 'Lácteos': '🥛',
    'Bebidas': '🧃', 'Limpieza': '🧽', 'Higiene': '🧴', 'Otros': '🛒'
  };

  let sesion = null;
  let usuarioActual = null;

  /* ---------- Utilidades ---------- */

  let temporizador;
  function avisar(texto, ms = 3200) {
    const t = $('#toast');
    t.textContent = texto;
    t.hidden = false;
    clearTimeout(temporizador);
    temporizador = setTimeout(() => { t.hidden = true; }, ms);
  }

  function mensaje(texto) {
    $('#admin-mensaje').textContent = texto;
    $('#admin-mensaje').hidden = !texto;
  }

  function estadoConexion() {
    const enLinea = navigator.onLine;
    $('#barra-estado').classList.toggle('online', enLinea);
    $('#barra-estado').classList.toggle('offline', !enLinea);
    $('#estado-texto').textContent = enLinea ? 'En línea' : 'Sin conexión · el panel necesita internet';
  }
  window.addEventListener('online', estadoConexion);
  window.addEventListener('offline', estadoConexion);

  async function api(ruta, opciones = {}) {
    let res;
    try {
      res = await fetch('/api/admin/' + ruta, {
        ...opciones,
        headers: { Authorization: 'Bearer ' + sesion.token, Accept: 'application/json' }
      });
    } catch (e) {
      throw new Error('Sin conexión. El panel de administrador necesita internet.');
    }
    const datos = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
    if (res.status === 401) { location.href = '/'; throw new Error('Sesión vencida'); }
    if (!res.ok) throw new Error((datos && datos.error) || 'El servidor no está disponible.');
    return datos;
  }

  function inicial(u) {
    return (u.nombre || u.usuario || u.email || '?').trim().charAt(0).toUpperCase();
  }

  function subtitulo(u) {
    const quien = u.proveedor === 'google' ? (u.email || 'Cuenta de Google') : '@' + u.usuario;
    const desde = u.creado ? ' · se registró ' + fechaHora.format(new Date(u.creado)) : '';
    return quien + desde;
  }

  /* ---------- Lista de cuentas ---------- */

  async function verUsuarios() {
    $('#vista-detalle').hidden = true;
    $('#vista-usuarios').hidden = false;
    usuarioActual = null;
    history.replaceState(null, '', '/admin.html');
    try {
      const { usuarios } = await api('usuarios');
      const nuevos = usuarios.filter((u) => u.creado && Date.now() - u.creado < SEMANA).length;
      const total = usuarios.reduce((s, u) => s + u.totalGastado, 0);
      $('#num-usuarios').textContent = usuarios.length;
      $('#num-nuevos').textContent = nuevos;
      $('#total-todos').textContent = 'Gastos de todos: ' + dinero.format(total);
      $('#lista-usuarios').replaceChildren(...usuarios.map(tarjetaUsuario));
      mensaje('');
    } catch (err) {
      mensaje(err.message);
    }
  }

  function tarjetaUsuario(u) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gasto usuario-fila';

    const ini = document.createElement('span');
    ini.className = 'icono-cat inicial-grande';
    ini.textContent = inicial(u);

    const info = document.createElement('div');
    info.className = 'info';
    const nombre = document.createElement('div');
    nombre.className = 'desc';
    nombre.textContent = u.nombre || u.usuario || u.email;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = subtitulo(u);
    info.append(nombre, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    const monto = document.createElement('span');
    monto.className = 'monto';
    monto.textContent = dinero.format(u.totalGastado);
    const num = document.createElement('span');
    num.className = 'nota';
    num.textContent = u.gastos === 1 ? '1 gasto' : `${u.gastos} gastos`;
    der.append(monto, num);
    if (u.creado && Date.now() - u.creado < SEMANA) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-nuevo';
      chip.textContent = 'Nuevo';
      der.append(chip);
    }
    if (u.admin) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-ok';
      chip.textContent = 'Admin';
      der.append(chip);
    }

    btn.append(ini, info, der);
    btn.addEventListener('click', () => verDetalle(u.id));
    li.append(btn);
    return li;
  }

  /* ---------- Detalle de una cuenta ---------- */

  async function verDetalle(id) {
    try {
      const { usuario, gastos } = await api(`usuarios/${id}/gastos`);
      usuarioActual = usuario;
      $('#vista-usuarios').hidden = true;
      $('#vista-detalle').hidden = false;
      history.replaceState(null, '', '/admin.html#' + id);
      window.scrollTo(0, 0);

      $('#detalle-inicial').textContent = inicial(usuario);
      $('#detalle-nombre').textContent = usuario.nombre || usuario.usuario || usuario.email;
      $('#detalle-sub').textContent = subtitulo(usuario);
      $('#detalle-total').textContent = dinero.format(gastos.reduce((s, g) => s + Number(g.monto || 0), 0));
      $('#detalle-num').textContent = gastos.length;
      $('#detalle-vacio').hidden = gastos.length > 0;
      $('#lista-gastos-admin').replaceChildren(...gastos.map(filaGasto));
      $('#btn-eliminar-cuenta').hidden = usuario.id === sesion.usuario.id;
      mensaje('');
    } catch (err) {
      mensaje(err.message);
    }
  }

  function filaGasto(g) {
    const li = document.createElement('li');
    li.className = 'gasto';
    const icono = document.createElement('div');
    icono.className = 'icono-cat';
    icono.textContent = ICONOS[g.categoria] || '🛒';

    const info = document.createElement('div');
    info.className = 'info';
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.textContent = g.descripcion;
    const meta = document.createElement('div');
    meta.className = 'meta';
    const fecha = g.fecha ? fechaCorta.format(new Date(g.fecha + 'T00:00:00Z')) : '';
    meta.textContent = [g.categoria, g.tienda, fecha].filter(Boolean).join(' · ');
    info.append(desc, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    const monto = document.createElement('span');
    monto.className = 'monto';
    monto.textContent = dinero.format(Number(g.monto || 0));
    const borrar = document.createElement('button');
    borrar.type = 'button';
    borrar.className = 'btn-borrar';
    borrar.textContent = 'Eliminar';
    borrar.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar "${g.descripcion}" (${dinero.format(g.monto)}) de la cuenta de ${usuarioActual.nombre}?`)) return;
      try {
        await api(`usuarios/${usuarioActual.id}/gastos/${encodeURIComponent(g.id)}`, { method: 'DELETE' });
        avisar('Gasto eliminado. También se borrará de su celular al sincronizar.');
        verDetalle(usuarioActual.id);
      } catch (err) {
        avisar(err.message);
      }
    });
    der.append(monto, borrar);

    li.append(icono, info, der);
    return li;
  }

  $('#btn-volver').addEventListener('click', verUsuarios);
  $('#btn-recargar').addEventListener('click', verUsuarios);

  $('#btn-eliminar-cuenta').addEventListener('click', async () => {
    const u = usuarioActual;
    if (!u) return;
    const nombre = u.usuario || u.email;
    const escrito = prompt(`Se eliminará la cuenta de ${u.nombre} con todos sus gastos. No se puede deshacer.\n\nPara confirmar, escribe: ${nombre}`);
    if (escrito === null) return;
    if (escrito.trim().toLowerCase() !== String(nombre).toLowerCase()) {
      avisar('El texto no coincide. No se eliminó la cuenta.');
      return;
    }
    try {
      await api(`usuarios/${u.id}`, { method: 'DELETE' });
      avisar(`Se eliminó la cuenta de ${u.nombre}.`);
      verUsuarios();
    } catch (err) {
      avisar(err.message);
    }
  });

  /* ---------- Inicio ---------- */

  (async () => {
    estadoConexion();
    sesion = await DespensaDB.leerSesion();
    if (!sesion) { location.href = '/'; return; }
    const id = location.hash.slice(1);
    if (/^[a-f0-9-]{36}$/.test(id)) {
      $('#vista-usuarios').hidden = true;
      await verDetalle(id);
    } else {
      await verUsuarios();
    }
  })();
})();
