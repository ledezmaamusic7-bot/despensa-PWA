/*
 * Netlify Function: API de Mi Despensa (cuentas + sincronización).
 * Los datos se guardan en Netlify Blobs.
 *
 *   GET  /api/auth/config    → { google: <Client ID o null> }
 *   POST /api/auth/registro  { nombre, usuario, password } → sesión
 *   POST /api/auth/login     { usuario, password }         → sesión
 *   POST /api/auth/google    { credential }                → sesión (token de "Acceder con Google")
 *   GET  /api/auth/yo        → datos del usuario de la sesión
 *   POST /api/auth/salir     → cierra la sesión
 *
 *   GET  /api/sync           → { gastos: [...] }   (solo los del usuario que inició sesión)
 *   POST /api/sync           { gastos: [...] }  → fusiona y devuelve la lista completa del usuario
 *
 * Las rutas protegidas piden el encabezado:  Authorization: Bearer <token>
 * Variable de entorno opcional: GOOGLE_CLIENT_ID (activa el botón de Google).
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
  return { token, expira, usuario: publico(usuario) };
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
    return responder({ usuario: publico(registro) });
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
    eliminado: Boolean(g.eliminado),
    actualizado: Number(g.actualizado) || Date.now()
  };
}

const gastoValido = (g) => g && typeof g.id === 'string' && g.id && Number.isFinite(Number(g.monto));

async function manejarSync(req) {
  const sesion = await sesionDe(req);
  if (!sesion) return error('Inicia sesión para sincronizar.', 401);

  const store = almacen(DATOS);
  const clave = `gastos/${sesion.userId}`;
  const actuales = (await store.get(clave, { type: 'json' })) ?? [];

  if (req.method === 'GET') {
    return responder({ gastos: actuales, servidor: Date.now() });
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
    return responder({ gastos: lista, servidor: Date.now() });
  }

  return error('Método no permitido.', 405);
}

/* ---------------- Enrutador ---------------- */

export default async (req) => {
  const ruta = new URL(req.url).pathname.replace(/\/+$/, '');
  try {
    if (ruta === '/api/sync') return await manejarSync(req);
    if (ruta.startsWith('/api/auth/')) return await manejarAuth(req, ruta.slice('/api/auth/'.length));
    return error('Ruta no encontrada.', 404);
  } catch (e) {
    console.error(e);
    return error('Error del servidor. Intenta de nuevo.', 500);
  }
};

export const config = { path: ['/api/sync', '/api/auth/*'] };
