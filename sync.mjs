/*
 * Netlify Function: /api/sync
 * Guarda los gastos en Netlify Blobs (almacenamiento JSON en la nube de Netlify).
 *
 *   GET  /api/sync  → { gastos: [...] }
 *   POST /api/sync  body { gastos: [...] } → fusiona y devuelve { gastos: [...] }
 *
 * Regla: por cada id gana el registro con el `actualizado` más reciente.
 * Los borrados llegan como { eliminado: true } y se conservan para que
 * los demás dispositivos también los borren.
 */
import { getStore } from '@netlify/blobs';

const CLAVE = 'gastos';
const MAX_GASTOS = 5000;

const json = (datos, status = 200) =>
  new Response(JSON.stringify(datos), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });

const texto = (v, max) => String(v ?? '').trim().slice(0, max);

function limpiar(g) {
  return {
    id: texto(g.id, 64),
    descripcion: texto(g.descripcion, 120),
    monto: Math.round(Number(g.monto) * 100) / 100,
    categoria: texto(g.categoria, 40) || 'Otros',
    tienda: texto(g.tienda, 60),
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(g.fecha) ? g.fecha : '',
    tieneFoto: Boolean(g.tieneFoto),
    eliminado: Boolean(g.eliminado),
    actualizado: Number(g.actualizado) || Date.now()
  };
}

const esValido = (g) => g && typeof g.id === 'string' && g.id && Number.isFinite(Number(g.monto));

export default async (req) => {
  const store = getStore({ name: 'despensa', consistency: 'strong' });
  const actuales = (await store.get(CLAVE, { type: 'json' })) ?? [];

  if (req.method === 'GET') {
    return json({ gastos: actuales, servidor: Date.now() });
  }

  if (req.method === 'POST') {
    let cuerpo;
    try {
      cuerpo = await req.json();
    } catch {
      return json({ error: 'JSON inválido' }, 400);
    }
    const entrantes = Array.isArray(cuerpo?.gastos) ? cuerpo.gastos : [];

    const mapa = new Map(actuales.map((g) => [g.id, g]));
    for (const g of entrantes) {
      if (!esValido(g)) continue;
      const limpio = limpiar(g);
      const previo = mapa.get(limpio.id);
      if (!previo || limpio.actualizado >= (previo.actualizado || 0)) {
        mapa.set(limpio.id, limpio);
      }
    }

    const lista = [...mapa.values()].slice(-MAX_GASTOS);
    if (entrantes.length) await store.setJSON(CLAVE, lista);
    return json({ gastos: lista, servidor: Date.now() });
  }

  return json({ error: 'Método no permitido' }, 405);
};

export const config = { path: '/api/sync' };
