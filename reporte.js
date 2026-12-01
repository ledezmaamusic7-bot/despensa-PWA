/*
 * reporte.js — Estado de cuenta mensual de TicketeoMex.
 *
 * Además: gráficas (gasto acumulado del mes contra el presupuesto y últimos 6 meses),
 * compartir el resumen (Web Share API del celular), exportar a CSV (Excel / Google Sheets),
 * presupuesto por categoría y estado de cuenta del hogar (despensa compartida).
 *
 * Arma, con los gastos y el presupuesto guardados en el celular (IndexedDB),
 * una "hoja" parecida a un estado de cuenta bancario:
 *   - Resumen: presupuesto, total gastado, saldo, número de compras, promedio y comparación con el mes anterior.
 *   - Gasto por categoría y tiendas donde más gastaste.
 *   - Movimientos del mes con su saldo (presupuesto menos lo acumulado).
 * Funciona sin internet y se puede imprimir o guardar como PDF (window.print).
 * Todo el contenido se crea con textContent (nunca innerHTML) para que ningún dato pueda inyectar código.
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const ICONOS = {
    'Abarrotes': '🥫', 'Frutas y verduras': '🥕', 'Carnes': '🥩', 'Lácteos': '🥛',
    'Bebidas': '🧃', 'Limpieza': '🧽', 'Higiene': '🧴', 'Otros': '🛒'
  };

  const vista = $('#vista-reporte');
  const app = $('#app');
  const hoja = $('#hoja');
  const selMes = $('#reporte-mes');
  const selAlcance = $('#reporte-alcance');
  const SVG = 'http://www.w3.org/2000/svg';
  let abierto = false;
  let actual = null;   // { mes, alcance, delMes, total, presupuesto, titular }

  /* ---------- Utilidades ---------- */

  // Crea un elemento con clase y texto (o hijos)
  function h(etiqueta, clase, ...hijos) {
    const e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    hijos.flat().forEach((x) => {
      if (x == null || x === false) return;
      e.append(typeof x === 'string' || typeof x === 'number' ? document.createTextNode(String(x)) : x);
    });
    return e;
  }

  const mesTexto = (mes, opciones = { month: 'long', year: 'numeric' }) => {
    const [a, m] = mes.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString('es-MX', { ...opciones, timeZone: 'UTC' });
  };
  const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const diasDelMes = (mes) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
  const mesAnterior = (mes) => {
    const [a, m] = mes.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 2, 1));
    return d.toISOString().slice(0, 7);
  };
  const fechaCorta = (iso) => {
    const [a, m, d] = (iso || '').split('-').map(Number);
    if (!a) return '—';
    return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  };
  function hoyISO() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }

  function celda(etiqueta, texto, clase) {
    const c = document.createElement(etiqueta);
    if (clase) c.className = clase;
    if (texto instanceof Node) c.append(texto); else c.textContent = texto;
    return c;
  }

  function tabla(encabezados, filas, pie) {
    const t = h('table', 'tabla-rep');
    const thead = h('thead');
    const trh = h('tr');
    encabezados.forEach(([texto, clase]) => trh.append(celda('th', texto, clase)));
    thead.append(trh);
    const tbody = h('tbody');
    filas.forEach((fila) => {
      const tr = h('tr');
      fila.forEach(([texto, clase]) => tr.append(celda('td', texto, clase)));
      tbody.append(tr);
    });
    t.append(thead, tbody);
    if (pie) {
      const tfoot = h('tfoot');
      const tr = h('tr');
      pie.forEach(([texto, clase, colspan]) => {
        const c = celda('td', texto, clase);
        if (colspan) c.colSpan = colspan;
        tr.append(c);
      });
      tfoot.append(tr);
      t.append(tfoot);
    }
    return h('div', 'tabla-scroll', t);
  }

  function dato(etiqueta, valor, detalle, clase) {
    return h('div', 'dato' + (clase ? ' ' + clase : ''),
      h('span', 'etiqueta', etiqueta), h('strong', '', valor), detalle ? h('small', '', detalle) : null);
  }

  /* ---------- Datos ---------- */

  async function cargar(alcance) {
    const hogar = global.DespensaHogar && DespensaHogar.datos();
    if (alcance === 'hogar' && hogar) {
      const presupuestos = new Map((hogar.presupuestos || []).map((p) => [p.mes, p]));
      const nombres = new Map(hogar.miembros.map((m) => [m.id, m.nombre]));
      return { gastos: hogar.gastos.map((g) => ({ ...g, quien: nombres.get(g.autor) || '—' })), presupuestos, hogar };
    }
    const gastos = (await DespensaDB.todos()).filter((g) => !g.eliminado);
    const presupuestos = await DespensaDB.presupuestos();
    return { gastos, presupuestos, hogar: null };
  }

  function llenarMeses(gastos, presupuestos, elegido) {
    const meses = new Set([hoyISO().slice(0, 7), elegido]);
    gastos.forEach((g) => { if (/^\d{4}-\d{2}/.test(g.fecha || '')) meses.add(g.fecha.slice(0, 7)); });
    presupuestos.forEach((p) => meses.add(p.mes));
    const lista = [...meses].sort().reverse();
    selMes.replaceChildren(...lista.map((m) => {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = capital(mesTexto(m));
      return o;
    }));
    selMes.value = elegido;
  }

  /* ---------- La hoja ---------- */

  function construir(mes, gastos, presupuestos, hogar) {
    const sesionNombre = hogar ? hogar.hogar.nombre : $('#usuario-nombre').textContent || '';
    const sesionUsuario = hogar ? hogar.miembros.map((m) => m.nombre).join(', ') : $('#usuario-detalle').textContent || '';
    const delMes = gastos.filter((g) => (g.fecha || '').startsWith(mes))
      .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.actualizado || 0) - (b.actualizado || 0));
    const total = delMes.reduce((s, g) => s + Number(g.monto || 0), 0);
    const pres = presupuestos.get(mes);
    const presupuesto = pres && pres.monto > 0 ? Number(pres.monto) : 0;
    const anterior = gastos.filter((g) => (g.fecha || '').startsWith(mesAnterior(mes)))
      .reduce((s, g) => s + Number(g.monto || 0), 0);
    const esMesActual = mes === hoyISO().slice(0, 7);
    const ultimoDia = esMesActual ? Number(hoyISO().slice(8, 10)) : diasDelMes(mes);
    const pendientes = delMes.filter((g) => g.pendiente).length;

    /* Encabezado */
    const logo = document.createElement('img');
    logo.src = '/icons/icon-192.png';
    logo.alt = '';
    logo.width = 44;
    logo.height = 44;
    const marca = h('div', 'hoja-marca', logo,
      h('div', '', h('p', 'logo-texto', 'Ticketeo', h('span', '', 'Mex')), h('p', 'doc-tipo', hogar ? 'Estado de cuenta del hogar' : 'Estado de cuenta')));
    const datos = h('div', 'hoja-datos',
      h('div', '', 'Titular: ', h('b', '', sesionNombre)), h('div', '', sesionUsuario),
      h('div', '', 'Periodo: ', h('b', '', `1 al ${ultimoDia} de ${mesTexto(mes, { month: 'long' })} de ${mes.slice(0, 4)}`)),
      h('div', '', 'Emitido: ' + new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })));
    const cab = h('header', 'hoja-cab', marca, datos);

    const cuerpo = h('div', 'hoja-cuerpo');
    actual = { mes, alcance: hogar ? 'hogar' : 'yo', delMes, total, presupuesto, titular: sesionNombre, anterior };

    if (!delMes.length && !presupuesto) {
      cuerpo.append(h('p', 'rep-vacio', `No hay gastos ni presupuesto registrados en ${mesTexto(mes)}.`));
      hoja.replaceChildren(cab, cuerpo);
      return;
    }

    /* Resumen */
    const saldo = presupuesto - total;
    const variacion = anterior > 0 ? ((total - anterior) / anterior) * 100 : null;
    const grid = h('div', 'resumen-grid',
      dato('Presupuesto', presupuesto ? dinero.format(presupuesto) : 'Sin definir', presupuesto ? null : 'Defínelo en la pantalla principal'),
      dato('Total gastado', dinero.format(total), presupuesto ? `${Math.round((total / presupuesto) * 100)}% del presupuesto` : null, 'destacado'),
      presupuesto
        ? dato('Saldo final', dinero.format(Math.abs(saldo)), saldo < 0 ? 'Te pasaste del presupuesto' : (esMesActual ? 'Disponible al día de hoy' : 'Te sobró este mes'), saldo < 0 ? 'mal' : 'bien')
        : dato('Saldo final', '—', 'Sin presupuesto'),
      dato('Compras', String(delMes.length), delMes.length === 1 ? 'movimiento' : 'movimientos'),
      dato('Promedio por compra', dinero.format(delMes.length ? total / delMes.length : 0)),
      dato('Vs. mes anterior',
        variacion === null ? '—' : `${variacion > 0 ? '+' : ''}${Math.round(variacion)}%`,
        anterior > 0 ? `${capital(mesTexto(mesAnterior(mes), { month: 'long' }))}: ${dinero.format(anterior)}` : 'Sin gastos el mes anterior',
        variacion === null ? '' : variacion > 0 ? 'mal' : 'bien'));
    cuerpo.append(h('h3', '', 'Resumen del periodo'), grid);

    /* Gráficas */
    if (delMes.length) {
      cuerpo.append(h('h3', '', presupuesto ? 'Tu gasto acumulado contra el presupuesto' : 'Tu gasto acumulado del mes'),
        graficaAcumulado(mes, delMes, presupuesto, ultimoDia));
    }
    const seisMeses = [];
    for (let i = 5, m = mes; i >= 0; i--) {
      seisMeses.unshift(m);
      m = mesAnterior(m);
    }
    const totalesMeses = seisMeses.map((m) => ({
      mes: m,
      total: gastos.filter((g) => (g.fecha || '').startsWith(m)).reduce((s2, g) => s2 + Number(g.monto || 0), 0),
      presupuesto: presupuestos.get(m) && presupuestos.get(m).monto > 0 ? Number(presupuestos.get(m).monto) : 0
    }));
    if (totalesMeses.filter((x) => x.total > 0).length >= 2) {
      cuerpo.append(h('h3', '', 'Últimos 6 meses'), graficaMeses(totalesMeses, mes));
    }

    if (delMes.length) {
      /* Por categoría */
      const porCat = {};
      delMes.forEach((g) => {
        const c = g.categoria || 'Otros';
        porCat[c] = porCat[c] || { n: 0, monto: 0 };
        porCat[c].n += 1;
        porCat[c].monto += Number(g.monto || 0);
      });
      const limites = (pres && pres.categorias) || {};
      const conLimites = Object.keys(limites).length > 0;
      Object.keys(limites).forEach((c) => { porCat[c] = porCat[c] || { n: 0, monto: 0 }; });
      const filasCat = Object.entries(porCat).sort((a, b) => b[1].monto - a[1].monto).map(([cat, v]) => {
        const pct = total ? (v.monto / total) * 100 : 0;
        const barra = h('div', 'mini-barra', h('span'));
        barra.firstChild.style.width = pct.toFixed(1) + '%';
        const cont = h('div', '', `${Math.round(pct)}%`, barra);
        const fila = [[`${ICONOS[cat] || '🛒'} ${cat}`], [String(v.n), 'der'], [dinero.format(v.monto), 'der']];
        if (conLimites) {
          const limite = limites[cat];
          fila.push(limite
            ? [`${dinero.format(limite)}${v.monto > limite ? ' ▲' : ''}`, 'der' + (v.monto > limite ? ' saldo-neg' : '')]
            : ['—', 'der']);
        }
        fila.push([cont, 'der']);
        return fila;
      });
      const encabezados = [['Categoría'], ['Compras', 'der'], ['Monto', 'der']];
      if (conLimites) encabezados.push(['Presupuesto', 'der']);
      encabezados.push(['%', 'der']);
      cuerpo.append(h('h3', '', 'Gasto por categoría'), tabla(encabezados, filasCat));
      if (conLimites && Object.entries(limites).some(([c, l]) => porCat[c].monto > l)) {
        cuerpo.append(h('p', 'nota-rep', '▲ Categoría que pasó su presupuesto.'));
      }

      /* Tiendas */
      const porTienda = {};
      delMes.forEach((g) => {
        const t = (g.tienda || '').trim() || 'Sin tienda';
        porTienda[t] = porTienda[t] || { n: 0, monto: 0 };
        porTienda[t].n += 1;
        porTienda[t].monto += Number(g.monto || 0);
      });
      const filasTienda = Object.entries(porTienda).sort((a, b) => b[1].monto - a[1].monto).slice(0, 5)
        .map(([t, v]) => [[t], [String(v.n), 'der'], [dinero.format(v.monto), 'der']]);
      cuerpo.append(h('h3', '', 'Dónde más gastaste'),
        tabla([['Tienda'], ['Compras', 'der'], ['Monto', 'der']], filasTienda));

      /* Movimientos */
      let acumulado = 0;
      const filasMov = delMes.map((g) => {
        acumulado += Number(g.monto || 0);
        const saldoFila = presupuesto - acumulado;
        return [
          [fechaCorta(g.fecha)],
          [(g.descripcion || 'Gasto') + (g.pendiente ? ' *' : '') + (hogar ? ` — ${g.quien}` : '')],
          [g.tienda || '—', 'col-tienda'],
          [g.categoria || 'Otros', 'col-cat'],
          [dinero.format(Number(g.monto || 0)), 'der cargo'],
          presupuesto
            ? [(saldoFila < 0 ? '-' : '') + dinero.format(Math.abs(saldoFila)), 'der' + (saldoFila < 0 ? ' saldo-neg' : '')]
            : [dinero.format(acumulado), 'der']
        ];
      });
      cuerpo.append(h('h3', '', 'Movimientos'),
        tabla(
          [['Fecha'], ['Concepto'], ['Tienda', 'col-tienda'], ['Categoría', 'col-cat'], ['Cargo', 'der'], [presupuesto ? 'Saldo' : 'Acumulado', 'der']],
          filasMov,
          [['Total del periodo', '', 2], ['', 'col-tienda'], ['', 'col-cat'], [dinero.format(total), 'der'], [presupuesto ? (saldo < 0 ? '-' : '') + dinero.format(Math.abs(saldo)) : dinero.format(total), 'der' + (saldo < 0 && presupuesto ? ' saldo-neg' : '')]]
        ));
    } else {
      cuerpo.append(h('p', 'rep-vacio', 'Aún no registras gastos este mes. Tu presupuesto está completo.'));
    }

    const pie = h('div', 'hoja-pie',
      h('p', '', hogar
        ? 'Estado de cuenta del hogar generado por TicketeoMex con los gastos sincronizados de sus miembros. No es un comprobante fiscal.'
        : 'Este estado de cuenta es un resumen personal generado por TicketeoMex con los gastos que registraste. No es un comprobante fiscal.'),
      pendientes ? h('p', '', `* ${pendientes} movimiento(s) aún no se sincronizan con tu cuenta.`) : null);
    cuerpo.append(pie);

    hoja.replaceChildren(cab, cuerpo);
  }

  async function mostrar(mes) {
    const alcance = selAlcance.hidden ? 'yo' : selAlcance.value;
    const { gastos, presupuestos, hogar } = await cargar(alcance);
    llenarMeses(gastos, presupuestos, mes);
    construir(mes, gastos, presupuestos, hogar);
  }

  /* ---------- Gráficas (SVG, sin librerías) ---------- */

  const tooltip = h('div', 'tooltip-graf');
  tooltip.hidden = true;
  tooltip.setAttribute('role', 'status');

  function mostrarTooltip(evento, lineas, contenedor) {
    tooltip.replaceChildren(...lineas.map((l, i) => h(i ? 'div' : 'strong', '', l)));
    tooltip.hidden = false;
    if (tooltip.parentNode !== contenedor) contenedor.append(tooltip);
    const caja = contenedor.getBoundingClientRect();
    const x = evento.clientX - caja.left;
    const y = evento.clientY - caja.top;
    tooltip.style.left = Math.min(Math.max(x - tooltip.offsetWidth / 2, 4), caja.width - tooltip.offsetWidth - 4) + 'px';
    tooltip.style.top = Math.max(y - tooltip.offsetHeight - 14, 0) + 'px';
  }

  function nodo(etiqueta, atributos) {
    const n = document.createElementNS(SVG, etiqueta);
    Object.entries(atributos).forEach(([k, v]) => n.setAttribute(k, v));
    return n;
  }

  function escalaY(max) {
    // Paso "redondo" para las líneas guía: 100, 200, 500, 1000, 2000…
    const bruto = max / 4;
    const potencia = Math.pow(10, Math.floor(Math.log10(bruto || 1)));
    const paso = [1, 2, 2.5, 5, 10].map((f) => f * potencia).find((p) => p >= bruto) || bruto;
    return { paso, tope: Math.ceil(max / paso) * paso || paso };
  }

  // La gráfica se dibuja al ancho real de la pantalla para que el texto no se vea diminuto en el celular
  const anchoGrafica = () => Math.round(Math.min(640, Math.max(300, Math.min(window.innerWidth, 820) - 44)));

  const compacto = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', notation: 'compact', maximumFractionDigits: 1 });

  // Línea del gasto acumulado día por día + línea punteada del presupuesto
  function graficaAcumulado(mes, delMes, presupuesto, ultimoDia) {
    const dias = diasDelMes(mes);
    const porDia = new Array(dias + 1).fill(0);
    delMes.forEach((g) => { const d = Number((g.fecha || '').slice(8, 10)); if (d >= 1 && d <= dias) porDia[d] += Number(g.monto || 0); });
    const acumulado = [];
    let suma = 0;
    for (let d = 1; d <= ultimoDia; d++) { suma += porDia[d]; acumulado.push({ dia: d, suma, ese: porDia[d] }); }
    const W = anchoGrafica(), H = 220, izq = 54, der = 14, arr = 14, aba = 26;
    const { paso, tope } = escalaY(Math.max(suma, presupuesto) * 1.05);
    const x = (d) => izq + ((d - 1) / Math.max(1, dias - 1)) * (W - izq - der);
    const y = (v) => H - aba - (v / tope) * (H - arr - aba);
    const svg = nodo('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafica', role: 'img',
      'aria-label': `Gasto acumulado: ${dinero.format(suma)} al día ${ultimoDia}` + (presupuesto ? ` de un presupuesto de ${dinero.format(presupuesto)}` : '') });
    for (let v = 0; v <= tope + 0.01; v += paso) {
      svg.append(nodo('line', { x1: izq, x2: W - der, y1: y(v), y2: y(v), class: 'graf-guia' }));
      const t = nodo('text', { x: izq - 8, y: y(v) + 4, class: 'graf-eje', 'text-anchor': 'end' });
      t.textContent = compacto.format(v);
      svg.append(t);
    }
    [1, 8, 15, 22, dias].forEach((d) => {
      const t = nodo('text', { x: x(d), y: H - 8, class: 'graf-eje', 'text-anchor': 'middle' });
      t.textContent = String(d);
      svg.append(t);
    });
    if (presupuesto) {
      svg.append(nodo('line', { x1: izq, x2: W - der, y1: y(presupuesto), y2: y(presupuesto), class: 'graf-limite' }));
      const etiqueta = nodo('text', { x: W - der, y: y(presupuesto) - 6, class: 'graf-etiqueta', 'text-anchor': 'end' });
      etiqueta.textContent = 'Presupuesto ' + dinero.format(presupuesto);
      svg.append(etiqueta);
    }
    const puntos = acumulado.map((p) => `${x(p.dia).toFixed(1)},${y(p.suma).toFixed(1)}`);
    svg.append(nodo('path', { d: `M${x(1)},${y(0)} L${puntos.join(' L')} L${x(ultimoDia)},${y(0)} Z`, class: 'graf-area' }));
    svg.append(nodo('polyline', { points: puntos.join(' '), class: 'graf-linea' }));
    const ultimo = acumulado[acumulado.length - 1];
    svg.append(nodo('circle', { cx: x(ultimo.dia), cy: y(ultimo.suma), r: 5, class: 'graf-punto' }));
    // Si el valor queda pegado a la línea del presupuesto, se escribe abajo del punto para que no se encimen
    const cerca = presupuesto && Math.abs(y(ultimo.suma) - y(presupuesto)) < 22;
    const valor = nodo('text', { x: Math.min(x(ultimo.dia) + 8, W - der - 70), y: y(ultimo.suma) + (cerca ? 20 : -10), class: 'graf-etiqueta' });
    valor.textContent = dinero.format(ultimo.suma);
    svg.append(valor);

    // Capa para pasar el dedo / cursor: muestra el día
    const cruz = nodo('line', { x1: 0, x2: 0, y1: arr, y2: H - aba, class: 'graf-cruz', visibility: 'hidden' });
    svg.append(cruz);
    const caja = h('div', 'grafica-caja', svg);
    const zona = nodo('rect', { x: izq, y: 0, width: W - izq - der, height: H - aba, fill: 'transparent' });
    const mover = (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const dia = Math.min(ultimoDia, Math.max(1, Math.round(1 + ((px - izq) / (W - izq - der)) * (dias - 1))));
      const p = acumulado[dia - 1];
      cruz.setAttribute('x1', x(dia)); cruz.setAttribute('x2', x(dia)); cruz.setAttribute('visibility', 'visible');
      mostrarTooltip(e, [`${dia} de ${mesTexto(mes, { month: 'long' })}`, `Acumulado: ${dinero.format(p.suma)}`, `Ese día: ${dinero.format(p.ese)}`]
        .concat(presupuesto ? [`Quedaban: ${dinero.format(presupuesto - p.suma)}`] : []), caja);
    };
    zona.addEventListener('pointermove', mover);
    zona.addEventListener('pointerdown', mover);
    zona.addEventListener('pointerleave', () => { tooltip.hidden = true; cruz.setAttribute('visibility', 'hidden'); });
    svg.append(zona);
    return caja;
  }

  // Barras de los últimos 6 meses (el mes del reporte resaltado)
  function graficaMeses(datos, mesActual) {
    const W = anchoGrafica(), H = 200, izq = 54, der = 10, arr = 18, aba = 28;
    const max = Math.max(...datos.map((d) => Math.max(d.total, d.presupuesto)));
    const { paso, tope } = escalaY(max * 1.05);
    const y = (v) => H - aba - (v / tope) * (H - arr - aba);
    const ancho = (W - izq - der) / datos.length;
    const svg = nodo('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafica', role: 'img',
      'aria-label': 'Gasto de los últimos 6 meses: ' + datos.map((d) => `${mesTexto(d.mes, { month: 'short' })} ${dinero.format(d.total)}`).join(', ') });
    for (let v = 0; v <= tope + 0.01; v += paso) {
      svg.append(nodo('line', { x1: izq, x2: W - der, y1: y(v), y2: y(v), class: 'graf-guia' }));
      const t = nodo('text', { x: izq - 8, y: y(v) + 4, class: 'graf-eje', 'text-anchor': 'end' });
      t.textContent = compacto.format(v);
      svg.append(t);
    }
    const caja = h('div', 'grafica-caja', svg);
    datos.forEach((d, i) => {
      const bx = izq + i * ancho + ancho * 0.22;
      const bw = ancho * 0.56;
      const alto = Math.max(0, y(0) - y(d.total));
      const r = Math.min(4, bw / 2, alto);
      // Barra con las esquinas de arriba redondeadas (4 px) y la base recta
      const top = y(d.total);
      const ruta = alto > 0
        ? `M${bx},${y(0)} V${top + r} Q${bx},${top} ${bx + r},${top} H${bx + bw - r} Q${bx + bw},${top} ${bx + bw},${top + r} V${y(0)} Z`
        : '';
      if (ruta) svg.append(nodo('path', { d: ruta, class: 'graf-barra' + (d.mes === mesActual ? ' actual' : '') }));
      if (d.presupuesto) svg.append(nodo('line', { x1: bx - 4, x2: bx + bw + 4, y1: y(d.presupuesto), y2: y(d.presupuesto), class: 'graf-limite' }));
      const etiqueta = nodo('text', { x: bx + bw / 2, y: H - 9, class: 'graf-eje' + (d.mes === mesActual ? ' fuerte' : ''), 'text-anchor': 'middle' });
      etiqueta.textContent = capital(mesTexto(d.mes, { month: 'short' }).replace('.', ''));
      svg.append(etiqueta);
      if (d.mes === mesActual && d.total > 0) {
        const valor = nodo('text', { x: bx + bw / 2, y: top - 6, class: 'graf-etiqueta', 'text-anchor': 'middle' });
        valor.textContent = compacto.format(d.total);
        svg.append(valor);
      }
      const zona = nodo('rect', { x: izq + i * ancho, y: arr, width: ancho, height: H - arr - aba, fill: 'transparent' });
      const mover = (e) => mostrarTooltip(e, [capital(mesTexto(d.mes)), `Gastado: ${dinero.format(d.total)}`]
        .concat(d.presupuesto ? [`Presupuesto: ${dinero.format(d.presupuesto)}`] : []), caja);
      zona.addEventListener('pointermove', mover);
      zona.addEventListener('pointerdown', mover);
      zona.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      svg.append(zona);
    });
    const leyenda = h('p', 'graf-leyenda', h('span', 'muestra-barra'), 'Gastado', h('span', 'muestra-limite'), 'Presupuesto');
    caja.append(leyenda);
    return caja;
  }

  /* ---------- Exportar CSV (Excel / Google Sheets) ---------- */

  function csv(gastos) {
    const celda = (v) => {
      const t = String(v ?? '');
      return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    const filas = [['Fecha', 'Producto', 'Categoría', 'Tienda', 'Monto', 'Quién']];
    [...gastos].sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''))
      .forEach((g) => filas.push([g.fecha, g.descripcion, g.categoria, g.tienda, Number(g.monto || 0).toFixed(2), g.quien || '']));
    if (!gastos.some((g) => g.quien)) filas.forEach((f) => f.pop());
    // BOM para que Excel respete los acentos
    return '\ufeff' + filas.map((f) => f.map(celda).join(',')).join('\r\n');
  }

  function descargarCSV(gastos, nombre) {
    const url = URL.createObjectURL(new Blob([csv(gastos)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /* ---------- Compartir (Web Share API) ---------- */

  function resumenTexto() {
    const a = actual;
    const lineas = [`Estado de cuenta TicketeoMex — ${capital(mesTexto(a.mes))}`, a.alcance === 'hogar' ? `Hogar: ${a.titular}` : `Titular: ${a.titular}`, ''];
    lineas.push(`Total gastado: ${dinero.format(a.total)} en ${a.delMes.length} compra(s)`);
    if (a.presupuesto) {
      const saldo = a.presupuesto - a.total;
      lineas.push(`Presupuesto: ${dinero.format(a.presupuesto)}`);
      lineas.push(saldo < 0 ? `Se pasó por: ${dinero.format(-saldo)}` : `Saldo: ${dinero.format(saldo)}`);
    }
    const porCat = {};
    a.delMes.forEach((g) => { porCat[g.categoria || 'Otros'] = (porCat[g.categoria || 'Otros'] || 0) + Number(g.monto || 0); });
    const top = Object.entries(porCat).sort((x, y) => y[1] - x[1]).slice(0, 3);
    if (top.length) lineas.push('', 'En qué se fue más:', ...top.map(([c, m]) => `• ${c}: ${dinero.format(m)}`));
    return lineas.join('\n');
  }

  async function compartir() {
    if (!actual) return;
    const texto = resumenTexto();
    const nombre = `estado-de-cuenta-${actual.mes}.csv`;
    try {
      if (navigator.share) {
        const archivo = typeof File === 'function' ? new File([csv(actual.delMes)], nombre, { type: 'text/csv' }) : null;
        if (archivo && navigator.canShare && navigator.canShare({ files: [archivo] }) && actual.delMes.length) {
          await navigator.share({ title: 'Estado de cuenta', text: texto, files: [archivo] });
        } else {
          await navigator.share({ title: 'Estado de cuenta', text: texto });
        }
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return; // la persona canceló
    }
    // Sin Web Share (computadora): abre WhatsApp Web con el resumen
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  }

  /* ---------- Abrir / cerrar ---------- */

  async function abrir(mes, opciones = {}) {
    if (!selAlcance.hidden) selAlcance.value = opciones.alcance === 'hogar' ? 'hogar' : 'yo';
    await mostrar(mes || hoyISO().slice(0, 7));
    if (!abierto) {
      abierto = true;
      app.hidden = true;
      vista.hidden = false;
      document.body.classList.add('viendo-reporte');
      history.pushState({ reporte: true }, '', '#estado-de-cuenta');
    }
    window.scrollTo(0, 0);
  }

  function cerrarVista() {
    abierto = false;
    vista.hidden = true;
    app.hidden = false;
    document.body.classList.remove('viendo-reporte');
  }

  // Botón "atrás" del celular cierra el estado de cuenta
  window.addEventListener('popstate', () => { if (abierto) cerrarVista(); });

  $('#btn-cerrar-reporte').addEventListener('click', () => {
    if (history.state && history.state.reporte) history.back();
    else cerrarVista();
  });
  $('#btn-imprimir').addEventListener('click', () => window.print());
  selMes.addEventListener('change', () => mostrar(selMes.value));
  selAlcance.addEventListener('change', () => mostrar(selMes.value));
  $('#btn-compartir').addEventListener('click', compartir);
  $('#btn-csv').addEventListener('click', () => {
    if (!actual || !actual.delMes.length) return;
    descargarCSV(actual.delMes, `estado-de-cuenta-${actual.alcance === 'hogar' ? 'hogar-' : ''}${actual.mes}.csv`);
  });

  global.DespensaReporte = { abrir, descargarCSV, csv };
})(window);
