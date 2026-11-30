/*
 * soporte.js — Chat de soporte dentro de la app.
 * La persona escribe su problema; el mensaje llega a la bandeja del panel de administrador
 * junto con datos útiles para ayudarla (versión de la app, celular/navegador, gastos pendientes).
 * Las respuestas del administrador aparecen aquí y el botón muestra un aviso con las nuevas.
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const fechaHora = new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short' });

  const el = {
    btn: $('#btn-soporte'),
    badge: $('#soporte-badge'),
    modal: $('#modal-soporte'),
    cerrar: $('#btn-cerrar-soporte'),
    mensajes: $('#soporte-mensajes'),
    form: $('#form-soporte'),
    texto: $('#form-soporte textarea'),
    enviar: $('#form-soporte button[type=submit]'),
    aviso: $('#soporte-aviso'),
    inputAdjunto: $('#input-adjunto'),
    adjunto: $('#soporte-adjunto'),
    quitarAdjunto: $('#btn-quitar-adjunto')
  };

  let fotoAdjunta = null;            // dataURL de la foto que se va a enviar
  const fotosCache = new Map();      // id de mensaje → URL local de la foto ya descargada

  let opciones = { avisar: () => {}, contexto: async () => null };
  let abierto = false;
  let temporizadorChat = null;
  let ultimosNoLeidos = 0;

  async function pedir(ruta, op = {}) {
    const sesion = await DespensaDB.leerSesion();
    if (!sesion) throw new Error('Inicia sesión para escribir a soporte.');
    let res;
    try {
      res = await fetch(ruta, {
        ...op,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sesion.token }
      });
    } catch (e) {
      throw new Error('Sin conexión. Necesitas internet para el chat de soporte.');
    }
    const datos = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
    if (res.status === 401) {
      DespensaAuth.sesionExpirada();
      throw new Error('Tu sesión expiró.');
    }
    if (!res.ok) throw new Error((datos && datos.error) || 'Soporte no está disponible en este momento.');
    return datos;
  }

  function ponerBadge(n) {
    el.badge.hidden = !n;
    el.badge.textContent = n > 9 ? '9+' : String(n);
  }

  async function revisarNoLeidos() {
    if (!navigator.onLine || abierto) return;
    try {
      const { noLeidos } = await pedir('/api/soporte/estado');
      ponerBadge(noLeidos);
      if (noLeidos > ultimosNoLeidos) opciones.avisar('Soporte te respondió. Toca "Soporte" para leerlo.', 5000);
      ultimosNoLeidos = noLeidos;
    } catch (e) { /* sin servidor: no pasa nada */ }
  }

  function avisoChat(texto) {
    el.aviso.textContent = texto;
    el.aviso.hidden = !texto;
  }

  // Las fotos piden la sesión, así que se descargan con fetch y se muestran con una URL local
  async function cargarFoto(mensajeId, img) {
    if (fotosCache.has(mensajeId)) { img.src = fotosCache.get(mensajeId); return; }
    try {
      const sesion = await DespensaDB.leerSesion();
      const res = await fetch('/api/soporte/foto/' + mensajeId, { headers: { Authorization: 'Bearer ' + sesion.token } });
      if (!res.ok) return;
      const url = URL.createObjectURL(await res.blob());
      fotosCache.set(mensajeId, url);
      img.src = url;
    } catch (e) { /* sin internet */ }
  }

  function verFotoGrande(src) {
    const modal = document.getElementById('modal-foto');
    const img = document.getElementById('foto-grande');
    if (!modal || !src) return;
    img.src = src;
    modal.showModal();
  }

  function pintar(mensajes, estado) {
    if (!mensajes.length) {
      const intro = document.createElement('div');
      intro.className = 'burbuja admin';
      intro.textContent = 'Hola 👋 ¿En qué te ayudamos? Cuéntanos qué pasó: por ejemplo, un ticket que no se leyó bien, un gasto que no se sincroniza o un problema para entrar. Si es un ticket, adjunta la foto con el botón de la cámara y lo agregamos por ti. Te responderemos aquí mismo.';
      el.mensajes.replaceChildren(intro);
    } else {
      el.mensajes.replaceChildren(...mensajes.map((m) => {
        const div = document.createElement('div');
        div.className = 'burbuja ' + (m.de === 'admin' ? 'admin' : 'usuario');
        if (m.foto) {
          const boton = document.createElement('button');
          boton.type = 'button';
          boton.className = 'foto-chat';
          boton.setAttribute('aria-label', 'Ver foto');
          const img = document.createElement('img');
          img.alt = 'Foto enviada';
          boton.append(img);
          boton.addEventListener('click', () => verFotoGrande(img.src));
          div.append(boton);
          cargarFoto(m.id, img);
        }
        const t = document.createElement('div');
        t.textContent = m.texto;
        const f = document.createElement('span');
        f.className = 'hora';
        f.textContent = (m.de === 'admin' ? 'Soporte · ' : '') + fechaHora.format(new Date(m.fecha));
        div.append(t, f);
        return div;
      }));
    }
    if (estado === 'resuelto') {
      const nota = document.createElement('p');
      nota.className = 'nota centro chat-nota';
      nota.textContent = '✅ Marcamos tu caso como resuelto. Si necesitas algo más, escríbenos.';
      el.mensajes.append(nota);
    }
    el.mensajes.scrollTop = el.mensajes.scrollHeight;
  }

  async function cargarConversacion() {
    try {
      const datos = await pedir('/api/soporte');
      pintar(datos.mensajes, datos.estado);
      ponerBadge(0);
      ultimosNoLeidos = 0;
      avisoChat('');
    } catch (err) {
      avisoChat(err.message);
    }
  }

  async function abrir() {
    abierto = true;
    el.modal.showModal();
    if (!navigator.onLine) {
      el.mensajes.replaceChildren();
      avisoChat('Estás sin internet. Conéctate para ver o enviar mensajes a soporte.');
    } else {
      await cargarConversacion();
    }
    clearInterval(temporizadorChat);
    temporizadorChat = setInterval(() => { if (navigator.onLine) cargarConversacion(); }, 15000);
  }

  el.btn.addEventListener('click', abrir);
  el.cerrar.addEventListener('click', () => el.modal.close());
  el.modal.addEventListener('close', () => {
    abierto = false;
    clearInterval(temporizadorChat);
  });

  function quitarFoto() {
    fotoAdjunta = null;
    el.adjunto.hidden = true;
    el.inputAdjunto.value = '';
  }

  el.inputAdjunto.addEventListener('change', async () => {
    const archivo = el.inputAdjunto.files[0];
    if (!archivo) return;
    try {
      const { ocr } = await DespensaCamara.desdeArchivo(archivo); // versión nítida para que se pueda leer el ticket
      fotoAdjunta = ocr;
      el.adjunto.querySelector('img').src = ocr;
      el.adjunto.hidden = false;
    } catch (err) {
      avisoChat(err.message);
    }
  });
  el.quitarAdjunto.addEventListener('click', quitarFoto);

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const texto = el.texto.value.trim();
    if (!texto && !fotoAdjunta) { avisoChat('Escribe tu mensaje o adjunta una foto.'); return; }
    el.enviar.disabled = true;
    try {
      const contexto = await opciones.contexto().catch(() => null);
      const datos = await pedir('/api/soporte', {
        method: 'POST',
        body: JSON.stringify({ texto, contexto, ...(fotoAdjunta ? { foto: fotoAdjunta } : {}) })
      });
      el.texto.value = '';
      quitarFoto();
      pintar(datos.mensajes, datos.estado);
      avisoChat('');
    } catch (err) {
      avisoChat(err.message);
    } finally {
      el.enviar.disabled = false;
    }
  });

  function iniciar(op) {
    opciones = { ...opciones, ...op };
    el.btn.hidden = false;
    revisarNoLeidos();
    setInterval(revisarNoLeidos, 60000);
    window.addEventListener('online', revisarNoLeidos);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarNoLeidos(); });
  }

  global.DespensaSoporte = { iniciar };
})(window);
