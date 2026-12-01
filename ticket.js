/*
 * ticket.js — Lee un ticket de compra con la cámara (OCR) y lo desglosa por artículo.
 *
 * - El reconocimiento de texto usa Tesseract.js (corre en el mismo celular, sin servicios de pago).
 *   La primera vez descarga el motor y el idioma español (unos MB); después quedan guardados.
 * - `analizar(texto)` convierte el texto leído en:
 *     { tienda, fecha, total, subtotal, articulos: [{ nombre, cantidad, precio, categoria }] }
 *   `precio` es el importe del renglón (cantidad × precio unitario).
 */
(function (global) {
  'use strict';

  const URL_TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

  /* =================== Utilidades de texto =================== */

  const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

  // Corrige errores típicos del OCR dentro de números: 55.0O → 55.00, S5.00 → 55.00, 1O.5O → 10.50
  function arreglarNumeros(linea) {
    return linea
      .replace(/(\d)\s*([.,])\s+(\d{2})\b/g, '$1$2$3')            // "55. 00" → "55.00"
      .replace(/\S+/g, (tok) => {
        if (!/\d/.test(tok) || !/[.,]/.test(tok)) return tok;
        const alnum = tok.replace(/[^A-Za-z0-9]/g, '');
        const digitos = (alnum.match(/\d/g) || []).length;
        if (digitos / alnum.length < 0.6) return tok;
        // Solo corrige letras que estén entre dígitos o junto al separador decimal
        return tok.replace(/[OoDQIl|SB](?=[\d.,]|$)|(?<=[\d.,])[OoDQIl|SB]/g, (c) =>
          ({ O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', '|': '1', S: '5', B: '8' })[c]);
      });
  }

  function normalizar(linea) {
    return arreglarNumeros(sinAcentos(linea).toUpperCase()).replace(/\t/g, '  ').trim();
  }

  const letras = (s) => (s.match(/[A-ZÑ]/g) || []).length;

  function aNumero(texto) {
    const limpio = texto.replace(/\s/g, '');
    const m = limpio.match(/^(.*)[.,](\d{2})$/);
    if (!m) return NaN;
    return Number(m[1].replace(/[.,]/g, '') + '.' + m[2]);
  }

  // Importe al final de la línea: "55.00", "$ 1,234.50", "55,00 A", "12.00-"
  // (al final puede venir la letra del impuesto: "A", "F", "G"… a veces mal leída como ":F" o "6")
  const RE_IMPORTE = /(-)?\s?\$?\s?(\d{1,3}(?:,\d{3})+[.,]\d{2}|\d+[.,]\d{2})(-)?(?:\s?[:;'"]?\s?[A-Z*#]{1,2}|\s[0-9])?\s*$/;

  function extraerImporte(linea) {
    const m = linea.match(RE_IMPORTE);
    if (m) {
      const valor = aNumero(m[2]);
      if (!Number.isFinite(valor) || valor > 100000) return null;
      return { valor: m[1] || m[3] ? -valor : valor, resto: linea.slice(0, m.index).trim() };
    }
    // El OCR a veces lee "31.50" como "31:50"
    const dosPuntos = linea.match(/(\d+):(\d{2})\s?(?:[A-Z*#]{1,2})?\s*$/);
    if (dosPuntos && /[A-ZÑ]{3}/.test(linea.slice(0, dosPuntos.index)) && !/\bHORA\b/.test(linea)) {
      return { valor: Number(dosPuntos[1] + '.' + dosPuntos[2]), resto: linea.slice(0, dosPuntos.index).trim(), dudoso: true };
    }
    // ...o se come el punto: "112.35" → "11235" (solo si está separado del nombre por un hueco)
    const sinPunto = linea.match(/\s{2,}\$?\s?(\d{3,5})\s?(?:[A-Z*#]{1,2})?\s*$/);
    if (sinPunto && /[A-ZÑ]{3}/.test(linea.slice(0, sinPunto.index))) {
      return { valor: Number(sinPunto[1]) / 100, resto: linea.slice(0, sinPunto.index).trim(), dudoso: true, digitos: sinPunto[1] };
    }
    return null;
  }

  // "2 X 27.50", "2 @ 27.50", "1.235 KG X 32.00", "3 PZA * 10.00"
  const RE_CANTIDAD = /(\d+(?:[.,]\d{1,3})?)\s*(?:PZAS?|PZS?|PIEZAS?|KGS?|K|LTS?|L|GRS?|G|UNI?D?S?|U)?\s*[.,]?\s*[X@*]\s*\$?\s*(\d+[.,]\d{2})/;
  // Línea que solo tiene cantidad, sin precio unitario: "2 X" (el precio unitario es el importe)
  const RE_SOLO_CANTIDAD = /^(\d+(?:[.,]\d{1,3})?)\s*(?:PZAS?|PZS?|PIEZAS?|KGS?|K|LTS?|L|GRS?|G|UNI?D?S?|U)?\s*[.,]?\s*[X@*]$/;

  const RE_TOTAL = /\bTOTAL\b/;
  // Encabezado de columnas ("CANT SKU ARTICULO PRECIO NORMAL PRECIO PROMOCION TOTAL"): no es el total
  const RE_ENCABEZADO = /\b(PRECIO|PROMOCION|NORMAL|ARTICULOS?|CANT|SKU|DESCRIPCION|UNITARIO|P\.?\s?UNIT|CODIGO)\b/;
  const RE_SUBTOTAL = /\bSUB\s?-?\s?TOTAL\b/;
  const RE_NO_ES_TOTAL = /\b(ARTICULOS|ARTS?|PRODUCTOS|PIEZAS|AHORRO|DESCUENTOS?|PUNTOS)\b/;
  // Renglones de pago al final del ticket: sirven para comprobar el total (pagado − cambio = total)
  const RE_PAGO = /\b(EFECTIVO|EFVO|TARJETA|T\.?D\.?D|T\.?D\.?C|DEBITO|CREDITO|VISA|MASTER\s?CARD|AMEX|VALES?|PAGO|PAGADO|RECIBIDO|SU PAGO)\b/;
  const RE_CAMBIO = /\b(CAMBIO|SU CAMBIO|VUELTO)\b/;
  const RE_IVA = /\b(I\.?V\.?A|IMPUESTOS?|IEPS)\b/;
  const RE_DESCUENTO = /\b(DESC(?:UENTO|TO)?S?|AHORRO|PROMO(?:CION)?|REBAJA|CUPON|BONIFICACION|DSCTO)\b/;
  const RE_NO_ARTICULO = new RegExp('\\b(' + [
    'IVA', 'I\\.V\\.A', 'IEPS', 'CAMBIO', 'EFECTIVO', 'PAGO', 'PAGA', 'PAGADO', 'PAGAR', 'TARJETA', 'VISA',
    'MASTER\\s?CARD', 'AMEX', 'DEBITO', 'CREDITO', 'REDONDEO', 'PROPINA', 'SALDO', 'PUNTOS', 'MONEDERO',
    'RECIBIDO', 'FOLIO', 'TRANSACCION', 'AUTORIZACION', 'AUT', 'REFERENCIA', 'AFILIACION', 'RFC', 'TEL',
    'TELEFONO', 'GRACIAS', 'DEVOLUCION', 'FACTURA', 'FACTURACION', 'VUELTO', 'IMPORTE', 'TOTAL', 'ARTICULOS',
    'BASE', 'IMPUESTO', 'IMPUESTOS', 'TASA', 'CAJERO', 'TICKET', 'NUM', 'NO\\. DE', 'PESOS', 'M\\.N'
  ].join('|') + ')\\b');

  const MESES = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12 };

  function fechaISO(d, m, a) {
    d = Number(d); m = Number(m); a = Number(a);
    if (a < 100) a += 2000;
    if (!(a >= 2000 && a <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const f = new Date(Date.UTC(a, m - 1, d));
    if (f.getUTCMonth() !== m - 1) return null;
    return f.toISOString().slice(0, 10);
  }

  function buscarFecha(linea) {
    let m = linea.match(/\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/);
    if (m) return fechaISO(m[3], m[2], m[1]);
    m = linea.match(/\b(\d{1,2})\s?[\/\-. ]\s?(ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEPT?|SET|OCT|NOV|DIC)[A-Z]*\.?\s?[\/\-. ]\s?(\d{2,4})\b/);
    if (m) return fechaISO(m[1], MESES[m[2].slice(0, 3)], m[3]);
    m = linea.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})\b/);
    if (m) return fechaISO(m[1], m[2], m[3]); // formato mexicano: día/mes/año
    return null;
  }

  const TIENDAS = [
    ['BODEGA AURRERA', 'Bodega Aurrera'], ['AURRERA', 'Bodega Aurrera'], ['WAL\\s?-?MART', 'Walmart'],
    ['SAM\'?S', 'Sam\'s Club'], ['SORIANA', 'Soriana'], ['H\\s?-?E\\s?-?B', 'HEB'], ['OXXO', 'OXXO'],
    ['CHEDRAUI', 'Chedraui'], ['LA COMER', 'La Comer'], ['CITY MARKET', 'City Market'], ['FRESKO', 'Fresko'],
    ['SUPERAMA', 'Superama'], ['COSTCO', 'Costco'], ['7\\s?-?ELEVEN', '7-Eleven'], ['CIRCLE K', 'Circle K'],
    ['KIOSKO', 'Kiosko'], ['CASA LEY', 'Casa Ley'], ['CALIMAX', 'Calimax'], ['ALSUPER', 'Alsuper'],
    ['MERCO', 'Merco'], ['SMART', 'Smart'], ['NETO', 'Tiendas Neto'], ['TIENDAS 3B|\\b3B\\b', 'Tiendas 3B'],
    ['FARMACIAS? GUADALAJARA', 'Farmacias Guadalajara'], ['BENAVIDES', 'Farmacias Benavides'],
    ['SIMILARES', 'Farmacias Similares'], ['DEL AHORRO', 'Farmacias del Ahorro'], ['MI TIENDITA', 'Mi Tiendita'],
    ['DOLLAR', 'Dollar City'], ['SUPER\\s?CENTER', 'Walmart']
  ];

  function buscarTienda(lineas) {
    const texto = lineas.join(' \n ');
    for (const [patron, nombre] of TIENDAS) {
      if (new RegExp('\\b(?:' + patron + ')\\b').test(texto)) return nombre;
    }
    // Si no es una cadena conocida: la primera línea con letras del encabezado
    for (const l of lineas.slice(0, 4)) {
      if (letras(l) >= 4 && !/\d{3,}/.test(l) && !RE_NO_ARTICULO.test(l)) return titulo(l);
    }
    return '';
  }

  function titulo(s) {
    return s.toLowerCase().split(' ').map((p) => (/^[a-zñ]/.test(p) ? p.charAt(0).toUpperCase() + p.slice(1) : p.toUpperCase())).join(' ');
  }

  function limpiarNombre(s) {
    return s
      .replace(/\b\d{5,}\b/g, ' ')                  // códigos de barras / SKU
      .replace(/^\s*\d{1,4}\s+(?=[A-ZÑ]{2})/, '')   // número de renglón al inicio
      .replace(/[^A-ZÑ0-9%.\/\- ]/g, ' ')
      .replace(/\s[.\-\/]+(?=\s|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.\-\/]+|[\s.\-\/]+$/g, '')
      .trim();
  }

  /* =================== Categorías por palabras clave =================== */

  const CATEGORIAS = [
    ['Abarrotes', ['HUEVO', 'ACEITE', 'ARROZ', 'FRIJOL', 'AZUCAR', 'HARINA', 'TORTILLA', 'PAN ', 'SOPA', 'PASTA ', 'ATUN', 'CAFE', 'GALLETA', 'CEREAL', 'AVENA', 'SAL ', 'MAYONESA', 'CATSUP', 'KETCHUP', 'MASECA', 'LENTEJA', 'CONSOME', 'CHOCOLATE', 'NESCAFE', 'BIMBO', 'TOSTADA', 'PURE ', 'SARDINA']],
    ['Higiene', ['PAPEL HIG', 'HIGIENICO', 'SHAMPOO', 'CHAMPU', 'ACONDICIONADOR', 'PASTA DENT', 'CREMA DENT', 'COLGATE', 'DESODORANTE', 'TOALLA FEM', 'TOALLAS FEM', 'PANAL', 'KLEENEX', 'PANUELO', 'RASTRILLO', 'GILLETTE', 'CEPILLO DENT', 'HEAD', 'PANTENE', 'DOVE', 'REXONA', 'PETALO', 'REGIO', 'SUAVEL', 'KOTEX', 'SABA', 'HUGGIES', 'JABON TOC', 'PALMOLIVE', 'ESCUDO', 'TALCO', 'HILO DENTAL']],
    ['Limpieza', ['DETERGENTE', 'CLORO', 'CLORALEX', 'FABULOSO', 'PINOL', 'SUAVITEL', 'DOWNY', 'ARIEL', 'PERSIL', 'FOCA', 'ROMA', 'ZOTE', 'SALVO', 'AXION', 'ESPONJA', 'FIBRA', 'ESCOBA', 'TRAPEADOR', 'BOLSA BAS', 'BOLSAS BAS', 'DESINFECT', 'LYSOL', 'CIF', 'AJAX', 'MAS COLOR', 'VEL ROSITA', 'JABON', 'LIMPIADOR', 'SERVILLETA', 'INSECTICIDA', 'RAID']],
    ['Lácteos', ['LECHE', 'LCH', 'YOGU', 'YOGH', 'QUESO', 'CREMA', 'MANTEQUILLA', 'MARGARINA', 'LALA', 'ALPURA', 'DANONE', 'YAKULT', 'JOCOQUE', 'REQUESON', 'SANTA CLARA', 'NUTRI LECHE', 'NUTRILECHE', 'PANELA', 'OAXACA', 'CHIHUAHUA', 'MANCHEGO']],
    ['Carnes', ['POLLO', 'PECHUGA', 'PIERNA', 'MUSLO', 'ALITA', 'RES', 'CARNE', 'MOLIDA', 'BISTEC', 'BISTECK', 'CERDO', 'CHULETA', 'JAMON', 'SALCHICHA', 'CHORIZO', 'TOCINO', 'PESCADO', 'FILETE', 'MILANESA', 'ARRACHERA', 'FAJITA', 'COSTILLA', 'CAMARON', 'SALMON', 'TILAPIA', 'PAVO', 'MORTADELA', 'SALAMI', 'FUD', 'SAN RAFAEL', 'NUGGET', 'BONELESS', 'ALITAS', 'HAMBURGUESA']],
    ['Frutas y verduras', ['JITOMATE', 'TOMATE', 'CEBOLLA', 'CHILE SERR', 'CHILE JAL', 'CHILE POB', 'PAPA BLANCA', 'PAPA ', 'AGUACATE', 'LIMON', 'PLATANO', 'MANZANA', 'NARANJA', 'ZANAHORIA', 'LECHUGA', 'PEPINO', 'CILANTRO', 'AJO', 'FRUTA', 'VERDURA', 'FRESA', 'UVA', 'PINA', 'SANDIA', 'MELON', 'CALABAZA', 'BROCOLI', 'NOPAL', 'ELOTE', 'MANGO', 'PAPAYA', 'PERA', 'GUAYABA', 'ESPINACA', 'APIO', 'CHAYOTE', 'EJOTE', 'COLIFLOR', 'PEREJIL', 'TOMATILLO', 'KIWI', 'DURAZNO']],
    ['Bebidas', ['REFRESCO', 'REF ', 'COCA', 'PEPSI', 'AGUA', 'JUGO', 'NECTAR', 'CERVEZA', 'CERV', 'SPRITE', 'FANTA', 'BEBIDA', 'GATORADE', 'POWERADE', 'ELECTROLIT', 'BOING', 'JUMEX', 'VINO', 'TEQUILA', 'GARRAFON', 'SQUIRT', 'MANZANITA', 'DEL VALLE', 'PENAFIEL', 'CIEL', 'BONAFONT', 'EPURA', 'TOPO CHICO', 'SIDRAL', 'MUNDET', 'RED BULL', 'MONSTER', 'CORONA', 'MODELO', 'TECATE', 'INDIO', 'XX ', 'CARTA BLANCA', 'BOHEMIA', 'VICTORIA', 'HEINEKEN']]
  ];

  function adivinarCategoria(nombre) {
    const n = ' ' + sinAcentos(nombre).toUpperCase() + ' ';
    for (const [categoria, claves] of CATEGORIAS) {
      if (claves.some((k) => n.includes(' ' + k))) return categoria;
    }
    return 'Abarrotes';
  }

  /* =================== Corrección con el total =================== */

  // Si la suma no cuadra con el total, prueba quitar un dígito a los precios dudosos
  // ("22250" quizá era "22.50": el punto se leyó como "2").
  function corregirConTotal(articulos, total) {
    if (total === null) return;
    const suma = () => articulos.reduce((s, a) => s + a.precio, 0);
    if (Math.abs(suma() - total) < 0.02) {
      articulos.forEach((a) => { if (a.revisar && !a.nota) a.revisar = false; });
      return;
    }
    for (const a of articulos.filter((x) => x.digitos)) {
      const d = a.digitos;
      for (let i = 0; i < d.length - 2; i++) {
        const alterno = Number(d.slice(0, i) + d.slice(i + 1)) / 100;
        if (Math.abs(suma() - a.precio + alterno - total) < 0.02) {
          a.precio = alterno;
          articulos.forEach((x) => { if (x.revisar && !x.nota) x.revisar = false; });
          return;
        }
      }
    }
  }

  /* =================== Comprobación del total =================== */

  // Dígitos que el OCR suele confundir entre sí (3↔9↔8, 5↔6, 1↔7…)
  const PARECIDOS = {
    0: '869', 1: '74', 2: '7', 3: '985', 4: '19', 5: '63', 6: '580', 7: '12', 8: '3069', 9: '3804'
  };
  const iguales = (a, b) => Math.abs(a - b) < 0.02;
  const redondear = (n) => Math.round(n * 100) / 100;

  // Cambia uno o dos dígitos por otros parecidos (primero las de un solo cambio)
  function variantesOCR(valor) {
    const cambiar = (texto) => {
      const lista = [];
      for (let i = 0; i < texto.length; i++) {
        for (const alterno of PARECIDOS[texto[i]] || '') lista.push(texto.slice(0, i) + alterno + texto.slice(i + 1));
      }
      return lista;
    };
    const uno = cambiar(valor.toFixed(2));
    const dos = uno.flatMap(cambiar);
    return [...uno, ...dos].map(Number).filter((v) => v > 0);
  }

  // El total leído se confirma si otra parte del ticket dice lo mismo. Si nada lo confirma y no
  // cuadra con los artículos, se busca otro valor que sí cuadre: otro renglón de total, lo pagado
  // menos el cambio, o el mismo total con uno o dos dígitos mal leídos (95.00 → 35.00).
  // En la revisión se muestra lo que decía la foto para que la persona elija.
  function comprobarTotal({ total, candidatos, subtotal, iva, pagado, cambio }, articulos) {
    if (total === null || !articulos.length) return { total, ajustado: false };
    const suma = redondear(articulos.reduce((s, a) => s + a.precio, 0));
    if (iguales(suma, total)) return { total, ajustado: false };

    const pagoNeto = pagado !== null && cambio !== null && pagado > cambio ? redondear(pagado - cambio) : null;
    const confirmaciones = [
      ...candidatos.slice(1),
      pagoNeto,
      pagado !== null && cambio === null ? pagado : null,
      subtotal !== null && iva !== null ? redondear(subtotal + iva) : null
    ].filter((v) => v !== null);
    if (confirmaciones.some((v) => iguales(v, total))) return { total, ajustado: false };

    const otro = confirmaciones.find((v) => iguales(v, suma)) ?? (subtotal !== null && iva === null && iguales(subtotal, suma) ? subtotal : undefined);
    if (otro !== undefined) return { total: otro, ajustado: true, motivo: iguales(otro, pagoNeto ?? -1) || iguales(otro, pagado ?? -1) ? 'pago' : 'articulos' };

    const variante = variantesOCR(total).find((v) => iguales(v, suma));
    if (variante !== undefined) return { total: variante, ajustado: true, motivo: 'articulos' };

    // Dos fuentes independientes coinciden entre sí pero no con el total leído
    if (pagoNeto !== null && subtotal !== null && iguales(pagoNeto, subtotal)) return { total: pagoNeto, ajustado: true, motivo: 'pago' };
    return { total, ajustado: false };
  }

  /* =================== Análisis del texto =================== */

  function analizar(textoOriginal) {
    const crudas = String(textoOriginal || '').split(/\r?\n/);
    const lineas = crudas.map(normalizar).filter(Boolean);

    const articulos = [];
    let total = null;
    let subtotal = null;
    const candidatos = [];   // todos los renglones "TOTAL" con importe, en orden
    let iva = null;
    let pagado = null;
    let cambio = null;
    let fecha = null;
    let pendiente = null;   // nombre de artículo en una línea sin precio (el precio viene abajo)
    let fin = false;        // ya pasamos SUBTOTAL / TOTAL
    let esperandoTotal = false;

    for (const lineaOriginal of lineas) {
      const fechaLinea = buscarFecha(lineaOriginal);
      if (!fecha) fecha = fechaLinea;
      if (fechaLinea) { pendiente = null; continue; }
      const imp = extraerImporte(lineaOriginal);
      const linea = lineaOriginal.replace(/\s+/g, ' ');

      if (esperandoTotal) {
        esperandoTotal = false;
        if (imp && !/[A-ZÑ]{3}/.test(imp.resto)) { total = Math.abs(imp.valor); candidatos.push(total); continue; }
      }

      // ---- Totales
      if (RE_SUBTOTAL.test(linea)) {
        if (imp && subtotal === null) subtotal = Math.abs(imp.valor);
        fin = true;
        continue;
      }
      if (RE_TOTAL.test(linea) && !imp && RE_ENCABEZADO.test(linea)) continue;
      if (RE_TOTAL.test(linea) && !RE_NO_ES_TOTAL.test(linea)) {
        if (imp) candidatos.push(Math.abs(imp.valor));
        if (total === null) {
          if (imp) total = Math.abs(imp.valor);
          else esperandoTotal = true;
        }
        fin = true;
        continue;
      }
      if (fin) {
        if (imp && !imp.dudoso) {
          if (RE_CAMBIO.test(linea)) { if (cambio === null) cambio = Math.abs(imp.valor); }
          else if (RE_PAGO.test(linea)) { if (pagado === null) pagado = Math.abs(imp.valor); }
          else if (RE_IVA.test(linea)) iva = (iva || 0) + Math.abs(imp.valor);
        }
        continue;
      }

      if (!imp) {
        // Línea sin precio: puede ser el nombre de un artículo cuyo precio viene en la siguiente
        if (letras(linea) >= 3 && !RE_NO_ARTICULO.test(linea) && !buscarFecha(linea)) {
          pendiente = limpiarNombre(linea) || null;
        }
        continue;
      }

      // ---- Descuentos: se restan al artículo anterior
      if (RE_DESCUENTO.test(linea) || imp.valor < 0) {
        const ultimo = articulos[articulos.length - 1];
        if (ultimo && Math.abs(imp.valor) < ultimo.precio) {
          ultimo.precio = Math.round((ultimo.precio - Math.abs(imp.valor)) * 100) / 100;
          ultimo.revisar = true;
          ultimo.nota = 'Se restó un descuento de $' + Math.abs(imp.valor).toFixed(2);
        }
        continue;
      }
      if (RE_NO_ARTICULO.test(linea)) { pendiente = null; continue; }

      let resto = imp.resto;
      let precio = imp.valor;
      let cantidad = 1;
      let cantidadLeida = false;

      // "1 155 BEBIDA AMPER SABOR" → cantidad + SKU + artículo (formato Soriana y otros)
      const cantSku = resto.match(/^(\d{1,3}(?:[.,]\d{1,3})?)\s+\d{2,6}\s+(?=[A-ZÑ]{2})/);
      if (cantSku) {
        cantidad = Number(cantSku[1].replace(',', '.')) || 1;
        cantidadLeida = true;
        resto = resto.slice(cantSku[0].length);
      }

      // Columna(s) de precio unitario / precio normal antes del importe: "... 37.90   75.80"
      let unitario = null;
      for (let i = 0; i < 2; i++) {
        const otro = resto.match(/\s\$?(\d{1,3}(?:,\d{3})+[.,]\d{2}|\d+[.,]\d{2})\s*$/);
        if (!otro || !/[A-ZÑ]{3}/.test(resto.slice(0, otro.index))) break;
        unitario = aNumero(otro[1]);
        resto = resto.slice(0, otro.index).trim();
      }
      if (unitario && !cantidadLeida && unitario > 0) {
        const c = precio / unitario;
        if (c > 1.01 && Math.abs(c - Math.round(c)) < 0.02) cantidad = Math.round(c);
        else if (c < 0.99 && c > 0) cantidad = Math.round(c * 1000) / 1000;   // productos a granel
      }

      // "2 X" + importe = precio unitario
      const soloCant = resto.match(RE_SOLO_CANTIDAD);
      if (soloCant) {
        cantidad = Number(soloCant[1].replace(',', '.'));
        const importe = Math.round(cantidad * precio * 100) / 100;
        const ultimo = articulos[articulos.length - 1];
        if (pendiente) {
          articulos.push({ nombre: pendiente, cantidad, precio: importe });
          pendiente = null;
        } else if (ultimo && Math.abs(ultimo.precio - importe) < 0.06) {
          ultimo.cantidad = cantidad; // detalle de cantidad del artículo de arriba
        }
        continue;
      }

      // "2 X 27.50" dentro de la línea
      const cant = resto.match(RE_CANTIDAD);
      if (cant) {
        cantidad = Number(cant[1].replace(',', '.'));
        resto = (resto.slice(0, cant.index) + ' ' + resto.slice(cant.index + cant[0].length)).trim();
      } else {
        // Cantidad al inicio: "2 LECHE LALA 1L"
        const inicio = cantidadLeida ? null : resto.match(/^(\d{1,2})\s+(?!(?:KG|KGS|G|GR|GRS|L|LT|LTS|ML|PZ|PZA|PZAS)\b)(?=[A-ZÑ]{2})/);
        if (inicio && Number(inicio[1]) > 1 && Number(inicio[1]) <= 50) {
          cantidad = Number(inicio[1]);
          resto = resto.slice(inicio[0].length);
        }
      }

      let nombre = limpiarNombre(resto);
      if (!/[A-ZÑ]{3}/.test(nombre)) {
        const cantInicio = imp.resto.match(/^(\d+(?:[.,]\d{1,3})?)\s*(?:PZAS?|PZS?|KGS?|K|LTS?|L|GRS?|G)?\s*[.,]?\s*[X@*]/);
        if (cantInicio && !cant) cantidad = Number(cantInicio[1].replace(',', '.'));
        if (pendiente) {
          nombre = pendiente;
        } else {
          // Solo cantidad × precio sin nombre: es el detalle del artículo anterior
          const ultimo = articulos[articulos.length - 1];
          if (cant && ultimo && Math.abs(ultimo.precio - precio) < 0.06) ultimo.cantidad = cantidad;
          continue;
        }
      }
      pendiente = null;
      if (precio <= 0) continue;
      articulos.push({ nombre, cantidad, precio, revisar: Boolean(imp.dudoso), digitos: imp.digitos });
    }

    if (total === null && subtotal !== null) total = subtotal;
    if (total === null && pagado !== null && cambio !== null && pagado > cambio) total = redondear(pagado - cambio);
    corregirConTotal(articulos, total);
    const totalLeido = total;
    const revisado = comprobarTotal({ total, candidatos, subtotal, iva, pagado, cambio }, articulos);
    total = revisado.total;
    if (revisado.ajustado) articulos.forEach((a) => { if (a.revisar && !a.nota) a.revisar = false; });

    const resultado = articulos.map((a) => ({
      nombre: titulo(a.nombre),
      cantidad: Number.isInteger(a.cantidad) ? a.cantidad : Math.round(a.cantidad * 1000) / 1000,
      precio: Math.round(a.precio * 100) / 100,
      categoria: adivinarCategoria(a.nombre),
      revisar: Boolean(a.revisar),
      nota: a.nota || (a.revisar ? 'Revisa este precio' : '')
    }));

    return {
      tienda: buscarTienda(lineas),
      fecha,
      total,
      totalLeido: revisado.ajustado ? totalLeido : null, // si se corrigió, lo que decía la foto
      totalMotivo: revisado.ajustado ? revisado.motivo : null,
      subtotal,
      articulos: resultado,
      texto: String(textoOriginal || '')
    };
  }

  /* =================== OCR con Tesseract.js =================== */

  let promesaScript = null;
  let promesaWorker = null;
  let alProgreso = null;

  function cargarScript() {
    if (global.Tesseract) return Promise.resolve();
    promesaScript ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = URL_TESSERACT;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        promesaScript = null;
        s.remove();
        reject(new Error('No se pudo descargar el lector de tickets. La primera vez necesitas internet.'));
      };
      document.head.append(s);
    });
    return promesaScript;
  }

  const ETAPAS = {
    'loading tesseract core': 'Preparando el lector',
    'initializing tesseract': 'Preparando el lector',
    'loading language traineddata': 'Descargando idioma español',
    'initializing api': 'Preparando el lector',
    'recognizing text': 'Leyendo el ticket'
  };

  async function obtenerWorker() {
    await cargarScript();
    promesaWorker ||= global.Tesseract.createWorker('spa', 1, {
      logger: (m) => {
        if (alProgreso && ETAPAS[m.status]) alProgreso(ETAPAS[m.status], m.progress || 0);
      }
    }).then(async (worker) => {
      await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return worker;
    }).catch((e) => {
      promesaWorker = null;
      throw new Error('No se pudo preparar el lector de tickets. Revisa tu conexión e intenta de nuevo.');
    });
    return promesaWorker;
  }

  // Escala de grises + más contraste: mejora mucho la lectura de tickets térmicos.
  function prepararImagen(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, 1800 / img.naturalWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * escala);
        canvas.height = Math.round(img.naturalHeight * escala);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const datos = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const p = datos.data;
        const hist = new Uint32Array(256);
        for (let i = 0; i < p.length; i += 4) {
          const y = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0;
          p[i] = y;
          hist[y]++;
        }
        const n = p.length / 4;
        let bajo = 0, alto = 255, acum = 0;
        for (let v = 0; v < 256; v++) { acum += hist[v]; if (acum > n * 0.02) { bajo = v; break; } }
        acum = 0;
        for (let v = 255; v >= 0; v--) { acum += hist[v]; if (acum > n * 0.10) { alto = v; break; } }
        const rango = Math.max(1, alto - bajo);
        for (let i = 0; i < p.length; i += 4) {
          const y = Math.max(0, Math.min(255, ((p[i] - bajo) * 255) / rango));
          p[i] = p[i + 1] = p[i + 2] = y;
        }
        ctx.putImageData(datos, 0, 0);
        resolve(canvas);
      };
      img.onerror = () => reject(new Error('No se pudo leer la imagen del ticket.'));
      img.src = dataUrl;
    });
  }

  // Lee el ticket y devuelve el análisis. `progreso(etapa, 0..1)` es opcional.
  async function leer(dataUrl, progreso) {
    alProgreso = progreso || null;
    const worker = await obtenerWorker();
    const imagen = await prepararImagen(dataUrl);
    if (progreso) progreso('Leyendo el ticket', 0);
    const { data } = await worker.recognize(imagen);
    alProgreso = null;
    return analizar(data.text);
  }

  const api = { leer, analizar, adivinarCategoria };
  global.DespensaTicket = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
