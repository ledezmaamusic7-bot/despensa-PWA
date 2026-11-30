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
  let chatActual = null;   // id de la cuenta cuya conversación está abierta
  let vistaActual = 'vista-usuarios';

  const VISTAS = ['vista-usuarios', 'vista-detalle', 'vista-soporte', 'vista-chat'];
  function mostrar(vista) {
    vistaActual = vista;
    VISTAS.forEach((v) => { $('#' + v).hidden = v !== vista; });
    const pestana = vista === 'vista-soporte' || vista === 'vista-chat' ? 'soporte' : 'cuentas';
    document.querySelectorAll('.pestanas-admin button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.vista === pestana)));
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('.pestanas-admin button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.vista === 'soporte') verSoporte(); else verUsuarios();
  }));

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
        headers: { Authorization: 'Bearer ' + sesion.token, Accept: 'application/json', 'Content-Type': 'application/json' }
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
    mostrar('vista-usuarios');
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
      mostrar('vista-detalle');
      history.replaceState(null, '', '/admin.html#' + id);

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

  /* ---------- Soporte ---------- */

  function resumirNavegador(ua) {
    if (!ua) return '';
    const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    const nav = /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Brave/.test(ua) ? 'Brave' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
    return [so, nav].filter(Boolean).join(' · ');
  }

  function textoContexto(c) {
    if (!c) return '';
    const partes = [
      resumirNavegador(c.navegador),
      c.instalada ? 'app instalada' : 'en el navegador',
      c.gastos !== null ? `${c.gastos} gasto(s)` : '',
      c.pendientes ? `${c.pendientes} sin sincronizar` : '',
      c.version
    ];
    return '📱 ' + partes.filter(Boolean).join(' · ');
  }

  function ponerBadgeAdmin(n) {
    $('#admin-badge').hidden = !n;
    $('#admin-badge').textContent = n > 9 ? '9+' : String(n);
  }

  async function verSoporte() {
    mostrar('vista-soporte');
    chatActual = null;
    history.replaceState(null, '', '/admin.html#soporte');
    try {
      const { hilos, noLeidos } = await api('soporte');
      ponerBadgeAdmin(noLeidos);
      $('#soporte-vacio').hidden = hilos.length > 0;
      $('#lista-hilos').replaceChildren(...hilos.map(tarjetaHilo));
      mensaje('');
    } catch (err) {
      mensaje(err.message);
    }
  }

  function tarjetaHilo(h) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gasto usuario-fila';
    const ini = document.createElement('span');
    ini.className = 'icono-cat inicial-grande';
    ini.textContent = inicial(h.usuario);

    const info = document.createElement('div');
    info.className = 'info';
    const nombre = document.createElement('div');
    nombre.className = 'desc';
    nombre.textContent = h.usuario.nombre || h.usuario.usuario || h.usuario.email;
    const prev = document.createElement('div');
    prev.className = 'hilo-preview';
    prev.textContent = (h.ultimo.de === 'admin' ? 'Tú: ' : '') + h.ultimo.texto;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = fechaHora.format(new Date(h.ultimo.fecha));
    info.append(nombre, prev, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    if (h.noLeidos) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = h.noLeidos;
      der.append(b);
    }
    const chip = document.createElement('span');
    chip.className = 'chip ' + (h.estado === 'resuelto' ? 'chip-resuelto' : 'chip-abierto');
    chip.textContent = h.estado === 'resuelto' ? 'Resuelto' : 'Abierto';
    der.append(chip);

    btn.append(ini, info, der);
    btn.addEventListener('click', () => verChat(h.userId));
    li.append(btn);
    return li;
  }

  function pintarChat(mensajes, estado) {
    $('#admin-chat').replaceChildren(...mensajes.map((m) => {
      const div = document.createElement('div');
      // En el panel, tus respuestas van a la derecha y los mensajes de la persona a la izquierda
      div.className = 'burbuja ' + (m.de === 'admin' ? 'usuario' : 'admin');
      const t = document.createElement('div');
      t.textContent = m.texto;
      const f = document.createElement('span');
      f.className = 'hora';
      f.textContent = (m.de === 'admin' ? 'Tú · ' : '') + fechaHora.format(new Date(m.fecha));
      div.append(t, f);
      if (m.contexto) {
        const c = document.createElement('span');
        c.className = 'hora';
        c.textContent = textoContexto(m.contexto);
        div.append(c);
      }
      return div;
    }));
    $('#btn-resuelto').textContent = estado === 'resuelto' ? 'Reabrir caso' : 'Marcar como resuelto';
    $('#btn-resuelto').dataset.estado = estado;
    const chat = $('#admin-chat');
    chat.scrollTop = chat.scrollHeight;
  }

  async function verChat(id, { silencioso = false } = {}) {
    try {
      const { usuario, mensajes, estado } = await api(`soporte/${id}`);
      chatActual = id;
      if (!silencioso) {
        mostrar('vista-chat');
        history.replaceState(null, '', '/admin.html#soporte/' + id);
      }
      const u = usuario || { nombre: 'Cuenta eliminada' };
      $('#chat-inicial').textContent = inicial(u);
      $('#chat-nombre').textContent = u.nombre || u.usuario || u.email;
      $('#chat-sub').textContent = usuario ? subtitulo(usuario) : '';
      $('#btn-ver-gastos').hidden = !usuario;
      $('#form-respuesta').hidden = !usuario;
      pintarChat(mensajes, estado);
      mensaje('');
      api('soporte').then((d) => ponerBadgeAdmin(d.noLeidos)).catch(() => {}); // al leerla, baja el contador
    } catch (err) {
      mensaje(err.message);
    }
  }

  $('#btn-volver-soporte').addEventListener('click', verSoporte);
  $('#btn-recargar-soporte').addEventListener('click', verSoporte);
  $('#btn-ver-gastos').addEventListener('click', () => chatActual && verDetalle(chatActual));

  $('#btn-resuelto').addEventListener('click', async () => {
    if (!chatActual) return;
    const nuevo = $('#btn-resuelto').dataset.estado === 'resuelto' ? 'abierto' : 'resuelto';
    try {
      await api(`soporte/${chatActual}/estado`, { method: 'POST', body: JSON.stringify({ estado: nuevo }) });
      avisar(nuevo === 'resuelto' ? 'Caso marcado como resuelto.' : 'Caso reabierto.');
      verChat(chatActual, { silencioso: true });
    } catch (err) {
      avisar(err.message);
    }
  });

  $('#form-respuesta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const area = $('#form-respuesta textarea');
    const texto = area.value.trim();
    if (!texto || !chatActual) return;
    const boton = $('#form-respuesta button');
    boton.disabled = true;
    try {
      const { mensajes, estado } = await api(`soporte/${chatActual}`, { method: 'POST', body: JSON.stringify({ texto }) });
      area.value = '';
      pintarChat(mensajes, estado);
      avisar('Respuesta enviada. La persona la verá en su app.');
    } catch (err) {
      avisar(err.message);
    } finally {
      boton.disabled = false;
    }
  });

  // Revisa mensajes nuevos cada 30 segundos
  async function revisarSoporte() {
    if (!navigator.onLine || !sesion) return;
    try {
      if (vistaActual === 'vista-chat' && chatActual) return verChat(chatActual, { silencioso: true });
      if (vistaActual === 'vista-soporte') return verSoporte();
      const { noLeidos } = await api('soporte');
      ponerBadgeAdmin(noLeidos);
    } catch (e) { /* nada */ }
  }
  setInterval(revisarSoporte, 30000);

  /* ---------- Inicio ---------- */

  (async () => {
    estadoConexion();
    sesion = await DespensaDB.leerSesion();
    if (!sesion) { location.href = '/'; return; }
    const hash = location.hash.slice(1);
    if (/^soporte\/[a-f0-9-]{36}$/.test(hash)) await verChat(hash.split('/')[1]);
    else if (hash === 'soporte') await verSoporte();
    else if (/^[a-f0-9-]{36}$/.test(hash)) await verDetalle(hash);
    else await verUsuarios();
    revisarSoporte();
  })();
})();
