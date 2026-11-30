/*
 * camara.js — Acceso al sensor nativo de cámara del celular.
 * Usa la API MediaDevices.getUserMedia (requiere HTTPS, Netlify ya lo da).
 * Si el navegador no la soporta, la app usa <input type="file" capture="environment">,
 * que también abre la cámara nativa del teléfono.
 */
(function (global) {
  'use strict';

  const ANCHO_MAX = 800;      // px — foto que se guarda en IndexedDB
  const CALIDAD_JPEG = 0.72;
  const ANCHO_OCR = 1800;     // px — copia más nítida solo para leer el ticket

  let stream = null;
  let modo = 'environment';   // cámara trasera por defecto

  const soportada = Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  async function abrir(video) {
    cerrar();
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: modo }, width: { ideal: 1280 }, height: { ideal: 1280 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play().catch(() => {});
  }

  async function voltear(video) {
    modo = modo === 'environment' ? 'user' : 'environment';
    await abrir(video);
  }

  function cerrar() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  function dibujarReducido(fuente, anchoOrigen, altoOrigen, canvas, anchoMax = ANCHO_MAX, calidad = CALIDAD_JPEG) {
    const escala = Math.min(1, anchoMax / anchoOrigen);
    canvas.width = Math.round(anchoOrigen * escala);
    canvas.height = Math.round(altoOrigen * escala);
    canvas.getContext('2d').drawImage(fuente, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', calidad);
  }

  // Devuelve { foto, ocr }: la foto ligera para guardar y una copia nítida para leer el texto.
  function dosVersiones(fuente, ancho, alto, canvas) {
    const ocr = dibujarReducido(fuente, ancho, alto, canvas, ANCHO_OCR, 0.92);
    const foto = dibujarReducido(fuente, ancho, alto, canvas);
    return { foto, ocr };
  }

  // Toma la foto del cuadro actual del video.
  function capturar(video, canvas) {
    if (!video.videoWidth) throw new Error('La cámara aún no está lista.');
    return dosVersiones(video, video.videoWidth, video.videoHeight, canvas);
  }

  // Convierte un archivo de imagen (input file) en { foto, ocr }.
  function desdeArchivo(archivo) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(archivo);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const data = dosVersiones(img, img.naturalWidth, img.naturalHeight, canvas);
        URL.revokeObjectURL(url);
        resolve(data);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen.')); };
      img.src = url;
    });
  }

  function mensajeError(err) {
    switch (err && err.name) {
      case 'NotAllowedError': return 'Permiso de cámara denegado. Actívalo en la configuración del navegador.';
      case 'NotFoundError': return 'No se encontró ninguna cámara en este dispositivo.';
      case 'NotReadableError': return 'La cámara está siendo usada por otra app.';
      default: return 'No se pudo abrir la cámara. Usa "Elegir imagen".';
    }
  }

  global.DespensaCamara = { soportada, abrir, voltear, cerrar, capturar, desdeArchivo, mensajeError };
})(window);
