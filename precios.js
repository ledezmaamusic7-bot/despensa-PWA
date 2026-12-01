/*
 * precios.js — Historial de precios por producto (TicketeoMex).
 *
 * Con los gastos que ya registraste arma, para cada producto:
 *   - el último precio, dónde y cuándo,
 *   - en qué tienda te salió más barato,
 *   - cuánto subió o bajó desde la primera vez que lo compraste,
 *   - una mini gráfica de su precio en el tiempo.
 * El precio que se compara es por unidad: "Leche (x4)" de $112 cuenta como $28.00 c/u.
 * Los productos con código de barras se agrupan por el código; los demás, por el nombre.
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const fechaCorta = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  const SVG = 'http://www.w3.org/2000/svg';

  let ctx = null;
  let productos = [];

  const el = {
    buscar: $('#buscar-precio'),
    lista: $('#lista-precios'),
    vacio: $('#precios-vacio'),
    subidas: $('#precios-subidas')
  };

  const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\(x[\d.]+\)/g, ' ').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();

  // "Leche Lala (x4)" → { nombre: "Leche Lala", cantidad: 4 }
  function separarCantidad(descripcion) {
    const m = String(descripcion || '').match(/\s*\(x([\d.]+)\)\s*$/i);
    const cantidad = m ? Number(m[1]) : 1;
    return { nombre: String(descripcion || '').replace(/\s*\(x[\d.]+\)\s*$/i, '').trim(), cantidad: cantidad > 0 ? cantidad : 1 };
  }

  /* ---------- Agrupar ---------- */

  function agrupar(gastos) {
    const grupos = new Map();
    for (const g of gastos) {
      if (!g.fecha || !(g.monto > 0)) continue;
      const { nombre, cantidad } = separarCantidad(g.descripcion);
      const clave = g.codigo ? 'c:' + g.codigo : 'n:' + normalizar(nombre);
      if (clave === 'n:') continue;
      const grupo = grupos.get(clave) || { clave, nombre, categoria: g.categoria, compras: [] };
      grupo.compras.push({ fecha: g.fecha, tienda: (g.tienda || '').trim() || 'Sin tienda', unitario: Math.round((g.monto / cantidad) * 100) / 100 });
      grupos.set(clave, grupo);
    }
    const lista = [];
    for (const grupo of grupos.values()) {
      grupo.compras.sort((a, b) => a.fecha.localeCompare(b.fecha));
      const ultima = grupo.compras[grupo.compras.length - 1];
      const primera = grupo.compras[0];
      // Precio más bajo por tienda
      const porTienda = new Map();
      grupo.compras.forEach((c) => { if (!porTienda.has(c.tienda) || c.unitario < porTienda.get(c.tienda)) porTienda.set(c.tienda, c.unitario); });
      const tiendas = [...porTienda.entries()].sort((a, b) => a[1] - b[1]);
      const cambio = grupo.compras.length > 1 && primera.fecha !== ultima.fecha && primera.unitario > 0
        ? ((ultima.unitario - primera.unitario) / primera.unitario) * 100 : null;
      lista.push({ ...grupo, ultima, primera, tiendas, cambio });
    }
    // Primero lo que más compras
    return lista.sort((a, b) => b.compras.length - a.compras.length || b.ultima.fecha.localeCompare(a.ultima.fecha));
  }

  /* ---------- Mini gráfica (una sola serie: precio por unidad en el tiempo) ---------- */

  function sparkline(compras) {
    const ancho = 120;
    const alto = 36;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${ancho} ${alto}`);
    svg.setAttribute('class', 'sparkline');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Precio en el tiempo: ' + compras.map((c) => dinero.format(c.unitario)).join(', '));
    const valores = compras.map((c) => c.unitario);
    const min = Math.min(...valores);
    const max = Math.max(...valores);
    const x = (i) => 4 + (i * (ancho - 8)) / Math.max(1, compras.length - 1);
    const y = (v) => (max === min ? alto / 2 : 4 + ((max - v) * (alto - 8)) / (max - min));
    const linea = document.createElementNS(SVG, 'polyline');
    linea.setAttribute('points', compras.map((c, i) => `${x(i).toFixed(1)},${y(c.unitario).toFixed(1)}`).join(' '));
    linea.setAttribute('class', 'spark-linea');
    svg.append(linea);
    const punto = document.createElementNS(SVG, 'circle');
    punto.setAttribute('cx', x(compras.length - 1).toFixed(1));
    punto.setAttribute('cy', y(valores[valores.length - 1]).toFixed(1));
    punto.setAttribute('r', '3.5');
    punto.setAttribute('class', 'spark-punto');
    svg.append(punto);
    return svg;
  }

  /* ---------- Dibujar ---------- */

  function tarjeta(p) {
    const li = document.createElement('li');
    li.className = 'precio-item';
    const cab = document.createElement('div');
    cab.className = 'precio-cab';
    const nombre = document.createElement('strong');
    nombre.textContent = p.nombre;
    const actual = document.createElement('span');
    actual.className = 'precio-actual';
    actual.textContent = dinero.format(p.ultima.unitario);
    cab.append(nombre, actual);

    const detalle = document.createElement('p');
    detalle.className = 'nota';
    detalle.textContent = `Última vez: ${p.ultima.tienda}, ${fechaCorta(p.ultima.fecha)} · ${p.compras.length} ${p.compras.length === 1 ? 'compra' : 'compras'}`;

    const cuerpo = document.createElement('div');
    cuerpo.className = 'precio-cuerpo';
    const datos = document.createElement('div');
    if (p.cambio !== null && Math.abs(p.cambio) >= 0.5) {
      const chip = document.createElement('span');
      chip.className = 'chip ' + (p.cambio > 0 ? 'chip-sube' : 'chip-baja');
      chip.textContent = `${p.cambio > 0 ? '▲ Subió' : '▼ Bajó'} ${Math.abs(p.cambio).toFixed(0)} % desde ${fechaCorta(p.primera.fecha)}`;
      datos.append(chip);
    }
    if (p.tiendas.length > 1) {
      const barata = document.createElement('p');
      barata.className = 'precio-tiendas';
      barata.textContent = 'Más barato en ' + p.tiendas[0][0] + ' (' + dinero.format(p.tiendas[0][1]) + ')';
      const resto = document.createElement('span');
      resto.className = 'nota';
      resto.textContent = ' · ' + p.tiendas.slice(1, 3).map(([t, v]) => `${t} ${dinero.format(v)}`).join(' · ');
      barata.append(resto);
      datos.append(barata);
    }
    cuerpo.append(datos);
    if (p.compras.length > 1) cuerpo.append(sparkline(p.compras.slice(-12)));
    li.append(cab, detalle, cuerpo);
    return li;
  }

  function dibujar() {
    const q = normalizar(el.buscar.value);
    const lista = productos.filter((p) => !q || normalizar(p.nombre).includes(q));
    el.vacio.hidden = lista.length > 0;
    el.vacio.textContent = productos.length
      ? 'Ningún producto coincide con la búsqueda.'
      : 'Aún no hay productos. El historial se arma con los gastos que registras.';
    el.lista.replaceChildren(...lista.slice(0, 150).map(tarjeta));

    // Aviso de los que más subieron (solo sin búsqueda)
    const subieron = productos.filter((p) => p.cambio !== null && p.cambio >= 5).sort((a, b) => b.cambio - a.cambio).slice(0, 3);
    el.subidas.replaceChildren();
    if (!q && subieron.length) {
      const aviso = document.createElement('div');
      aviso.className = 'aviso aviso-precios';
      const titulo = document.createElement('strong');
      titulo.textContent = 'Subieron de precio';
      aviso.append(titulo);
      subieron.forEach((p) => {
        const linea = document.createElement('div');
        linea.textContent = `${p.nombre}: ${dinero.format(p.primera.unitario)} → ${dinero.format(p.ultima.unitario)} (+${p.cambio.toFixed(0)} %)`;
        aviso.append(linea);
      });
      el.subidas.append(aviso);
    }
  }

  function render(gastos) {
    productos = agrupar(gastos || []);
    dibujar();
  }

  // Texto que aparece debajo de "Producto" al escribir: "Última vez $35.00 en Soriana (12 nov) · más barato en HEB $31.50"
  function pista(texto) {
    const q = normalizar(separarCantidad(texto).nombre);
    if (q.length < 3) return '';
    const p = productos.find((x) => normalizar(x.nombre) === q) || productos.find((x) => normalizar(x.nombre).startsWith(q));
    if (!p) return '';
    let t = `Última vez ${dinero.format(p.ultima.unitario)} en ${p.ultima.tienda} (${fechaCorta(p.ultima.fecha)})`;
    if (p.tiendas.length > 1 && p.tiendas[0][0] !== p.ultima.tienda) t += ` · más barato en ${p.tiendas[0][0]} ${dinero.format(p.tiendas[0][1])}`;
    return t;
  }

  function iniciar(contexto) {
    ctx = contexto;
    el.buscar.addEventListener('input', dibujar);
  }

  global.DespensaPrecios = { iniciar, render, pista, agrupar, separarCantidad };
})(window);
