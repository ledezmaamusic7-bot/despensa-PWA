/*
 * app.js — Lógica de la interfaz de Mi Despensa.
 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const fechaCorta = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  const ICONOS = {
    'Abarrotes': '🥫', 'Frutas y verduras': '🥕', 'Carnes': '🥩', 'Lácteos': '🥛',
    'Bebidas': '🧃', 'Limpieza': '🧽', 'Higiene': '🧴', 'Otros': '🛒'
  };

  const el = {
    barra: $('#barra-estado'),
    estadoTexto: $('#estado-texto'),
    estadoPendientes: $('#estado-pendientes'),
    btnInstalar: $('#btn-instalar'),
    avisoIos: $('#aviso-ios'),
    totalMes: $('#total-mes'),
    totalGeneral: $('#total-general'),
    numGastos: $('#num-gastos'),
    categorias: $('#categorias'),
    btnCargar: $('#btn-cargar'),
    btnSync: $('#btn-sync'),
    infoSync: $('#info-sync'),
    form: $('#form-gasto'),
    btnCamara: $('#btn-camara'),
    inputFoto: $('#input-foto'),
    fotoPreview: $('#foto-preview'),
    btnQuitarFoto: $('#btn-quitar-foto'),
    lista: $('#lista-gastos'),
    listaVacia: $('#lista-vacia'),
    modalCamara: $('#modal-camara'),
    video: $('#video'),
    canvas: $('#canvas'),
    camaraError: $('#camara-error'),
    btnCapturar: $('#btn-capturar'),
    btnVoltear: $('#btn-voltear'),
    btnCancelarCamara: $('#btn-cancelar-camara'),
    modalFoto: $('#modal-foto'),
    fotoGrande: $('#foto-grande'),
    toast: $('#toast'),
    usuarioFoto: $('#usuario-foto'),
    usuarioInicial: $('#usuario-inicial'),
    usuarioNombre: $('#usuario-nombre'),
    usuarioDetalle: $('#usuario-detalle'),
    btnSalir: $('#btn-salir')
  };

  let sesionActual = null; // { token, usuario: { id, nombre, usuario, email, foto, proveedor } }

  let fotoActual = null;   // dataURL de la foto del ticket en el formulario
  let sincronizando = false;

  /* ================= Utilidades ================= */

  function hoyISO() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }

  function nuevoId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'g-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  let temporizadorToast;
  function avisar(mensaje, ms = 3200) {
    el.toast.textContent = mensaje;
    el.toast.hidden = false;
    clearTimeout(temporizadorToast);
    temporizadorToast = setTimeout(() => { el.toast.hidden = true; }, ms);
  }

  function vibrar(patron) {
    if (navigator.vibrate) navigator.vibrate(patron);
  }

  /* ================= Barra de estado online / offline ================= */

  function actualizarEstado() {
    const enLinea = navigator.onLine;
    el.barra.classList.toggle('online', enLinea);
    el.barra.classList.toggle('offline', !enLinea);
    el.estadoTexto.textContent = enLinea ? 'En línea' : 'Sin conexión · modo offline';
  }

  async function actualizarPendientes() {
    const n = (await DespensaDB.pendientes()).length;
    el.estadoPendientes.hidden = n === 0;
    el.estadoPendientes.textContent = n === 1 ? '1 sin sincronizar' : `${n} sin sincronizar`;
  }

  function mostrarUltimaSync() {
    const t = Number(localStorage.getItem('ultimaSync-' + (sesionActual ? sesionActual.usuario.id : '')));
    el.infoSync.textContent = t
      ? 'Última sincronización: ' + new Date(t).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })
      : '';
  }

  window.addEventListener('online', () => {
    actualizarEstado();
    if (!sesionActual) return;
    avisar('Conexión recuperada. Sincronizando…');
    sincronizarAhora({ silencioso: true });
    // La red a veces tarda unos segundos en estar lista: segundo intento.
    setTimeout(async () => {
      if ((await DespensaDB.pendientes()).length) sincronizarAhora({ silencioso: true });
    }, 4000);
  });

  // Avisa a otras pestañas/ventanas abiertas de la app que hubo cambios.
  const canal = 'BroadcastChannel' in window ? new BroadcastChannel('despensa') : null;
  if (canal) {
    canal.onmessage = (e) => {
      if (e.data === 'sesion') location.reload(); // se inició o cerró sesión en otra pestaña
      else if (sesionActual) { render(); mostrarUltimaSync(); }
    };
  }
  const avisarPestanas = () => canal && canal.postMessage('cambio');
  window.addEventListener('offline', () => {
    actualizarEstado();
    avisar('Sin internet. Tus gastos se guardan en el celular.');
  });

  /* ================= Render ================= */

  async function render() {
    const gastos = (await DespensaDB.todos())
      .filter((g) => !g.eliminado)
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.actualizado - a.actualizado));

    // Resumen
    const mes = hoyISO().slice(0, 7);
    const total = gastos.reduce((s, g) => s + Number(g.monto || 0), 0);
    const totalMes = gastos.filter((g) => (g.fecha || '').startsWith(mes)).reduce((s, g) => s + Number(g.monto || 0), 0);
    el.totalMes.textContent = dinero.format(totalMes);
    el.totalGeneral.textContent = dinero.format(total);
    el.numGastos.textContent = gastos.length === 1 ? '1 gasto' : `${gastos.length} gastos`;

    // Por categoría
    const porCat = {};
    gastos.forEach((g) => { porCat[g.categoria] = (porCat[g.categoria] || 0) + Number(g.monto || 0); });
    const top = Object.entries(porCat).sort((a, b) => b[1] - a[1]).slice(0, 5);
    el.categorias.replaceChildren(...top.map(([cat, monto]) => {
      const fila = document.createElement('div');
      fila.className = 'categoria';
      const nombre = document.createElement('span');
      nombre.textContent = `${ICONOS[cat] || '🛒'} ${cat}`;
      const m = document.createElement('span');
      m.className = 'monto';
      m.textContent = dinero.format(monto);
      const barra = document.createElement('div');
      barra.className = 'barra';
      const relleno = document.createElement('span');
      relleno.style.width = (total ? (monto / total) * 100 : 0).toFixed(1) + '%';
      barra.append(relleno);
      fila.append(nombre, m, barra);
      return fila;
    }));

    // Lista
    el.listaVacia.hidden = gastos.length > 0;
    el.lista.replaceChildren(...gastos.map(crearItem));

    actualizarPendientes();
  }

  function crearItem(g) {
    const li = document.createElement('li');
    li.className = 'gasto';

    let visual;
    if (g.foto) {
      visual = document.createElement('button');
      visual.type = 'button';
      visual.className = 'miniatura';
      visual.setAttribute('aria-label', 'Ver foto del ticket');
      const img = document.createElement('img');
      img.src = g.foto;
      img.alt = '';
      visual.append(img);
      visual.addEventListener('click', () => {
        el.fotoGrande.src = g.foto;
        el.modalFoto.showModal();
      });
    } else {
      visual = document.createElement('div');
      visual.className = 'icono-cat';
      visual.textContent = ICONOS[g.categoria] || '🛒';
    }

    const info = document.createElement('div');
    info.className = 'info';
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.textContent = g.descripcion;
    const meta = document.createElement('div');
    meta.className = 'meta';
    const fecha = g.fecha ? fechaCorta.format(new Date(g.fecha + 'T00:00:00Z')) : '';
    meta.textContent = [g.tienda, fecha].filter(Boolean).join(' · ');
    info.append(desc, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    const monto = document.createElement('span');
    monto.className = 'monto';
    monto.textContent = dinero.format(Number(g.monto || 0));
    const chip = document.createElement('span');
    chip.className = 'chip ' + (g.pendiente ? 'chip-pendiente' : 'chip-ok');
    chip.textContent = g.pendiente ? 'Pendiente' : 'Sincronizado';
    const borrar = document.createElement('button');
    borrar.type = 'button';
    borrar.className = 'btn-borrar';
    borrar.textContent = 'Eliminar';
    borrar.addEventListener('click', () => eliminarGasto(g));
    der.append(monto, chip, borrar);

    li.append(visual, info, der);
    return li;
  }

  /* ================= Alta y baja de gastos ================= */

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = new FormData(el.form);
    const monto = Math.round(parseFloat(datos.get('monto')) * 100) / 100;
    if (!(monto > 0)) { avisar('Escribe un monto válido.'); return; }

    const gasto = {
      id: nuevoId(),
      descripcion: datos.get('descripcion').trim(),
      monto,
      categoria: datos.get('categoria'),
      tienda: (datos.get('tienda') || '').trim(),
      fecha: datos.get('fecha'),
      foto: fotoActual,
      actualizado: Date.now(),
      pendiente: true
    };

    await DespensaDB.guardar(gasto);
    vibrar(40);
    el.form.reset();
    el.form.fecha.value = hoyISO();
    quitarFoto();
    await render();
    avisarPestanas();
    avisar(navigator.onLine ? 'Gasto guardado.' : 'Gasto guardado sin conexión. Se sincronizará después.');
    programarSync();
  });

  async function eliminarGasto(g) {
    if (!confirm(`¿Eliminar "${g.descripcion}"?`)) return;
    // Borrado lógico: así el borrado también se sincroniza con la nube.
    await DespensaDB.guardar({ ...g, eliminado: true, foto: null, pendiente: true, actualizado: Date.now() });
    vibrar([30, 40, 30]);
    await render();
    avisarPestanas();
    programarSync();
  }

  /* ================= Sincronización ================= */

  async function programarSync() {
    // Background Sync: el service worker sincroniza aunque cierres la app (Chrome/Android).
    if ('serviceWorker' in navigator && 'SyncManager' in window) {
      try {
        const reg = await navigator.serviceWorker.ready;
        await reg.sync.register('sync-gastos');
        return;
      } catch (e) { /* si falla, se sincroniza desde la página */ }
    }
    if (navigator.onLine) sincronizarAhora({ silencioso: true });
  }

  async function sincronizarAhora({ silencioso = false } = {}) {
    if (sincronizando) return;
    if (!navigator.onLine) {
      if (!silencioso) avisar('Sin conexión. Se sincronizará al volver el internet.');
      return;
    }
    sincronizando = true;
    el.btnSync.disabled = true;
    try {
      const r = await DespensaSync.sincronizar();
      localStorage.setItem('ultimaSync-' + sesionActual.usuario.id, Date.now());
      mostrarUltimaSync();
      await render();
      avisarPestanas();
      if (!silencioso) avisar(`Sincronizado: ${r.enviados} enviados, ${r.total} en la nube.`);
    } catch (err) {
      await actualizarPendientes();
      if (err.sinSesion) DespensaAuth.sesionExpirada();
      else if (!silencioso) avisar(err.message || 'No se pudo sincronizar.');
    } finally {
      sincronizando = false;
      el.btnSync.disabled = false;
    }
  }

  el.btnSync.addEventListener('click', () => sincronizarAhora());

  // Botón "Cargar datos"
  el.btnCargar.addEventListener('click', async () => {
    el.btnCargar.disabled = true;
    try {
      const r = await DespensaSync.cargarDatos();
      await render();
      avisarPestanas();
      const origen = r.desdeCache ? ' (copia en caché, sin conexión)' : '';
      avisar(`Datos cargados desde ${r.fuentes.join(' y ')}${origen}: ${r.registros} registros nuevos o actualizados.`);
      if (await DespensaDB.pendientes().then((p) => p.length)) programarSync();
    } catch (err) {
      avisar(err.message);
    } finally {
      el.btnCargar.disabled = false;
    }
  });

  /* ================= Cámara (sensor nativo) ================= */

  function mostrarFoto(dataUrl) {
    fotoActual = dataUrl;
    el.fotoPreview.querySelector('img').src = dataUrl;
    el.fotoPreview.hidden = false;
  }

  function quitarFoto() {
    fotoActual = null;
    el.fotoPreview.hidden = true;
    el.fotoPreview.querySelector('img').removeAttribute('src');
    el.inputFoto.value = '';
  }

  el.btnQuitarFoto.addEventListener('click', quitarFoto);

  el.btnCamara.addEventListener('click', async () => {
    if (!DespensaCamara.soportada) {
      el.inputFoto.click(); // abre la cámara nativa mediante el input
      return;
    }
    el.camaraError.hidden = true;
    el.btnCapturar.disabled = false;
    el.modalCamara.showModal();
    try {
      await DespensaCamara.abrir(el.video);
    } catch (err) {
      el.camaraError.textContent = DespensaCamara.mensajeError(err);
      el.camaraError.hidden = false;
      el.btnCapturar.disabled = true;
    }
  });

  el.btnVoltear.addEventListener('click', async () => {
    try { await DespensaCamara.voltear(el.video); } catch (err) { avisar(DespensaCamara.mensajeError(err)); }
  });

  el.btnCapturar.addEventListener('click', () => {
    try {
      mostrarFoto(DespensaCamara.capturar(el.video, el.canvas));
      vibrar(25);
      el.modalCamara.close();
    } catch (err) {
      avisar(err.message);
    }
  });

  el.btnCancelarCamara.addEventListener('click', () => el.modalCamara.close());
  el.modalCamara.addEventListener('close', () => DespensaCamara.cerrar());

  el.inputFoto.addEventListener('change', async () => {
    const archivo = el.inputFoto.files[0];
    if (!archivo) return;
    try { mostrarFoto(await DespensaCamara.desdeArchivo(archivo)); } catch (err) { avisar(err.message); }
  });

  el.modalFoto.addEventListener('click', (e) => {
    if (e.target === el.modalFoto || e.target.hasAttribute('data-cerrar')) el.modalFoto.close();
  });

  /* ================= Instalación ================= */

  let eventoInstalar = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    eventoInstalar = e;
    el.btnInstalar.hidden = false;
  });

  el.btnInstalar.addEventListener('click', async () => {
    if (!eventoInstalar) return;
    eventoInstalar.prompt();
    await eventoInstalar.userChoice;
    eventoInstalar = null;
    el.btnInstalar.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    el.btnInstalar.hidden = true;
    avisar('¡App instalada! Ya la tienes en tu pantalla de inicio.');
  });

  const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const esStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  el.avisoIos.hidden = !(esIOS && !esStandalone);

  /* ================= Service worker ================= */

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' })
        .catch((err) => console.error('Error al registrar el service worker:', err));
    });

    // Mensajes del service worker (p. ej. Background Sync terminada)
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.tipo === 'sync-completo' && sesionActual) {
        localStorage.setItem('ultimaSync-' + sesionActual.usuario.id, Date.now());
        mostrarUltimaSync();
        render();
      }
    });
  }

  /* ================= Usuario ================= */

  function mostrarUsuario(u) {
    el.usuarioNombre.textContent = u.nombre || u.usuario || 'Mi cuenta';
    el.usuarioDetalle.textContent = u.proveedor === 'google' ? (u.email || 'Cuenta de Google') : '@' + u.usuario;
    if (u.foto) {
      el.usuarioFoto.src = u.foto;
      el.usuarioFoto.hidden = false;
      el.usuarioInicial.textContent = '';
    } else {
      el.usuarioInicial.textContent = (u.nombre || u.usuario || '?').trim().charAt(0).toUpperCase();
    }
  }

  el.btnSalir.addEventListener('click', () => DespensaAuth.cerrarSesion());

  /* ================= Inicio ================= */

  // Base de datos de la versión anterior (antes de las cuentas): ya no se usa.
  try { indexedDB.deleteDatabase('despensa-db'); } catch (e) { /* nada */ }

  actualizarEstado();

  DespensaAuth.iniciar({
    avisar,
    alEntrar: async (sesion) => {
      sesionActual = sesion;
      DespensaDB.usar(sesion.usuario.id);
      mostrarUsuario(sesion.usuario);

      el.form.fecha.value = hoyISO();
      mostrarUltimaSync();
      await render();
      if (navigator.onLine) sincronizarAhora({ silencioso: true });

      // Reintento periódico por si quedaron pendientes (navegadores sin Background Sync).
      setInterval(async () => {
        if (navigator.onLine && !sincronizando && (await DespensaDB.pendientes()).length) {
          sincronizarAhora({ silencioso: true });
        }
      }, 60000);

      // Acceso directo del manifest: /?accion=nuevo
      if (new URLSearchParams(location.search).get('accion') === 'nuevo') {
        el.form.descripcion.focus();
      }
    }
  });
})();
