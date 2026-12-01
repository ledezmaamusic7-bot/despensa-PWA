/*
 * Netlify Function: API de TicketeoMex (cuentas, sincronización, presupuestos, lista, hogar, soporte y admin).
 * Los datos se guardan en Netlify Blobs.
 *
 *   GET  /api/auth/config    → { google: <Client ID o null> }
 *   POST /api/auth/registro  { nombre, usuario, password } → sesión
 *   POST /api/auth/login     { usuario, password }         → sesión
 *   POST /api/auth/google    { credential }                → sesión (token de "Acceder con Google")
 *   GET  /api/auth/yo        → datos del usuario de la sesión
 *   POST /api/auth/salir     → cierra la sesión
 *
 *   GET  /api/sync           → { gastos, presupuestos, lista }   (solo los del usuario que inició sesión)
 *   POST /api/sync           { gastos, presupuestos, lista } → fusiona y devuelve todo lo del usuario
 *
 *   Despensa compartida (hogar: varias cuentas con un presupuesto en común):
 *   GET  /api/hogar                → { hogar, miembros, presupuestos, gastos } (gastos de todos los miembros)
 *   POST /api/hogar/crear          { nombre }  → crea un hogar y devuelve su código de invitación
 *   POST /api/hogar/unirse         { codigo }  → entra a un hogar con el código
 *   POST /api/hogar/salir          → sale del hogar (si era el último miembro, se borra)
 *   PUT  /api/hogar/presupuesto    { mes, monto } → presupuesto compartido del mes
 *
 *   Soporte (cada usuario con su propia conversación con el administrador):
 *   GET  /api/soporte          → { mensajes, estado } y marca como leídas las respuestas
 *   GET  /api/soporte/estado   → { noLeidos }  (para el aviso del botón)
 *   POST /api/soporte          { texto, foto?, contexto } → envía un mensaje (con foto opcional) al administrador
 *   GET  /api/soporte/foto/<mensaje>  → la foto adjunta (solo de tu propia conversación)
 *
 *   Administrador (solo cuentas incluidas en la variable ADMIN_USUARIOS):
 *   GET    /api/admin/soporte                       → bandeja de conversaciones
 *   GET    /api/admin/soporte/<id>                  → conversación (la marca como leída)
 *   POST   /api/admin/soporte/<id>                  { texto } → responder
 *   POST   /api/admin/soporte/<id>/estado           { estado: 'abierto' | 'resuelto' }
 *   GET    /api/admin/soporte/<id>/foto/<mensaje>   → foto adjunta por esa persona
 *   GET    /api/admin/usuarios                      → todas las cuentas con su resumen de gastos
 *   GET    /api/admin/usuarios/<id>/gastos          → gastos de una cuenta
 *   POST   /api/admin/usuarios/<id>/gastos          { gastos: [...] } → agrega gastos a esa cuenta
 *   PUT    /api/admin/usuarios/<id>/gastos/<gasto>  { descripcion, monto, ... } → corrige un gasto
 *   DELETE /api/admin/usuarios/<id>/gastos/<gasto>  → elimina un gasto (también desaparece del celular de esa persona)
 *   DELETE /api/admin/usuarios/<id>                 → elimina la cuenta, sus gastos y sus sesiones
 *
 * Las rutas protegidas piden el encabezado:  Authorization: Bearer <token>
 * Variables de entorno:
 *   ADMIN_USUARIOS    usuarios administradores separados por coma (ej. "joyce.zamora")
 *   GOOGLE_CLIENT_ID  opcional, activa el botón de Google
 */
import { getStore } from '@netlify/blobs';
import {
  randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual,
  createPublicKey, verify as verificarFirma
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const DIAS_SESION = 90;
const MAX_GASTOS = 5000;

const almacen = (nombre) => getStore({ name: nombre, consistency: 'strong' });
const USUARIOS = 'despensa-usuarios';
const SESIONES = 'despensa-sesiones';
const DATOS = 'despensa';
const SOPORTE = 'despensa-soporte';
const MAX_MENSAJES = 300;

/* ---------------- Utilidades ---------------- */

const responder = (datos, status = 200) =>
  new Response(JSON.stringify(datos), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });

const error = (mensaje, status) => responder({ error: mensaje }, status);
const texto = (v, max) => String(v ?? '').trim().slice(0, max);

async function leerJSON(req) {
  try { return await req.json(); } catch { return null; }
}

const publico = (u) => ({
  id: u.id,
  nombre: u.nombre,
  usuario: u.usuario || null,
  email: u.email || null,
  foto: u.foto || null,
  proveedor: u.proveedor
});

function esAdmin(registro) {
  const admins = String(process.env.ADMIN_USUARIOS || '')
    .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!registro || !admins.length) return false;
  return admins.includes(String(registro.usuario || '').toLowerCase()) ||
         admins.includes(String(registro.email || '').toLowerCase());
}

/* ---------------- Contraseñas (scrypt + sal) ---------------- */

async function hashear(password, sal = randomBytes(16).toString('hex')) {
  const hash = await scrypt(password, sal, 64);
  return { sal, hash: hash.toString('hex') };
}

async function passwordCorrecta(password, sal, hashGuardado) {
  const calculado = await scrypt(password, sal, 64);
  const esperado = Buffer.from(hashGuardado, 'hex');
  return esperado.length === calculado.length && timingSafeEqual(calculado, esperado);
}

/* ---------------- Sesiones ---------------- */

async function crearSesion(usuario) {
  const token = randomBytes(32).toString('hex');
  const expira = Date.now() + DIAS_SESION * 24 * 60 * 60 * 1000;
  await almacen(SESIONES).setJSON(token, { userId: usuario.id, expira });
  return { token, expira, usuario: publico(usuario), admin: esAdmin(usuario) };
}

function tokenDe(req) {
  const m = (req.headers.get('authorization') || '').match(/^Bearer ([a-f0-9]{64})$/i);
  return m ? m[1].toLowerCase() : null;
}

async function sesionDe(req) {
  const token = tokenDe(req);
  if (!token) return null;
  const sesion = await almacen(SESIONES).get(token, { type: 'json' });
  if (!sesion || sesion.expira < Date.now()) return null;
  return { ...sesion, token };
}

/* ---------------- Google: verificación del ID token ---------------- */

let clavesGoogleCache = null;

async function clavesGoogle() {
  if (clavesGoogleCache && clavesGoogleCache.expira > Date.now()) return clavesGoogleCache.keys;
  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!res.ok) throw new Error('No se pudieron obtener las claves de Google');
  const { keys } = await res.json();
  clavesGoogleCache = { keys, expira: Date.now() + 60 * 60 * 1000 };
  return keys;
}

async function verificarTokenGoogle(jwt, clientId) {
  const partes = String(jwt || '').split('.');
  if (partes.length !== 3) throw new Error('Token inválido');
  const [cab64, datos64, firma64] = partes;
  const cabecera = JSON.parse(Buffer.from(cab64, 'base64url').toString());
  const datos = JSON.parse(Buffer.from(datos64, 'base64url').toString());
  if (cabecera.alg !== 'RS256') throw new Error('Algoritmo no permitido');

  const jwk = (await clavesGoogle()).find((k) => k.kid === cabecera.kid);
  if (!jwk) throw new Error('Clave desconocida');
  const valida = verificarFirma(
    'RSA-SHA256',
    Buffer.from(`${cab64}.${datos64}`),
    createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(firma64, 'base64url')
  );
  if (!valida) throw new Error('Firma inválida');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(datos.iss)) throw new Error('Emisor inválido');
  if (datos.aud !== clientId) throw new Error('El token no es para esta app');
  if (!datos.exp || datos.exp * 1000 < Date.now()) throw new Error('Token vencido');
  if (!datos.sub) throw new Error('Token sin usuario');
  return datos;
}

/* ---------------- Rutas de cuentas ---------------- */

const REGLA_USUARIO = /^[a-z0-9._-]{3,30}$/;
let hashFalso = null; // para tardar lo mismo aunque el usuario no exista

async function manejarAuth(req, accion) {
  const usuarios = almacen(USUARIOS);

  if (accion === 'config' && req.method === 'GET') {
    return responder({ google: process.env.GOOGLE_CLIENT_ID || null });
  }

  if (accion === 'registro' && req.method === 'POST') {
    const body = await leerJSON(req);
    if (!body) return error('Datos inválidos.', 400);
    const usuario = texto(body.usuario, 30).toLowerCase();
    const password = String(body.password ?? '');
    if (!REGLA_USUARIO.test(usuario)) {
      return error('El usuario debe tener de 3 a 30 caracteres: letras, números, punto, guion o guion bajo.', 400);
    }
    if (password.length < 6 || password.length > 200) {
      return error('La contraseña debe tener al menos 6 caracteres.', 400);
    }
    if (await usuarios.get(`usuario/${usuario}`)) {
      return error('Ese usuario ya existe. Elige otro.', 409);
    }
    const { sal, hash } = await hashear(password);
    const nuevo = {
      id: randomUUID(),
      usuario,
      nombre: texto(body.nombre, 60) || usuario,
      proveedor: 'local',
      sal,
      hash,
      creado: Date.now()
    };
    await usuarios.setJSON(`id/${nuevo.id}`, nuevo);
    await usuarios.setJSON(`usuario/${usuario}`, { id: nuevo.id });
    return responder(await crearSesion(nuevo), 201);
  }

  if (accion === 'login' && req.method === 'POST') {
    const body = await leerJSON(req);
    if (!body) return error('Datos inválidos.', 400);
    const usuario = texto(body.usuario, 30).toLowerCase();
    const password = String(body.password ?? '');
    const indice = REGLA_USUARIO.test(usuario) ? await usuarios.get(`usuario/${usuario}`, { type: 'json' }) : null;
    const registro = indice ? await usuarios.get(`id/${indice.id}`, { type: 'json' }) : null;

    if (!registro) {
      hashFalso ||= await hashear('contraseña-falsa');
      await passwordCorrecta(password, hashFalso.sal, hashFalso.hash);
      return error('Usuario o contraseña incorrectos.', 401);
    }
    if (!(await passwordCorrecta(password, registro.sal, registro.hash))) {
      return error('Usuario o contraseña incorrectos.', 401);
    }
    return responder(await crearSesion(registro));
  }

  if (accion === 'google' && req.method === 'POST') {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return error('El inicio con Google no está configurado.', 503);
    const body = await leerJSON(req);
    let datos;
    try {
      datos = await verificarTokenGoogle(body?.credential, clientId);
    } catch (e) {
      return error('No se pudo verificar tu cuenta de Google.', 401);
    }

    const indice = await usuarios.get(`google/${datos.sub}`, { type: 'json' });
    let registro = indice ? await usuarios.get(`id/${indice.id}`, { type: 'json' }) : null;
    if (registro) {
      registro = { ...registro, nombre: datos.name || registro.nombre, email: datos.email || registro.email, foto: datos.picture || registro.foto };
    } else {
      registro = {
        id: randomUUID(),
        proveedor: 'google',
        googleSub: datos.sub,
        email: datos.email || null,
        nombre: datos.name || datos.email || 'Usuario de Google',
        foto: datos.picture || null,
        creado: Date.now()
      };
      await usuarios.setJSON(`google/${datos.sub}`, { id: registro.id });
    }
    await usuarios.setJSON(`id/${registro.id}`, registro);
    return responder(await crearSesion(registro));
  }

  if (accion === 'yo' && req.method === 'GET') {
    const sesion = await sesionDe(req);
    if (!sesion) return error('Sesión no válida.', 401);
    const registro = await usuarios.get(`id/${sesion.userId}`, { type: 'json' });
    if (!registro) return error('Sesión no válida.', 401);
    return responder({ usuario: publico(registro), admin: esAdmin(registro) });
  }

  if (accion === 'salir' && req.method === 'POST') {
    const token = tokenDe(req);
    if (token) await almacen(SESIONES).delete(token);
    return responder({ ok: true });
  }

  return error('Ruta no encontrada.', 404);
}

/* ---------------- Sincronización de gastos (por usuario) ---------------- */

function limpiarGasto(g) {
  return {
    id: texto(g.id, 64),
    descripcion: texto(g.descripcion, 120),
    monto: Math.round(Number(g.monto) * 100) / 100,
    categoria: texto(g.categoria, 40) || 'Otros',
    tienda: texto(g.tienda, 60),
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(g.fecha) ? g.fecha : '',
    tieneFoto: Boolean(g.tieneFoto),
    ticketId: texto(g.ticketId, 64) || null,
    codigo: /^\d{6,20}$/.test(String(g.codigo || '')) ? String(g.codigo) : null,
    porSoporte: Boolean(g.porSoporte),
    eliminado: Boolean(g.eliminado),
    actualizado: Number(g.actualizado) || Date.now()
  };
}

// Presupuesto por categoría: { "Carnes": 1500, ... } (máximo 12 categorías)
function limpiarCategorias(c) {
  const salida = {};
  if (!c || typeof c !== 'object') return salida;
  for (const [nombre, valor] of Object.entries(c).slice(0, 12)) {
    const monto = Math.round(Number(valor) * 100) / 100;
    if (texto(nombre, 40) && monto > 0 && monto <= 10000000) salida[texto(nombre, 40)] = monto;
  }
  return salida;
}

const gastoValido = (g) => g && typeof g.id === 'string' && g.id && Number.isFinite(Number(g.monto)) && Number(g.monto) >= 0;

async function manejarSync(req) {
  const sesion = await sesionDe(req);
  if (!sesion) return error('Inicia sesión para sincronizar.', 401);

  const store = almacen(DATOS);
  const clave = `gastos/${sesion.userId}`;
  const clavePresupuestos = `presupuestos/${sesion.userId}`;
  const actuales = (await store.get(clave, { type: 'json' })) ?? [];
  const presupuestosActuales = (await store.get(clavePresupuestos, { type: 'json' })) ?? [];
  const claveLista = `lista/${sesion.userId}`;
  const listaActual = (await store.get(claveLista, { type: 'json' })) ?? [];

  if (req.method === 'GET') {
    return responder({ gastos: actuales, presupuestos: presupuestosActuales, lista: listaActual, servidor: Date.now() });
  }

  if (req.method === 'POST') {
    const body = await leerJSON(req);
    if (!body) return error('JSON inválido.', 400);
    const entrantes = Array.isArray(body.gastos) ? body.gastos : [];

    const mapa = new Map(actuales.map((g) => [g.id, g]));
    for (const g of entrantes) {
      if (!gastoValido(g)) continue;
      const limpio = limpiarGasto(g);
      const previo = mapa.get(limpio.id);
      if (!previo || limpio.actualizado >= (previo.actualizado || 0)) mapa.set(limpio.id, limpio);
    }
    const lista = [...mapa.values()].slice(-MAX_GASTOS);
    if (entrantes.length) await store.setJSON(clave, lista);

    // Presupuesto mensual: uno por mes, gana el cambio más reciente
    const presEntrantes = Array.isArray(body.presupuestos) ? body.presupuestos.slice(0, 120) : [];
    const presMapa = new Map(presupuestosActuales.map((p) => [p.mes, p]));
    for (const p of presEntrantes) {
      const mes = texto(p?.mes, 7);
      const monto = Math.round(Number(p?.monto) * 100) / 100;
      if (!/^\d{4}-\d{2}$/.test(mes) || !(monto >= 0) || monto > 10000000) continue;
      const actualizado = Number(p.actualizado) || Date.now();
      const previo = presMapa.get(mes);
      if (!previo || actualizado >= (previo.actualizado || 0)) presMapa.set(mes, { mes, monto, categorias: limpiarCategorias(p.categorias), actualizado });
    }
    const presupuestos = [...presMapa.values()].sort((a, b) => a.mes.localeCompare(b.mes));
    if (presEntrantes.length) await store.setJSON(clavePresupuestos, presupuestos);

    // Lista del súper: cada renglón por id, gana el cambio más reciente
    const listaEntrante = Array.isArray(body.lista) ? body.lista.slice(0, 500) : [];
    const listaMapa = new Map(listaActual.map((x) => [x.id, x]));
    for (const x of listaEntrante) {
      if (!x || typeof x.id !== 'string' || !x.id) continue;
      const limpio = {
        id: texto(x.id, 64), nombre: texto(x.nombre, 80), cantidad: texto(x.cantidad, 20),
        hecho: Boolean(x.hecho), eliminado: Boolean(x.eliminado), actualizado: Number(x.actualizado) || Date.now()
      };
      if (!limpio.nombre && !limpio.eliminado) continue;
      const previo = listaMapa.get(limpio.id);
      if (!previo || limpio.actualizado >= (previo.actualizado || 0)) listaMapa.set(limpio.id, limpio);
    }
    // Los renglones borrados hace más de 60 días ya no hace falta guardarlos
    const limite = Date.now() - 60 * 24 * 60 * 60 * 1000;
    const listaFinal = [...listaMapa.values()].filter((x) => !(x.eliminado && x.actualizado < limite)).slice(-500);
    if (listaEntrante.length) await store.setJSON(claveLista, listaFinal);

    return responder({ gastos: lista, presupuestos, lista: listaFinal, servidor: Date.now() });
  }

  return error('Método no permitido.', 405);
}

/* ---------------- Soporte ---------------- */

const hiloVacio = (userId) => ({ userId, mensajes: [], estado: 'abierto', noLeidosAdmin: 0, noLeidosUsuario: 0, actualizado: 0 });

async function leerHilo(userId) {
  return (await almacen(SOPORTE).get(`hilo/${userId}`, { type: 'json' })) ?? hiloVacio(userId);
}

async function guardarHilo(hilo) {
  hilo.mensajes = hilo.mensajes.slice(-MAX_MENSAJES);
  await almacen(SOPORTE).setJSON(`hilo/${hilo.userId}`, hilo);
}

function limpiarContexto(c) {
  if (!c || typeof c !== 'object') return null;
  return {
    version: texto(c.version, 20),
    navegador: texto(c.navegador, 160),
    instalada: Boolean(c.instalada),
    enLinea: Boolean(c.enLinea),
    gastos: Number.isFinite(Number(c.gastos)) ? Number(c.gastos) : null,
    pendientes: Number.isFinite(Number(c.pendientes)) ? Number(c.pendientes) : null
  };
}

const mensajeNuevo = (de, textoMensaje, contexto = null) => ({
  id: randomUUID(), de, texto: textoMensaje, fecha: Date.now(), ...(contexto ? { contexto } : {})
});

const FOTOS = 'despensa-soporte-fotos';
const MAX_FOTO = 3 * 1024 * 1024; // bytes ya decodificados (Netlify acepta hasta 6 MB por petición)

// "data:image/jpeg;base64,...." → { tipo, bytes } o null
function decodificarFoto(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length || bytes.length > MAX_FOTO) return null;
  return { tipo: m[1], bytes };
}

async function guardarFoto(userId, mensajeId, foto) {
  const ab = foto.bytes.buffer.slice(foto.bytes.byteOffset, foto.bytes.byteOffset + foto.bytes.byteLength);
  await almacen(FOTOS).set(`foto/${userId}/${mensajeId}`, ab, { metadata: { tipo: foto.tipo } });
}

async function responderFoto(userId, mensajeId) {
  const store = almacen(FOTOS);
  const clave = `foto/${userId}/${mensajeId}`;
  const resultado = await store.getWithMetadata(clave, { type: 'arrayBuffer' });
  if (!resultado || !resultado.data) return error('Foto no encontrada.', 404);
  return new Response(resultado.data, {
    headers: { 'Content-Type': resultado.metadata?.tipo || 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }
  });
}

async function borrarFotosDe(userId) {
  const store = almacen(FOTOS);
  const { blobs } = await store.list({ prefix: `foto/${userId}/` });
  for (const { key } of blobs) await store.delete(key);
}

async function manejarSoporte(req, accion) {
  const sesion = await sesionDe(req);
  if (!sesion) return error('Inicia sesión para escribir a soporte.', 401);

  if (accion === 'estado' && req.method === 'GET') {
    const hilo = await leerHilo(sesion.userId);
    return responder({ noLeidos: hilo.noLeidosUsuario || 0 });
  }

  const fotoRuta = accion.match(/^foto\/([a-f0-9-]{36})$/);
  if (fotoRuta && req.method === 'GET') {
    const hilo = await leerHilo(sesion.userId);
    if (!hilo.mensajes.some((m) => m.id === fotoRuta[1] && m.foto)) return error('Foto no encontrada.', 404);
    return responderFoto(sesion.userId, fotoRuta[1]);
  }

  if (accion === '' && req.method === 'GET') {
    const hilo = await leerHilo(sesion.userId);
    if (hilo.noLeidosUsuario) { hilo.noLeidosUsuario = 0; await guardarHilo(hilo); }
    return responder({ mensajes: hilo.mensajes, estado: hilo.estado });
  }

  if (accion === '' && req.method === 'POST') {
    const body = await leerJSON(req);
    const textoMensaje = texto(body?.texto, 1000);
    const foto = body?.foto ? decodificarFoto(body.foto) : null;
    if (body?.foto && !foto) return error('La foto no es válida o pesa demasiado (máximo 3 MB).', 400);
    if (!textoMensaje && !foto) return error('Escribe tu mensaje o adjunta una foto.', 400);
    const hilo = await leerHilo(sesion.userId);
    const nuevo = mensajeNuevo('usuario', textoMensaje, limpiarContexto(body.contexto));
    if (foto) {
      await guardarFoto(sesion.userId, nuevo.id, foto);
      nuevo.foto = true;
    }
    hilo.mensajes.push(nuevo);
    hilo.noLeidosAdmin = (hilo.noLeidosAdmin || 0) + 1;
    hilo.estado = 'abierto';
    hilo.actualizado = Date.now();
    await guardarHilo(hilo);
    return responder({ mensajes: hilo.mensajes, estado: hilo.estado }, 201);
  }

  return error('Ruta no encontrada.', 404);
}

async function manejarAdminSoporte(req, partes, usuarios) {
  // GET /api/admin/soporte  → bandeja
  if (partes.length === 1 && req.method === 'GET') {
    const store = almacen(SOPORTE);
    const { blobs } = await store.list({ prefix: 'hilo/' });
    const hilos = [];
    for (const { key } of blobs) {
      const h = await store.get(key, { type: 'json' });
      if (!h || !h.mensajes.length) continue;
      const u = await usuarios.get(`id/${h.userId}`, { type: 'json' });
      const ultimo = h.mensajes[h.mensajes.length - 1];
      hilos.push({
        userId: h.userId,
        usuario: u ? publico(u) : { id: h.userId, nombre: 'Cuenta eliminada' },
        estado: h.estado,
        noLeidos: h.noLeidosAdmin || 0,
        ultimo: { de: ultimo.de, texto: ultimo.texto.slice(0, 140), fecha: ultimo.fecha },
        actualizado: h.actualizado
      });
    }
    hilos.sort((a, b) => (b.noLeidos > 0) - (a.noLeidos > 0) || b.actualizado - a.actualizado);
    return responder({ hilos, noLeidos: hilos.reduce((s, h) => s + h.noLeidos, 0) });
  }

  const id = partes[1];
  if (!/^[a-f0-9-]{36}$/.test(id || '')) return error('Ruta no encontrada.', 404);
  const hilo = await leerHilo(id);
  const u = await usuarios.get(`id/${id}`, { type: 'json' });

  // GET /api/admin/soporte/<id>
  if (partes.length === 2 && req.method === 'GET') {
    if (hilo.noLeidosAdmin) { hilo.noLeidosAdmin = 0; await guardarHilo(hilo); }
    return responder({ usuario: u ? { ...publico(u), creado: u.creado || null } : null, mensajes: hilo.mensajes, estado: hilo.estado });
  }

  // POST /api/admin/soporte/<id>  → responder
  if (partes.length === 2 && req.method === 'POST') {
    if (!u) return error('Esa cuenta ya no existe.', 404);
    const body = await leerJSON(req);
    const textoMensaje = texto(body?.texto, 2000);
    if (!textoMensaje) return error('Escribe tu respuesta.', 400);
    hilo.mensajes.push(mensajeNuevo('admin', textoMensaje));
    hilo.noLeidosUsuario = (hilo.noLeidosUsuario || 0) + 1;
    hilo.noLeidosAdmin = 0;
    hilo.actualizado = Date.now();
    await guardarHilo(hilo);
    return responder({ mensajes: hilo.mensajes, estado: hilo.estado }, 201);
  }

  // GET /api/admin/soporte/<id>/foto/<mensaje>
  if (partes.length === 4 && partes[2] === 'foto' && req.method === 'GET') {
    if (!hilo.mensajes.some((m) => m.id === partes[3] && m.foto)) return error('Foto no encontrada.', 404);
    return responderFoto(id, partes[3]);
  }

  // POST /api/admin/soporte/<id>/estado
  if (partes.length === 3 && partes[2] === 'estado' && req.method === 'POST') {
    const body = await leerJSON(req);
    hilo.estado = body?.estado === 'resuelto' ? 'resuelto' : 'abierto';
    await guardarHilo(hilo);
    return responder({ estado: hilo.estado });
  }

  return error('Ruta no encontrada.', 404);
}

/* ---------------- Administrador ---------------- */

async function listarClaves(store, prefijo) {
  const { blobs } = await store.list({ prefix: prefijo });
  return blobs.map((b) => b.key);
}

async function manejarAdmin(req, partes) {
  const sesion = await sesionDe(req);
  if (!sesion) return error('Inicia sesión.', 401);
  const usuarios = almacen(USUARIOS);
  const yo = await usuarios.get(`id/${sesion.userId}`, { type: 'json' });
  if (!esAdmin(yo)) return error('Solo el administrador puede ver esto.', 403);

  if (partes[0] === 'soporte') return manejarAdminSoporte(req, partes, usuarios);

  const datos = almacen(DATOS);
  const activos = async (id) => ((await datos.get(`gastos/${id}`, { type: 'json' })) ?? []).filter((g) => !g.eliminado);

  // GET /api/admin/usuarios
  if (partes.length === 1 && partes[0] === 'usuarios' && req.method === 'GET') {
    const claves = await listarClaves(usuarios, 'id/');
    const lista = [];
    for (const clave of claves) {
      const u = await usuarios.get(clave, { type: 'json' });
      if (!u) continue;
      const gastos = await activos(u.id);
      lista.push({
        ...publico(u),
        creado: u.creado || null,
        admin: esAdmin(u),
        gastos: gastos.length,
        totalGastado: Math.round(gastos.reduce((s, g) => s + Number(g.monto || 0), 0) * 100) / 100,
        ultimoGasto: gastos.reduce((max, g) => (g.fecha && g.fecha > max ? g.fecha : max), '') || null
      });
    }
    lista.sort((a, b) => (b.creado || 0) - (a.creado || 0)); // los más nuevos primero
    return responder({ usuarios: lista });
  }

  const id = partes[1];
  if (partes[0] !== 'usuarios' || !/^[a-f0-9-]{36}$/.test(id || '')) return error('Ruta no encontrada.', 404);
  const registro = await usuarios.get(`id/${id}`, { type: 'json' });
  if (!registro) return error('Esa cuenta ya no existe.', 404);

  // GET /api/admin/usuarios/<id>/gastos
  if (partes.length === 3 && partes[2] === 'gastos' && req.method === 'GET') {
    const gastos = (await activos(id)).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.actualizado - a.actualizado);
    return responder({ usuario: { ...publico(registro), creado: registro.creado || null }, gastos });
  }

  // POST /api/admin/usuarios/<id>/gastos  → agrega uno o varios gastos
  if (partes.length === 3 && partes[2] === 'gastos' && req.method === 'POST') {
    const body = await leerJSON(req);
    const entrantes = Array.isArray(body?.gastos) ? body.gastos.slice(0, 100) : [];
    const ahora = Date.now();
    const nuevos = [];
    entrantes.forEach((g, i) => {
      const monto = Math.round(Number(g.monto) * 100) / 100;
      const descripcion = texto(g.descripcion, 120);
      if (!descripcion || !(monto > 0)) return;
      nuevos.push(limpiarGasto({
        ...g, id: randomUUID(), descripcion, monto,
        fecha: g.fecha || new Date().toISOString().slice(0, 10),
        porSoporte: true, eliminado: false, actualizado: ahora + (entrantes.length - i)
      }));
    });
    if (!nuevos.length) return error('Agrega al menos un gasto con descripción y monto.', 400);
    const clave = `gastos/${id}`;
    const lista = (await datos.get(clave, { type: 'json' })) ?? [];
    await datos.setJSON(clave, [...lista, ...nuevos].slice(-MAX_GASTOS));
    return responder({ agregados: nuevos.length }, 201);
  }

  // PUT /api/admin/usuarios/<id>/gastos/<gasto>  → corrige un gasto
  if (partes.length === 4 && partes[2] === 'gastos' && req.method === 'PUT') {
    const body = await leerJSON(req);
    const clave = `gastos/${id}`;
    const lista = (await datos.get(clave, { type: 'json' })) ?? [];
    const i = lista.findIndex((g) => g.id === partes[3] && !g.eliminado);
    if (i < 0) return error('Ese gasto ya no existe.', 404);
    const monto = Math.round(Number(body?.monto) * 100) / 100;
    const descripcion = texto(body?.descripcion, 120);
    if (!descripcion || !(monto > 0)) return error('Escribe la descripción y un monto válido.', 400);
    lista[i] = limpiarGasto({
      ...lista[i], ...body, id: lista[i].id, descripcion, monto,
      ticketId: lista[i].ticketId, tieneFoto: lista[i].tieneFoto,
      porSoporte: true, eliminado: false, actualizado: Date.now()
    });
    await datos.setJSON(clave, lista);
    return responder({ gasto: lista[i] });
  }

  // DELETE /api/admin/usuarios/<id>/gastos/<gasto>
  if (partes.length === 4 && partes[2] === 'gastos' && req.method === 'DELETE') {
    const clave = `gastos/${id}`;
    const lista = (await datos.get(clave, { type: 'json' })) ?? [];
    const gasto = lista.find((g) => g.id === partes[3]);
    if (!gasto || gasto.eliminado) return error('Ese gasto ya no existe.', 404);
    gasto.eliminado = true;
    gasto.actualizado = Date.now(); // al sincronizar, el celular de esa persona también lo borra
    await datos.setJSON(clave, lista);
    return responder({ ok: true });
  }

  // DELETE /api/admin/usuarios/<id>
  if (partes.length === 2 && req.method === 'DELETE') {
    if (id === sesion.userId) return error('No puedes eliminar tu propia cuenta desde el panel.', 400);
    const sesiones = almacen(SESIONES);
    for (const token of await listarClaves(sesiones, '')) {
      const s = await sesiones.get(token, { type: 'json' });
      if (s && s.userId === id) await sesiones.delete(token);
    }
    if (registro.usuario) await usuarios.delete(`usuario/${registro.usuario}`);
    if (registro.googleSub) await usuarios.delete(`google/${registro.googleSub}`);
    await usuarios.delete(`id/${id}`);
    await datos.delete(`gastos/${id}`);
    await datos.delete(`presupuestos/${id}`);
    await datos.delete(`lista/${id}`);
    await sacarDelHogar(datos, id);
    await almacen(SOPORTE).delete(`hilo/${id}`);
    await borrarFotosDe(id);
    return responder({ ok: true });
  }

  return error('Ruta no encontrada.', 404);
}

/* ---------------- Despensa compartida (hogar) ---------------- */

const MAX_MIEMBROS = 8;
const LETRAS_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I para no confundirse

function codigoNuevo() {
  const bytes = randomBytes(6);
  return [...bytes].map((b) => LETRAS_CODIGO[b % LETRAS_CODIGO.length]).join('');
}

async function hogarDe(datos, userId) {
  const ref = await datos.get(`hogar-de/${userId}`, { type: 'json' });
  if (!ref) return null;
  const hogar = await datos.get(`hogar/${ref.hogarId}`, { type: 'json' });
  return hogar && hogar.miembros.includes(userId) ? hogar : null;
}

async function sacarDelHogar(datos, userId) {
  const hogar = await hogarDe(datos, userId);
  await datos.delete(`hogar-de/${userId}`);
  if (!hogar) return;
  hogar.miembros = hogar.miembros.filter((m) => m !== userId);
  if (hogar.miembros.length) {
    await datos.setJSON(`hogar/${hogar.id}`, hogar);
  } else {
    await datos.delete(`hogar/${hogar.id}`);
    await datos.delete(`hogar-codigo/${hogar.codigo}`);
  }
}

async function vistaHogar(datos, usuarios, hogar) {
  const desde = new Date();
  desde.setMonth(desde.getMonth() - 13);
  const corte = desde.toISOString().slice(0, 7);
  const miembros = [];
  const gastos = [];
  for (const id of hogar.miembros) {
    const u = await usuarios.get(`id/${id}`, { type: 'json' });
    miembros.push({ id, nombre: u ? u.nombre : 'Cuenta eliminada', usuario: u ? u.usuario || u.email : null });
    const suyos = (await datos.get(`gastos/${id}`, { type: 'json' })) ?? [];
    for (const g of suyos) {
      if (g.eliminado || (g.fecha || '').slice(0, 7) < corte) continue;
      gastos.push({ id: g.id, descripcion: g.descripcion, monto: g.monto, categoria: g.categoria, tienda: g.tienda, fecha: g.fecha, autor: id });
    }
  }
  return {
    hogar: { id: hogar.id, nombre: hogar.nombre, codigo: hogar.codigo, creado: hogar.creado },
    miembros,
    presupuestos: hogar.presupuestos || [],
    gastos,
    servidor: Date.now()
  };
}

async function manejarHogar(req, accion) {
  const sesion = await sesionDe(req);
  if (!sesion) return error('Inicia sesión.', 401);
  const datos = almacen(DATOS);
  const usuarios = almacen(USUARIOS);
  const actual = await hogarDe(datos, sesion.userId);

  if (accion === '' && req.method === 'GET') {
    if (!actual) return responder({ hogar: null });
    return responder(await vistaHogar(datos, usuarios, actual));
  }

  if (accion === 'crear' && req.method === 'POST') {
    if (actual) return error('Ya perteneces a un hogar. Sal de él para crear otro.', 409);
    const body = (await leerJSON(req)) || {};
    const nombre = texto(body.nombre, 40) || 'Mi hogar';
    let codigo = codigoNuevo();
    while (await datos.get(`hogar-codigo/${codigo}`)) codigo = codigoNuevo();
    const hogar = { id: randomUUID(), nombre, codigo, creador: sesion.userId, miembros: [sesion.userId], presupuestos: [], creado: Date.now() };
    await datos.setJSON(`hogar/${hogar.id}`, hogar);
    await datos.setJSON(`hogar-codigo/${codigo}`, { hogarId: hogar.id });
    await datos.setJSON(`hogar-de/${sesion.userId}`, { hogarId: hogar.id });
    return responder(await vistaHogar(datos, usuarios, hogar));
  }

  if (accion === 'unirse' && req.method === 'POST') {
    if (actual) return error('Ya perteneces a un hogar. Sal de él para unirte a otro.', 409);
    const body = (await leerJSON(req)) || {};
    const codigo = texto(body.codigo, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const ref = codigo.length === 6 ? await datos.get(`hogar-codigo/${codigo}`, { type: 'json' }) : null;
    const hogar = ref ? await datos.get(`hogar/${ref.hogarId}`, { type: 'json' }) : null;
    if (!hogar) return error('No existe un hogar con ese código. Revísalo e intenta de nuevo.', 404);
    if (hogar.miembros.length >= MAX_MIEMBROS) return error(`Ese hogar ya tiene ${MAX_MIEMBROS} miembros.`, 409);
    hogar.miembros.push(sesion.userId);
    await datos.setJSON(`hogar/${hogar.id}`, hogar);
    await datos.setJSON(`hogar-de/${sesion.userId}`, { hogarId: hogar.id });
    return responder(await vistaHogar(datos, usuarios, hogar));
  }

  if (accion === 'salir' && req.method === 'POST') {
    await sacarDelHogar(datos, sesion.userId);
    return responder({ hogar: null });
  }

  if (accion === 'presupuesto' && req.method === 'PUT') {
    if (!actual) return error('No perteneces a ningún hogar.', 404);
    const body = (await leerJSON(req)) || {};
    const mes = texto(body.mes, 7);
    const monto = Math.round(Number(body.monto) * 100) / 100;
    if (!/^\d{4}-\d{2}$/.test(mes) || !(monto > 0) || monto > 10000000) return error('Presupuesto inválido.', 400);
    const lista = (actual.presupuestos || []).filter((p) => p.mes !== mes);
    lista.push({ mes, monto, por: sesion.userId, actualizado: Date.now() });
    actual.presupuestos = lista.sort((a, b) => a.mes.localeCompare(b.mes)).slice(-36);
    await datos.setJSON(`hogar/${actual.id}`, actual);
    return responder(await vistaHogar(datos, usuarios, actual));
  }

  return error('Ruta no encontrada.', 404);
}

/* ---------------- Enrutador ---------------- */

export default async (req) => {
  const ruta = new URL(req.url).pathname.replace(/\/+$/, '');
  try {
    if (ruta === '/api/sync') return await manejarSync(req);
    if (ruta.startsWith('/api/auth/')) return await manejarAuth(req, ruta.slice('/api/auth/'.length));
    if (ruta === '/api/soporte' || ruta.startsWith('/api/soporte/')) {
      return await manejarSoporte(req, ruta.slice('/api/soporte'.length).replace(/^\//, ''));
    }
    if (ruta === '/api/hogar' || ruta.startsWith('/api/hogar/')) {
      return await manejarHogar(req, ruta.slice('/api/hogar'.length).replace(/^\//, ''));
    }
    if (ruta.startsWith('/api/admin/')) return await manejarAdmin(req, ruta.slice('/api/admin/'.length).split('/').map(decodeURIComponent));
    return error('Ruta no encontrada.', 404);
  } catch (e) {
    console.error(e);
    return error('Error del servidor. Intenta de nuevo.', 500);
  }
};

export const config = { path: ['/api/sync', '/api/auth/*', '/api/admin/*', '/api/soporte', '/api/soporte/*', '/api/hogar', '/api/hogar/*'] };
