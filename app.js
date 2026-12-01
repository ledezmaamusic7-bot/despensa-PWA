/*
 * app.js — Lógica de la interfaz de TicketeoMex.
 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const APP_VERSION = 'v4.0.2'; // igual que VERSION en sw.js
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
    mesActual: $('#mes-actual'),
    btnEditarPres: $('#btn-editar-presupuesto'),
    presVacio: $('#presupuesto-vacio'),
    presDatos: $('#presupuesto-datos'),
    restanteEtiqueta: $('#restante-etiqueta'),
    restante: $('#restante'),
    medidor: $('#medidor'),
    gastadoMes: $('#gastado-mes'),
    presMonto: $('#presupuesto-monto'),
    porcentaje: $('#porcentaje'),
    porDia: $('#por-dia'),
    formPres: $('#form-presupuesto'),
    btnCancelarPres: $('#btn-cancelar-presupuesto'),
    btnReporte: $('#btn-reporte'),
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
    btnSalir: $('#btn-salir'),
    ocrEstado: $('#ocr-estado'),
    ocrEtapa: $('#ocr-etapa'),
    ocrPorcentaje: $('#ocr-porcentaje'),
    ocrRelleno: $('#ocr-relleno'),
    btnLeerTicket: $('#btn-leer-ticket'),
    modalTicket: $('#modal-ticket'),
    ticketTienda: $('#ticket-tienda'),
    ticketFecha: $('#ticket-fecha'),
    ticketArticulos: $('#ticket-articulos'),
    ticketSuma: $('#ticket-suma'),
    ticketTotal: $('#ticket-total'),
    ticketAvisoTotal: $('#ticket-aviso-total'),
    ticketAvisoTotalTexto: $('#ticket-aviso-total-texto'),
    btnTotalLeido: $('#btn-total-leido'),
    ticketAviso: $('#ticket-aviso'),
    ticketAvisoFecha: $('#ticket-aviso-fecha'),
    ticketAvisoFechaTexto: $('#ticket-aviso-fecha-texto'),
    btnFechaHoy: $('#btn-fecha-hoy'),
    ticketTexto: $('#ticket-texto'),
    btnAgregarArticulo: $('#btn-agregar-articulo'),
    btnGuardarTicket: $('#btn-guardar-ticket'),
    btnSoloTotal: $('#btn-solo-total'),
    btnCancelarTicket: $('#btn-cancelar-ticket'),
    // Nuevas secciones
    tabs: document.querySelectorAll('.tabs [data-ir]'),
    vistas: document.querySelectorAll('.vista[data-vista]'),
    btnTema: $('#btn-tema'),
    btnAlertas: $('#btn-alertas'),
    presCategorias: $('#pres-categorias'),
    presCatForm: $('#pres-cat-form'),
    presCatCampos: $('#pres-cat-campos'),
    buscar: $('#buscar'),
    filtroCategoria: $('#filtro-categoria'),
    filtroTienda: $('#filtro-tienda'),
    filtroDesde: $('#filtro-desde'),
    filtroHasta: $('#filtro-hasta'),
    filtroResumen: $('#filtro-resumen'),
    btnLimpiarFiltros: $('#btn-limpiar-filtros'),
    btnExportar: $('#btn-exportar'),
    modalEditar: $('#modal-editar'),
    formEditar: $('#form-editar'),
    btnCancelarEditar: $('#btn-cancelar-editar'),
    btnCodigo: $('#btn-codigo'),
    pistaPrecio: $('#pista-precio')
  };
  const CATEGORIAS = [...el.form.categoria.options].map((o) => o.value);

  let sesionActual = null; // { token, usuario: { id, nombre, usuario, email, foto, proveedor } }

  let fotoActual = null;   // dataURL de la foto del ticket en el formulario
  let fotoOCR = null;      // copia más nítida de la misma foto, solo para leer el texto
  let ticketLeido = null;  // resultado del análisis del ticket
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
  // La base de datos no se pudo actualizar porque hay otra ventana vieja de la app abierta
  window.addEventListener('despensa-db-bloqueada', () => {
    avisar('Hay otra ventana de TicketeoMex abierta con la versión anterior. Ciérrala por completo (desde las apps recientes) y vuelve a abrir la app.', 12000);
  });
  // Si algo falla, se avisa en lugar de quedarse sin responder
  let errorAvisado = false;
  window.addEventListener('error', (e) => {
    if (errorAvisado || !e.filename || !e.filename.includes(location.origin)) return;
    errorAvisado = true;
    avisar('Algo falló al cargar la app. Ciérrala por completo y vuelve a abrirla. (' + (e.message || 'error') + ')', 10000);
  });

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

  // Gastos + presupuestos que aún no suben a la nube
  async function contarPendientes() {
    return (await DespensaDB.pendientes()).length + (await DespensaDB.presupuestosPendientes()).length +
      (await DespensaDB.listaPendientes()).length;
  }

  async function actualizarPendientes() {
    const n = await contarPendientes();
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
      if (await contarPendientes()) sincronizarAhora({ silencioso: true });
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

    // Presupuesto del mes
    await renderPresupuesto(mes, totalMes, gastos.filter((g) => (g.fecha || '').startsWith(mes)));

    // Por categoría (solo este mes)
    const porCat = {};
    gastos.filter((g) => (g.fecha || '').startsWith(mes))
      .forEach((g) => { porCat[g.categoria] = (porCat[g.categoria] || 0) + Number(g.monto || 0); });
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
      relleno.style.width = (totalMes ? (monto / totalMes) * 100 : 0).toFixed(1) + '%';
      barra.append(relleno);
      fila.append(nombre, m, barra);
      return fila;
    }));

    // Pestaña Gastos (con búsqueda y filtros)
    gastosCache = gastos;
    ticketsCache = await DespensaDB.tickets();
    llenarFiltros(gastos);
    renderGastos();

    // Otras secciones que dependen de los gastos
    DespensaLista.render(gastos);
    DespensaPrecios.render(gastos);
    revisarAlertas(mes, totalMes);

    actualizarPendientes();
  }

  /* ================= Pestañas ================= */

  function irA(vista) {
    if (![...el.vistas].some((v) => v.dataset.vista === vista)) vista = 'inicio';
    el.vistas.forEach((v) => { v.hidden = v.dataset.vista !== vista; });
    el.tabs.forEach((b) => {
      if (b.dataset.ir === vista) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    sessionStorage.setItem('pestana', vista);
    window.scrollTo(0, 0);
    if (vista === 'hogar') DespensaHogar.actualizar();
  }
  el.tabs.forEach((b) => b.addEventListener('click', () => irA(b.dataset.ir)));

  /* ================= Gastos: búsqueda, filtros y exportar ================= */

  let gastosCache = [];
  let ticketsCache = new Map();
  const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function llenarFiltros(gastos) {
    const llenar = (select, valores) => {
      const actual = select.value;
      const primera = select.options[0];
      select.replaceChildren(primera, ...valores.map((v) => new Option(v, v)));
      select.value = valores.includes(actual) ? actual : '';
    };
    llenar(el.filtroCategoria, CATEGORIAS.filter((c) => gastos.some((g) => g.categoria === c)));
    llenar(el.filtroTienda, [...new Set(gastos.map((g) => (g.tienda || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')));
  }

  function gastosFiltrados() {
    const q = sinAcentos(el.buscar.value).trim();
    const cat = el.filtroCategoria.value;
    const tienda = el.filtroTienda.value;
    const desde = el.filtroDesde.value;
    const hasta = el.filtroHasta.value;
    return gastosCache.filter((g) =>
      (!q || sinAcentos(g.descripcion + ' ' + (g.tienda || '')).includes(q)) &&
      (!cat || g.categoria === cat) &&
      (!tienda || (g.tienda || '').trim() === tienda) &&
      (!desde || (g.fecha || '') >= desde) &&
      (!hasta || (g.fecha || '') <= hasta));
  }

  function renderGastos() {
    const lista = gastosFiltrados();
    const filtrando = Boolean(el.buscar.value.trim() || el.filtroCategoria.value || el.filtroTienda.value || el.filtroDesde.value || el.filtroHasta.value);
    el.btnLimpiarFiltros.hidden = !filtrando;
    const suma = lista.reduce((s, g) => s + Number(g.monto || 0), 0);
    el.filtroResumen.textContent = `${lista.length} ${lista.length === 1 ? 'gasto' : 'gastos'} · ${dinero.format(suma)}`;
    el.listaVacia.hidden = lista.length > 0;
    el.listaVacia.textContent = filtrando && gastosCache.length
      ? 'Ningún gasto coincide con la búsqueda.'
      : 'Aún no hay gastos. Registra uno en Inicio, lee un ticket o toca "Cargar mis datos" si ya tenías gastos en tu cuenta.';
    // Para no saturar el celular, se muestran los primeros 300
    el.lista.replaceChildren(...lista.slice(0, 300).map((g) => crearItem(g, ticketsCache)));
  }

  [el.buscar, el.filtroCategoria, el.filtroTienda, el.filtroDesde, el.filtroHasta].forEach((c) =>
    c.addEventListener(c.tagName === 'SELECT' || c.type === 'date' ? 'change' : 'input', renderGastos));
  el.btnLimpiarFiltros.addEventListener('click', () => {
    el.buscar.value = el.filtroCategoria.value = el.filtroTienda.value = el.filtroDesde.value = el.filtroHasta.value = '';
    renderGastos();
  });
  el.btnExportar.addEventListener('click', () => {
    const lista = gastosFiltrados();
    if (!lista.length) { avisar('No hay gastos para exportar.'); return; }
    DespensaReporte.descargarCSV(lista, `ticketeomex-gastos-${hoyISO()}.csv`);
    avisar(`Se exportaron ${lista.length} gasto(s). Ábrelo con Excel o Google Sheets.`);
  });

  /* ================= Editar un gasto ================= */

  let gastoEditando = null;
  el.formEditar.categoria.replaceChildren(...CATEGORIAS.map((c) => new Option(c, c)));

  function abrirEdicion(g) {
    gastoEditando = g;
    const f = el.formEditar;
    f.descripcion.value = g.descripcion || '';
    f.monto.value = Number(g.monto || 0).toFixed(2);
    f.fecha.value = g.fecha || hoyISO();
    f.categoria.value = CATEGORIAS.includes(g.categoria) ? g.categoria : 'Otros';
    f.tienda.value = g.tienda || '';
    el.modalEditar.showModal();
  }

  el.formEditar.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!gastoEditando) return;
    const f = el.formEditar;
    const monto = Math.round(parseFloat(f.monto.value) * 100) / 100;
    if (!(monto > 0) || !f.descripcion.value.trim()) { avisar('Revisa el producto y el monto.'); return; }
    const actual = (await DespensaDB.obtener(gastoEditando.id)) || gastoEditando;
    await DespensaDB.guardar({
      ...actual,
      descripcion: f.descripcion.value.trim().slice(0, 120),
      monto,
      fecha: f.fecha.value || actual.fecha,
      categoria: f.categoria.value,
      tienda: f.tienda.value.trim().slice(0, 60),
      actualizado: Date.now(),
      pendiente: true
    });
    gastoEditando = null;
    el.modalEditar.close();
    await render();
    avisar('Gasto actualizado.');
    avisarPestanas();
    programarSync();
  });
  el.btnCancelarEditar.addEventListener('click', () => { gastoEditando = null; el.modalEditar.close(); });

  /* ================= Modo oscuro ================= */

  const TEMAS = ['auto', 'claro', 'oscuro'];
  const NOMBRE_TEMA = { auto: 'automático (como el celular)', claro: 'claro', oscuro: 'oscuro' };
  const consultaOscuro = window.matchMedia('(prefers-color-scheme: dark)');

  function aplicarTema() {
    const tema = localStorage.getItem('tema') || 'auto';
    const oscuro = tema === 'oscuro' || (tema === 'auto' && consultaOscuro.matches);
    document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
    el.btnTema.dataset.modo = tema;
    el.btnTema.setAttribute('aria-label', 'Tema: ' + NOMBRE_TEMA[tema]);
    el.btnTema.title = 'Tema: ' + NOMBRE_TEMA[tema];
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = oscuro ? '#060D1A' : '#0B1B33';
  }
  el.btnTema.addEventListener('click', () => {
    const actual = localStorage.getItem('tema') || 'auto';
    const siguiente = TEMAS[(TEMAS.indexOf(actual) + 1) % TEMAS.length];
    localStorage.setItem('tema', siguiente);
    aplicarTema();
    avisar('Tema ' + NOMBRE_TEMA[siguiente]);
  });
  // (Safari de iPhone viejo solo tiene addListener)
  if (consultaOscuro.addEventListener) consultaOscuro.addEventListener('change', aplicarTema);
  else if (consultaOscuro.addListener) consultaOscuro.addListener(aplicarTema);
  aplicarTema();

  /* ================= Alertas de presupuesto (notificaciones) ================= */

  const puedeNotificar = 'Notification' in window && 'serviceWorker' in navigator;

  function estadoAlertas() {
    if (!puedeNotificar) return 'no';
    if (Notification.permission === 'denied') return 'bloqueadas';
    return Notification.permission === 'granted' && localStorage.getItem('alertas') === 'si' ? 'activas' : 'apagadas';
  }

  function pintarBotonAlertas() {
    const estado = estadoAlertas();
    el.btnAlertas.hidden = estado === 'no';
    el.btnAlertas.textContent = estado === 'activas' ? '🔔' : '🔕';
    el.btnAlertas.title = estado === 'activas' ? 'Alertas de presupuesto activas (toca para apagarlas)' : 'Activar alertas de presupuesto';
    el.btnAlertas.setAttribute('aria-label', el.btnAlertas.title);
    el.btnAlertas.classList.toggle('activo', estado === 'activas');
  }

  el.btnAlertas.addEventListener('click', async () => {
    const estado = estadoAlertas();
    if (estado === 'bloqueadas') {
      avisar('Las notificaciones están bloqueadas. Actívalas en la configuración del navegador para esta página.', 5000);
      return;
    }
    if (estado === 'activas') {
      localStorage.setItem('alertas', 'no');
      pintarBotonAlertas();
      avisar('Alertas de presupuesto desactivadas.');
      return;
    }
    const permiso = await Notification.requestPermission();
    localStorage.setItem('alertas', permiso === 'granted' ? 'si' : 'no');
    pintarBotonAlertas();
    if (permiso === 'granted') {
      avisar('Te avisaremos al llegar al 80 % y si te pasas del presupuesto.');
      const mes = hoyISO().slice(0, 7);
      localStorage.removeItem(`alerta-${sesionActual.usuario.id}-${mes}`);
      revisarAlertas(mes, gastosCache.filter((g) => (g.fecha || '').startsWith(mes)).reduce((s, g) => s + Number(g.monto || 0), 0));
    }
  });

  // Se avisa una sola vez por nivel (80 % y 100 %) en cada mes.
  async function revisarAlertas(mes, gastado) {
    pintarBotonAlertas();
    if (estadoAlertas() !== 'activas' || !sesionActual) return;
    const p = await DespensaDB.obtenerPresupuesto(mes);
    if (!p || !(p.monto > 0)) return;
    const pct = (gastado / p.monto) * 100;
    const nivel = pct > 100 ? 100 : pct >= 80 ? 80 : 0;
    const clave = `alerta-${sesionActual.usuario.id}-${mes}`;
    const avisado = Number(localStorage.getItem(clave) || 0);
    if (nivel === 0) { if (avisado) localStorage.removeItem(clave); return; }
    if (nivel <= avisado) return;
    localStorage.setItem(clave, String(nivel));
    const cuerpo = nivel === 100
      ? `Te pasaste por ${dinero.format(gastado - p.monto)} de tu presupuesto de ${nombreMes(mes)} (${dinero.format(p.monto)}).`
      : `Ya usaste el ${Math.round(pct)} % de tu presupuesto de ${nombreMes(mes)}. Te quedan ${dinero.format(p.monto - gastado)}.`;
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(nivel === 100 ? 'Te pasaste del presupuesto' : 'Vas en el 80 % del presupuesto', {
        body: cuerpo, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'presupuesto-' + mes, data: { url: '/' }
      });
    } catch (e) { avisar(cuerpo, 5000); }
  }

  /* ================= Presupuesto del mes ================= */

  const nombreMes = (mes) => {
    const [a, m] = mes.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString('es-MX', { month: 'long', timeZone: 'UTC' });
  };
  let editandoPresupuesto = false;

  // Campos del presupuesto por categoría (uno por categoría)
  el.presCatCampos.replaceChildren(...CATEGORIAS.map((cat) => {
    const label = document.createElement('label');
    label.className = 'pres-cat-campo';
    const nombre = document.createElement('span');
    nombre.textContent = `${ICONOS[cat] || '🛒'} ${cat}`;
    const input = document.createElement('input');
    input.type = 'number';
    input.inputMode = 'decimal';
    input.min = '0';
    input.step = '0.01';
    input.placeholder = 'Sin límite';
    input.dataset.cat = cat;
    label.append(nombre, input);
    return label;
  }));

  function llenarCamposCategorias(categorias) {
    el.presCatCampos.querySelectorAll('input').forEach((i) => { i.value = categorias && categorias[i.dataset.cat] ? categorias[i.dataset.cat] : ''; });
    el.presCatForm.open = Boolean(categorias && Object.keys(categorias).length);
  }

  function leerCamposCategorias() {
    const salida = {};
    el.presCatCampos.querySelectorAll('input').forEach((i) => {
      const v = Math.round(Number(i.value) * 100) / 100;
      if (v > 0) salida[i.dataset.cat] = v;
    });
    return salida;
  }

  function renderCategoriasPresupuesto(categorias, gastosMes) {
    const lista = Object.entries(categorias || {});
    el.presCategorias.hidden = !lista.length;
    if (!lista.length) return;
    const titulo = document.createElement('p');
    titulo.className = 'pres-cat-titulo';
    titulo.textContent = 'Por categoría';
    el.presCategorias.replaceChildren(titulo, ...lista.map(([cat, limite]) => {
      const gastado = gastosMes.filter((g) => g.categoria === cat).reduce((s, g) => s + Number(g.monto || 0), 0);
      const pct = (gastado / limite) * 100;
      const fila = document.createElement('div');
      fila.className = 'pres-cat' + (pct > 100 ? ' excedido' : pct >= 80 ? ' alerta' : '');
      const nombre = document.createElement('span');
      nombre.textContent = `${ICONOS[cat] || '🛒'} ${cat}`;
      const cifras = document.createElement('span');
      cifras.className = 'pres-cat-cifras';
      cifras.textContent = `${dinero.format(gastado)} de ${dinero.format(limite)}`;
      const barra = document.createElement('div');
      barra.className = 'barra';
      const relleno = document.createElement('span');
      relleno.style.width = Math.min(pct, 100).toFixed(1) + '%';
      barra.append(relleno);
      fila.append(nombre, cifras, barra);
      return fila;
    }));
  }

  async function renderPresupuesto(mes, gastado, gastosMes = []) {
    el.mesActual.textContent = nombreMes(mes);
    const p = await DespensaDB.obtenerPresupuesto(mes);
    const tiene = Boolean(p && p.monto > 0);

    el.presVacio.hidden = tiene || editandoPresupuesto;
    el.presDatos.hidden = !tiene || editandoPresupuesto;
    el.formPres.hidden = tiene && !editandoPresupuesto;
    el.btnEditarPres.hidden = !tiene || editandoPresupuesto;
    el.btnCancelarPres.hidden = !tiene;

    if (!tiene) {
      // Sugiere el presupuesto del mes anterior más reciente
      if (!editandoPresupuesto && !el.formPres.monto.value) {
        const anteriores = [...(await DespensaDB.presupuestos()).values()]
          .filter((x) => x.mes < mes && x.monto > 0).sort((a, b) => b.mes.localeCompare(a.mes));
        if (anteriores[0]) {
          el.formPres.monto.value = anteriores[0].monto;
          llenarCamposCategorias(anteriores[0].categorias);
        }
      }
      el.presCategorias.hidden = true;
      return;
    }
    renderCategoriasPresupuesto(p.categorias, gastosMes);

    const restante = p.monto - gastado;
    const pct = (gastado / p.monto) * 100;
    const estado = pct > 100 ? 'excedido' : pct >= 80 ? 'alerta' : '';

    el.restanteEtiqueta.textContent = restante < 0 ? 'Te pasaste por' : 'Te quedan';
    el.restante.textContent = dinero.format(Math.abs(restante));
    el.restante.classList.toggle('excedido', restante < 0);
    el.medidor.className = 'medidor' + (estado ? ' ' + estado : '');
    el.medidor.firstElementChild.style.width = Math.min(pct, 100).toFixed(1) + '%';
    el.medidor.setAttribute('aria-valuenow', String(Math.round(Math.min(pct, 100))));
    el.gastadoMes.textContent = dinero.format(gastado);
    el.presMonto.textContent = dinero.format(p.monto);
    el.porcentaje.textContent = Math.round(pct) + '%';

    // Cuánto puedes gastar por día lo que resta del mes (incluye hoy)
    const hoy = hoyISO();
    const [a, m, d] = hoy.split('-').map(Number);
    const diasMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const diasRestantes = diasMes - d + 1;
    el.porDia.className = 'por-dia' + (estado ? ' ' + estado : '');
    if (restante < 0) {
      el.porDia.textContent = 'Superaste tu presupuesto. Revisa en qué se fue en tu estado de cuenta.';
    } else if (estado === 'alerta') {
      el.porDia.textContent = `Ya usaste el ${Math.round(pct)}%. Te quedan ${dinero.format(restante / diasRestantes)} por día (${diasRestantes} ${diasRestantes === 1 ? 'día' : 'días'}).`;
    } else {
      el.porDia.textContent = `Puedes gastar ${dinero.format(restante / diasRestantes)} por día los ${diasRestantes} ${diasRestantes === 1 ? 'día que queda' : 'días que quedan'} del mes.`;
    }
  }

  el.btnEditarPres.addEventListener('click', async () => {
    const p = await DespensaDB.obtenerPresupuesto(hoyISO().slice(0, 7));
    editandoPresupuesto = true;
    el.formPres.monto.value = p ? p.monto : '';
    llenarCamposCategorias(p && p.categorias);
    await render();
    el.formPres.monto.focus();
    el.formPres.monto.select();
  });

  el.btnCancelarPres.addEventListener('click', () => {
    editandoPresupuesto = false;
    render();
  });

  el.formPres.addEventListener('submit', async (e) => {
    e.preventDefault();
    const monto = Math.round(Number(el.formPres.monto.value) * 100) / 100;
    if (!(monto > 0) || monto > 10000000) {
      avisar('Escribe un presupuesto válido en pesos.');
      return;
    }
    const mes = hoyISO().slice(0, 7);
    const categorias = leerCamposCategorias();
    const sumaCategorias = Object.values(categorias).reduce((s, v) => s + v, 0);
    if (sumaCategorias > monto) {
      avisar(`Los presupuestos por categoría suman ${dinero.format(sumaCategorias)}, más que el total (${dinero.format(monto)}).`, 5000);
      return;
    }
    await DespensaDB.guardarPresupuestos([{ mes, monto, categorias, actualizado: Date.now(), pendiente: true }]);
    editandoPresupuesto = false;
    el.formPres.monto.value = '';
    await render();
    avisar(`Presupuesto de ${nombreMes(mes)}: ${dinero.format(monto)}`);
    avisarPestanas();
    programarSync();
  });

  el.btnReporte.addEventListener('click', () => DespensaReporte.abrir(hoyISO().slice(0, 7)));

  function crearItem(g, tickets) {
    const li = document.createElement('li');
    li.className = 'gasto';
    const ticket = g.ticketId ? tickets.get(g.ticketId) : null;
    const foto = g.foto || (ticket && ticket.foto);

    let visual;
    if (foto) {
      visual = document.createElement('button');
      visual.type = 'button';
      visual.className = 'miniatura';
      visual.setAttribute('aria-label', 'Ver foto del ticket');
      const img = document.createElement('img');
      img.src = foto;
      img.alt = '';
      visual.append(img);
      visual.addEventListener('click', () => {
        el.fotoGrande.src = foto;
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
    der.append(monto, chip);
    if (g.porSoporte) {
      const soporte = document.createElement('span');
      soporte.className = 'chip chip-soporte';
      soporte.textContent = 'Agregado por soporte';
      der.append(soporte);
    }
    const editar = document.createElement('button');
    editar.type = 'button';
    editar.className = 'btn-editar';
    editar.textContent = 'Editar';
    editar.addEventListener('click', () => abrirEdicion(g));
    const acciones = document.createElement('div');
    acciones.className = 'acciones-gasto';
    acciones.append(editar, borrar);
    der.append(acciones);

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
      codigo: datos.get('codigo') || null,
      foto: fotoActual,
      actualizado: Date.now(),
      pendiente: true
    };

    await DespensaDB.guardar(gasto);
    const palomeados = await DespensaLista.palomear([gasto]);
    vibrar(40);
    el.form.reset();
    el.form.fecha.value = hoyISO();
    quitarFoto();
    await render();
    avisarPestanas();
    el.pistaPrecio.hidden = true;
    avisar((navigator.onLine ? 'Gasto guardado.' : 'Gasto guardado sin conexión. Se sincronizará después.') +
      (palomeados ? ' Se palomeó en tu lista del súper.' : ''));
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
  // Botón "Cargar mis datos": baja los gastos guardados en tu cuenta (útil en otro celular o al volver a entrar)
  el.btnCargar.addEventListener('click', async () => {
    if (!navigator.onLine) {
      avisar('Necesitas internet para cargar tus datos de la cuenta. Lo que ya está en el celular sigue aquí.');
      return;
    }
    el.btnCargar.disabled = true;
    try {
      const r = await DespensaSync.cargarDatos();
      await render();
      avisarPestanas();
      avisar(r.registros
        ? `Se cargaron ${r.registros} gasto(s) de tu cuenta.`
        : `Tus datos ya estaban al día (${r.total} gasto(s) en tu cuenta).`);
      if (await contarPendientes()) programarSync();
    } catch (err) {
      if (err.sinSesion) DespensaAuth.sesionExpirada();
      else avisar(err.message);
    } finally {
      el.btnCargar.disabled = false;
    }
  });

  /* ================= Código de barras → formulario ================= */

  // info = { codigo, nombre, categoria?, monto?, tienda?, origen: 'mis-gastos' | 'internet' | null }
  function llenarDesdeCodigo(info) {
    irA('inicio');
    el.form.codigo.value = info.codigo;
    if (info.nombre) el.form.descripcion.value = info.nombre;
    if (info.categoria && CATEGORIAS.includes(info.categoria)) { el.form.categoria.value = info.categoria; categoriaManual = true; }
    else if (info.nombre) { const cat = DespensaCatalogo.categoria(info.nombre); if (cat) el.form.categoria.value = cat; }
    if (info.tienda && !el.form.tienda.value) el.form.tienda.value = info.tienda;
    const pista = DespensaPrecios.pista(el.form.descripcion.value);
    el.pistaPrecio.hidden = !pista;
    el.pistaPrecio.textContent = pista || '';
    if (info.monto && !el.form.monto.value) el.form.monto.value = Number(info.monto).toFixed(2);
    el.form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (info.nombre ? el.form.monto : el.form.descripcion).focus();
    avisar(info.origen === 'mis-gastos' ? 'Producto que ya habías comprado. Revisa el precio.'
      : info.origen === 'internet' ? 'Producto encontrado. Escribe el precio.'
      : 'Código leído. No se encontró el producto: escribe el nombre y se recordará.', 4000);
  }

  /* ================= Catálogo: autocompletar y categoría automática ================= */

  let categoriaManual = false; // si el usuario eligió la categoría a mano, no se la cambiamos

  async function prepararCatalogo() {
    await DespensaCatalogo.cargar();
    const lista = document.getElementById('lista-productos');
    lista.replaceChildren(...DespensaCatalogo.nombres().map((n) => new Option(n)));
  }

  el.form.descripcion.addEventListener('input', () => {
    const pista = DespensaPrecios.pista(el.form.descripcion.value);
    el.pistaPrecio.hidden = !pista;
    el.pistaPrecio.textContent = pista || '';
    if (categoriaManual) return;
    const cat = DespensaCatalogo.categoria(el.form.descripcion.value);
    if (cat) el.form.categoria.value = cat;
  });
  el.form.categoria.addEventListener('change', () => { categoriaManual = true; });
  // (los campos ocultos no se limpian solos con reset)
  el.form.addEventListener('reset', () => { categoriaManual = false; el.pistaPrecio.hidden = true; el.form.codigo.value = ''; });

  /* ================= Cámara (sensor nativo) ================= */

  // `fotos` = { foto, ocr } (ver camara.js). Al tener foto, se lee el ticket automáticamente.
  function mostrarFoto(fotos) {
    fotoActual = fotos.foto;
    fotoOCR = fotos.ocr || fotos.foto;
    el.fotoPreview.querySelector('img').src = fotoActual;
    el.fotoPreview.hidden = false;
    el.btnLeerTicket.hidden = false;
    leerTicket();
  }

  function quitarFoto() {
    fotoActual = null;
    fotoOCR = null;
    el.fotoPreview.hidden = true;
    el.fotoPreview.querySelector('img').removeAttribute('src');
    el.inputFoto.value = '';
    el.btnLeerTicket.hidden = true;
    el.ocrEstado.hidden = true;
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

  /* ================= Leer ticket (OCR) y desglosar artículos ================= */

  let leyendo = false;

  function progresoOCR(etapa, p) {
    el.ocrEstado.hidden = false;
    el.ocrEtapa.textContent = etapa + '…';
    el.ocrPorcentaje.textContent = Math.round(p * 100) + '%';
    el.ocrRelleno.style.width = Math.round(p * 100) + '%';
  }

  async function leerTicket() {
    if (!fotoOCR || leyendo) return;
    leyendo = true;
    el.btnLeerTicket.disabled = true;
    progresoOCR('Preparando el lector', 0);
    try {
      const resultado = await DespensaTicket.leer(fotoOCR, progresoOCR);
      el.ocrEstado.hidden = true;
      if (!resultado.articulos.length && resultado.total === null) {
        avisar('No pude leer artículos en el ticket. Toma la foto derecha y con buena luz, llena el gasto a mano o envía la foto a Soporte y lo agregamos por ti.', 7000);
        return;
      }
      abrirRevision(resultado);
    } catch (err) {
      el.ocrEstado.hidden = true;
      avisar(navigator.onLine ? err.message : 'Para leer tickets necesitas internet la primera vez. La foto quedó adjunta: puedes llenar el gasto a mano.', 6000);
    } finally {
      leyendo = false;
      el.btnLeerTicket.disabled = false;
    }
  }

  el.btnLeerTicket.addEventListener('click', leerTicket);

  function filaArticulo(a) {
    const li = document.createElement('li');
    li.className = 'articulo' + (a.revisar ? ' revisar' : '');

    const incluir = document.createElement('input');
    incluir.type = 'checkbox';
    incluir.checked = true;
    incluir.className = 'art-incluir';
    incluir.setAttribute('aria-label', 'Incluir este artículo');

    const nombre = document.createElement('input');
    nombre.className = 'art-nombre';
    nombre.value = a.nombre || '';
    nombre.maxLength = 120;
    nombre.placeholder = 'Artículo';
    nombre.setAttribute('aria-label', 'Nombre del artículo');

    const precio = document.createElement('input');
    precio.className = 'art-precio';
    precio.type = 'number';
    precio.step = '0.01';
    precio.min = '0';
    precio.inputMode = 'decimal';
    precio.value = a.precio ? a.precio.toFixed(2) : '';
    precio.placeholder = '0.00';
    precio.setAttribute('aria-label', 'Importe');

    const extra = document.createElement('div');
    extra.className = 'art-extra';
    const etq = document.createElement('span');
    etq.textContent = 'Cant.';
    const cant = document.createElement('input');
    cant.className = 'art-cant';
    cant.type = 'number';
    cant.step = 'any';
    cant.min = '0';
    cant.inputMode = 'decimal';
    cant.value = a.cantidad || 1;
    cant.setAttribute('aria-label', 'Cantidad');
    const cat = document.createElement('select');
    cat.className = 'art-cat';
    cat.setAttribute('aria-label', 'Categoría');
    CATEGORIAS.forEach((c) => cat.add(new Option(c, c, false, c === (a.categoria || 'Abarrotes'))));
    const quitar = document.createElement('button');
    quitar.type = 'button';
    quitar.className = 'art-quitar';
    quitar.textContent = '✕';
    quitar.setAttribute('aria-label', 'Quitar artículo');
    quitar.addEventListener('click', () => { li.remove(); actualizarSumaTicket(); });
    extra.append(etq, cant, cat, quitar);

    li.append(incluir, nombre, precio, extra);
    if (a.nota) {
      const nota = document.createElement('p');
      nota.className = 'art-nota';
      nota.textContent = '⚠ ' + a.nota;
      li.append(nota);
    }
    incluir.addEventListener('change', () => { li.classList.toggle('excluido', !incluir.checked); actualizarSumaTicket(); });
    precio.addEventListener('input', () => { li.classList.remove('revisar'); actualizarSumaTicket(); });
    return li;
  }

  function articulosDeRevision() {
    return [...el.ticketArticulos.querySelectorAll('.articulo')]
      .filter((li) => li.querySelector('.art-incluir').checked)
      .map((li) => ({
        nombre: li.querySelector('.art-nombre').value.trim(),
        precio: Math.round(parseFloat(li.querySelector('.art-precio').value) * 100) / 100,
        cantidad: parseFloat(li.querySelector('.art-cant').value) || 1,
        categoria: li.querySelector('.art-cat').value
      }));
  }

  // Total del ticket: se puede corregir a mano en la revisión
  function totalTicket() {
    const v = Math.round(parseFloat(el.ticketTotal.value) * 100) / 100;
    return v > 0 ? v : null;
  }

  function actualizarSumaTicket() {
    const lista = articulosDeRevision().filter((a) => a.precio > 0);
    const suma = lista.reduce((s, a) => s + a.precio, 0);
    el.ticketSuma.textContent = dinero.format(suma);
    el.btnGuardarTicket.textContent = lista.length === 1 ? 'Guardar 1 artículo' : `Guardar ${lista.length} artículos`;
    el.btnGuardarTicket.disabled = lista.length === 0;

    const total = totalTicket();
    el.btnSoloTotal.hidden = total === null;
    const diferencia = total !== null ? Math.round((total - suma) * 100) / 100 : null;
    if (diferencia !== null && Math.abs(diferencia) >= 0.05) {
      el.ticketAviso.hidden = false;
      el.ticketAviso.textContent = diferencia > 0
        ? `Faltan ${dinero.format(diferencia)} para llegar al total. Revisa los precios marcados o agrega algún artículo que no se haya leído.`
        : `La suma pasa el total por ${dinero.format(-diferencia)}. Revisa los precios o quita algún renglón que no sea artículo.`;
    } else {
      el.ticketAviso.hidden = true;
    }
  }

  // Los gastos cuentan en el mes de su fecha: si el ticket es de otro mes, se avisa antes de guardar
  const mesLargo = (iso) => {
    const [a, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d || 1)).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  };
  function revisarFechaTicket() {
    const fecha = el.ticketFecha.value;
    const otroMes = Boolean(fecha) && fecha.slice(0, 7) !== hoyISO().slice(0, 7);
    el.ticketAvisoFecha.hidden = !otroMes;
    if (otroMes) {
      el.ticketAvisoFechaTexto.textContent = fecha > hoyISO()
        ? `La fecha leída (${fechaCorta.format(new Date(fecha))}) es futura. Revisa que sea correcta.`
        : `La fecha del ticket es ${fechaCorta.format(new Date(fecha))}: estos gastos se sumarán a ${mesLargo(fecha)}, no al presupuesto de este mes.`;
    }
  }
  el.ticketFecha.addEventListener('input', revisarFechaTicket);
  el.btnFechaHoy.addEventListener('click', () => {
    el.ticketFecha.value = hoyISO();
    revisarFechaTicket();
  });

  function abrirRevision(r) {
    ticketLeido = r;
    el.ticketTienda.value = r.tienda || el.form.tienda.value || '';
    el.ticketFecha.value = r.fecha || el.form.fecha.value || hoyISO();
    revisarFechaTicket();
    el.ticketTotal.value = r.total !== null ? r.total.toFixed(2) : '';
    // Si el lector ajustó el total (no cuadraba con los artículos), se muestra lo que decía la foto
    el.ticketAvisoTotal.hidden = !r.totalLeido;
    if (r.totalLeido) {
      const porque = r.totalMotivo === 'pago' ? 'coincide con los artículos y con lo que se pagó' : 'coincide con la suma de los artículos';
      el.ticketAvisoTotalTexto.textContent = `El total se leyó como ${dinero.format(r.totalLeido)}; se ajustó a ${dinero.format(r.total)} porque ${porque}. Si la foto dice otra cantidad, corrígela arriba.`;
      el.btnTotalLeido.textContent = `Usar ${dinero.format(r.totalLeido)}`;
    }
    el.ticketTexto.textContent = r.texto.trim();
    r.articulos.forEach((a) => { a.categoria = DespensaCatalogo.categoria(a.nombre) || a.categoria; });
    const filas = r.articulos.length ? r.articulos : [{ nombre: '', precio: r.total || 0, cantidad: 1, categoria: 'Abarrotes' }];
    el.ticketArticulos.replaceChildren(...filas.map(filaArticulo));
    actualizarSumaTicket();
    el.modalTicket.showModal();
  }

  el.ticketTotal.addEventListener('input', () => { el.ticketAvisoTotal.hidden = true; actualizarSumaTicket(); });
  el.btnTotalLeido.addEventListener('click', () => {
    el.ticketTotal.value = ticketLeido.totalLeido.toFixed(2);
    el.ticketAvisoTotal.hidden = true;
    actualizarSumaTicket();
  });

  el.btnAgregarArticulo.addEventListener('click', () => {
    const fila = filaArticulo({ nombre: '', precio: 0, cantidad: 1, categoria: 'Abarrotes' });
    el.ticketArticulos.append(fila);
    fila.querySelector('.art-nombre').focus();
    actualizarSumaTicket();
  });

  el.btnCancelarTicket.addEventListener('click', () => el.modalTicket.close());

  async function guardarDesdeTicket(articulos) {
    const tienda = el.ticketTienda.value.trim();
    const fecha = el.ticketFecha.value || hoyISO();
    const ticketId = nuevoId();
    const ahora = Date.now();

    await DespensaDB.guardarTicket({
      id: ticketId, foto: fotoActual, tienda, fecha,
      total: totalTicket(), creado: ahora
    });
    const gastos = articulos.map((a, i) => ({
      id: nuevoId(),
      descripcion: (a.cantidad && a.cantidad !== 1 ? `${a.nombre} (x${a.cantidad})` : a.nombre).slice(0, 120),
      monto: a.precio,
      categoria: a.categoria,
      tienda,
      fecha,
      ticketId,
      actualizado: ahora + (articulos.length - i), // así se listan en el orden del ticket
      pendiente: true
    }));
    await DespensaDB.guardarVarios(gastos);
    const palomeados = await DespensaLista.palomear(gastos);

    el.modalTicket.close();
    vibrar([30, 40, 30]);
    el.form.reset();
    el.form.fecha.value = hoyISO();
    quitarFoto();
    ticketLeido = null;
    await render();
    avisarPestanas();
    const enOtroMes = fecha.slice(0, 7) !== hoyISO().slice(0, 7) ? ` en ${mesLargo(fecha)}` : '';
    avisar((gastos.length === 1 ? 'Se guardó 1 gasto del ticket' : `Se guardaron ${gastos.length} artículos del ticket`) + enOtroMes + '.' +
      (palomeados ? ` ${palomeados} de tu lista quedaron palomeados.` : ''), enOtroMes || palomeados ? 5000 : undefined);
    programarSync();
  }

  el.btnGuardarTicket.addEventListener('click', async () => {
    const lista = articulosDeRevision();
    const sinNombre = lista.find((a) => a.precio > 0 && !a.nombre);
    if (sinNombre) { avisar('Hay un artículo sin nombre. Escríbelo o quítalo.'); return; }
    const validos = lista.filter((a) => a.nombre && a.precio > 0);
    if (!validos.length) { avisar('No hay artículos con precio para guardar.'); return; }
    await guardarDesdeTicket(validos);
  });

  // Guardar todo el ticket como un solo gasto con el total
  el.btnSoloTotal.addEventListener('click', async () => {
    const total = totalTicket();
    if (total === null) return;
    const tienda = el.ticketTienda.value.trim();
    await guardarDesdeTicket([{
      nombre: tienda ? `Compra en ${tienda}` : 'Compra del súper',
      precio: total,
      cantidad: 1,
      categoria: 'Abarrotes'
    }]);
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
      prepararCatalogo();

      // Soporte: se envían datos que ayudan a resolver el problema (sin fotos ni gastos)
      DespensaSoporte.iniciar({
        avisar,
        contexto: async () => ({
          version: APP_VERSION,
          navegador: navigator.userAgent,
          instalada: window.matchMedia('(display-mode: standalone)').matches || Boolean(navigator.standalone),
          enLinea: navigator.onLine,
          gastos: (await DespensaDB.todos()).filter((g) => !g.eliminado).length,
          pendientes: await contarPendientes()
        })
      });

      // Módulos: lista del súper, precios, código de barras y hogar
      const ctx = {
        avisar, render, programarSync, avisarPestanas, actualizarPendientes, hoyISO, dinero, nuevoId, irA, vibrar,
        iconos: ICONOS, categorias: CATEGORIAS, sesion: () => sesionActual
      };
      DespensaLista.iniciar(ctx);
      DespensaPrecios.iniciar(ctx);
      DespensaCodigo.iniciar({ ...ctx, alEncontrar: llenarDesdeCodigo });
      DespensaHogar.iniciar(ctx);

      el.form.fecha.value = hoyISO();
      mostrarUltimaSync();
      irA(sessionStorage.getItem('pestana') || 'inicio');
      await render();
      if (navigator.onLine) sincronizarAhora({ silencioso: true });

      // Reintento periódico por si quedaron pendientes (navegadores sin Background Sync).
      setInterval(async () => {
        if (navigator.onLine && !sincronizando && (await contarPendientes())) {
          sincronizarAhora({ silencioso: true });
        }
      }, 60000);

      // Accesos directos del manifest: /?accion=nuevo, reporte y lista
      const accion = new URLSearchParams(location.search).get('accion');
      if (accion === 'nuevo') { irA('inicio'); el.form.descripcion.focus(); }
      if (accion === 'lista') irA('lista');
      if (accion === 'reporte') DespensaReporte.abrir(hoyISO().slice(0, 7));
    }
  });
})();
