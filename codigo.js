/*
 * codigo.js — Escáner de código de barras con la cámara (sensor nativo) — TicketeoMex.
 *
 * - Usa la API nativa BarcodeDetector del navegador (Chrome/Edge en Android, Samsung Internet…).
 * - Si el navegador no la tiene (iPhone/Safari, Firefox), carga una versión en JavaScript
 *   (paquete "barcode-detector", que usa ZXing en WebAssembly) desde cdn.jsdelivr.net.
 *   El service worker la guarda para usarla después sin internet.
 * - Siempre se puede escribir el número del código a mano.
 *
 * Con el código se busca el producto:
 *   1) en tus propios gastos (si ya lo habías comprado: nombre, categoría, tienda y último precio),
 *   2) en Open Food Facts (base de datos abierta de productos, necesita internet).
 * El código se guarda en el gasto, así la próxima vez se reconoce aunque no haya internet.
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const URL_POLYFILL = 'https://cdn.jsdelivr.net/npm/barcode-detector@2.2.5/pure/+esm';
  const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

  let ctx = null;
  let detector = null;
  let buscando = false;
  let temporizador = null;

  const el = {
    boton: $('#btn-codigo'),
    modal: $('#modal-codigo'),
    video: $('#video-codigo'),
    error: $('#codigo-error'),
    estado: $('#codigo-estado'),
    form: $('#form-codigo'),
    cerrar: $('#btn-cerrar-codigo')
  };

  async function obtenerDetector() {
    if (detector) return detector;
    let Clase = global.BarcodeDetector;
    let formatos = FORMATOS;
    if (Clase && Clase.getSupportedFormats) {
      try {
        const soportados = await Clase.getSupportedFormats();
        formatos = FORMATOS.filter((f) => soportados.includes(f));
        if (!formatos.length) Clase = null;
      } catch (e) { Clase = null; }
    }
    if (!Clase) {
      const modulo = await import(URL_POLYFILL);
      Clase = modulo.BarcodeDetector;
      formatos = FORMATOS;
    }
    detector = new Clase({ formats: formatos });
    return detector;
  }

  function detener() {
    clearInterval(temporizador);
    temporizador = null;
    DespensaCamara.cerrar();
  }

  function cerrarModal() {
    detener();
    if (el.modal.open) el.modal.close();
  }

  async function abrir() {
    el.error.hidden = true;
    el.estado.textContent = 'Apunta la cámara al código de barras del producto';
    el.form.reset();
    el.modal.showModal();
    if (!DespensaCamara.soportada) {
      mostrarError('Este navegador no deja usar la cámara aquí. Escribe el número del código.');
      return;
    }
    try {
      el.estado.textContent = 'Preparando el lector…';
      const lector = await obtenerDetector();
      if (!el.modal.open) return;
      await DespensaCamara.abrir(el.video);
      if (!el.modal.open) { detener(); return; }
      el.estado.textContent = 'Apunta la cámara al código de barras del producto';
      temporizador = setInterval(async () => {
        if (buscando || !el.video.videoWidth) return;
        buscando = true;
        try {
          const resultados = await lector.detect(el.video);
          const valido = resultados.find((r) => /^\d{6,20}$/.test(r.rawValue));
          if (valido) {
            detener();
            ctx.vibrar(60);
            await encontrado(valido.rawValue);
          }
        } catch (e) { /* cuadro sin código: se sigue intentando */ }
        buscando = false;
      }, 300);
    } catch (err) {
      const sinLector = !(err && err.name && /NotAllowed|NotFound|NotReadable/.test(err.name));
      mostrarError(sinLector
        ? 'No se pudo cargar el lector de códigos (la primera vez necesita internet). Escribe el número del código.'
        : DespensaCamara.mensajeError(err));
    }
  }

  function mostrarError(texto) {
    detener();
    el.error.textContent = texto;
    el.error.hidden = false;
    el.estado.textContent = 'Escribe el número que viene debajo de las barras.';
    el.form.codigo.focus();
  }

  /* ---------- Buscar el producto ---------- */

  async function buscarEnMisGastos(codigo) {
    const gastos = (await DespensaDB.todos()).filter((g) => !g.eliminado && g.codigo === codigo)
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.actualizado || 0) - (a.actualizado || 0));
    const g = gastos[0];
    if (!g) return null;
    const { nombre, cantidad } = DespensaPrecios.separarCantidad(g.descripcion);
    return { codigo, nombre, categoria: g.categoria, tienda: g.tienda, monto: g.monto / cantidad, origen: 'mis-gastos' };
  }

  async function buscarEnInternet(codigo) {
    if (!navigator.onLine) return null;
    const control = new AbortController();
    const espera = setTimeout(() => control.abort(), 7000);
    try {
      const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${codigo}.json?fields=product_name,product_name_es,brands,quantity`, { signal: control.signal });
      if (!res.ok) return null;
      const datos = await res.json();
      const p = datos && datos.status === 1 ? datos.product : null;
      const nombre = p ? (p.product_name_es || p.product_name || '').trim() : '';
      if (!nombre) return null;
      const marca = String(p.brands || '').split(',')[0].trim();
      const partes = [nombre];
      if (marca && !nombre.toLowerCase().includes(marca.toLowerCase())) partes.push(marca);
      if (p.quantity) partes.push(String(p.quantity).trim());
      return { codigo, nombre: partes.join(' ').slice(0, 120), origen: 'internet' };
    } catch (e) {
      return null;
    } finally {
      clearTimeout(espera);
    }
  }

  async function encontrado(codigo) {
    el.estado.textContent = `Código ${codigo}: buscando el producto…`;
    const info = (await buscarEnMisGastos(codigo)) || (await buscarEnInternet(codigo)) || { codigo, nombre: '', origen: null };
    cerrarModal();
    ctx.alEncontrar(info);
  }

  function iniciar(contexto) {
    ctx = contexto;
    el.boton.addEventListener('click', abrir);
    el.cerrar.addEventListener('click', cerrarModal);
    el.modal.addEventListener('close', detener);
    el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const codigo = el.form.codigo.value.replace(/\D/g, '');
      if (!/^\d{6,20}$/.test(codigo)) { ctx.avisar('El código debe tener de 6 a 20 números.'); return; }
      detener();
      encontrado(codigo);
    });
  }

  global.DespensaCodigo = { iniciar, buscarEnMisGastos };
})(window);
