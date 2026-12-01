# TicketeoMex · Control de gastos del súper

PWA instalable para registrar los gastos del súper desde el celular. Funciona **con y sin internet**, **lee el ticket con la cámara** y lo desglosa por artículo, lleva tu **presupuesto del mes** (cuánto te queda) y genera un **estado de cuenta mensual**. Cada persona tiene **su propia cuenta** y los datos se **sincronizan** en formato JSON con la nube de Netlify.

## Estructura del repositorio

```
├── netlify.toml               ← configuración de Netlify (publicación, funciones, redirecciones, headers)
├── package.json               ← dependencia @netlify/blobs
├── netlify/functions/
│   └── sync.mjs               ← API: cuentas (/api/auth/*), gastos y presupuestos de cada usuario (/api/sync), soporte y admin
├── index.html                 ← app + pantalla de inicio de sesión
├── offline.html               ← página de respaldo sin conexión
├── manifest.json              ← hace la app instalable
├── sw.js                      ← service worker (caché + Background Sync)
├── styles.css
├── db.js                      ← IndexedDB: una base de datos por usuario (gastos, tickets, presupuestos) + sesión
├── sync.js                    ← carga y sincronización de datos JSON
├── auth.js                    ← inicio de sesión (usuario/contraseña y Google)
├── camara.js                  ← sensor nativo: cámara (getUserMedia)
├── ticket.js                  ← lector de tickets (OCR con Tesseract.js) y desglose por artículo
├── reporte.js                 ← estado de cuenta mensual: gráficas, compartir, CSV, imprimir/PDF
├── lista.js                   ← lista del súper (se palomea sola) y sugerencias
├── precios.js                 ← historial de precios por producto y tienda
├── codigo.js                  ← escáner de código de barras (cámara + BarcodeDetector)
├── hogar.js                   ← despensa compartida (hogar con varias cuentas)
├── app.js                     ← interfaz y presupuesto del mes
├── admin.html / admin.js      ← panel de administrador (cuentas y bandeja de soporte)
├── soporte.js                 ← chat de soporte dentro de la app
├── catalogo.js                ← autocompletar productos y categoría automática
├── catalogo.json              ← catálogo de productos y su categoría (se sirve como /data/catalogo.json)
└── *.png                      ← íconos (se sirven como /icons/...)
```

Los archivos están en la raíz; las reglas de `netlify.toml` hacen que `/css/`, `/js/`, `/icons/` y `/data/` los encuentren.

## Requisitos cubiertos

| Requisito | Dónde |
|---|---|
| Online y offline | `sw.js` + `db.js` (IndexedDB) |
| Instalable / manifest correcto | `manifest.json` + botón **Instalar app** |
| Service worker con **2 estrategias de caché** | **Cache First** para la app y **Network First** para los datos JSON (`/data/catalogo.json`) |
| Datos JSON y sincronización | Gastos en JSON por usuario en `/api/sync` (Netlify Blobs) + Background Sync; catálogo `catalogo.json` |
| Sensor nativo | Cámara con `getUserMedia` (y respaldo `<input capture>`); vibración al guardar |
| Botón para cargar datos | **Cargar mis datos**: baja los gastos guardados en tu cuenta (otro celular, después de cerrar sesión, etc.) |
| Barra de estado online/offline | Barra superior verde/roja con número de cambios sin sincronizar |
| Cuentas de usuario | Usuario y contraseña, o **Continuar con Google** |
| Lectura de tickets | Foto del ticket → OCR → un gasto por artículo |
| Presupuesto del mes | Tarjeta "Presupuesto de <mes>": cuánto te queda, % usado y cuánto puedes gastar por día |
| Estado de cuenta | Reporte mensual con resumen, gráficas, categorías, tiendas y movimientos con saldo |
| Segundo sensor nativo | Código de barras con la cámara (`BarcodeDetector`) y notificaciones del sistema |

## Cuentas y privacidad

- Cada cuenta guarda sus gastos aparte en la nube (`gastos/<id del usuario>`). La API solo entrega los gastos de quien inició sesión.
- Las contraseñas se guardan cifradas con **scrypt** y una sal aleatoria; nunca en texto.
- La sesión dura 90 días. Solo se necesita internet para entrar la primera vez; después la app funciona offline.
- En el celular, cada usuario tiene su propia base de datos. Al presionar **Salir** se borran del celular los gastos de esa cuenta (siguen en la nube).
- Las respuestas de `/api/` nunca se guardan en la caché del service worker.

## Presupuesto del mes

- En la tarjeta superior escribes cuánto quieres gastar en el súper este mes. Cada gasto que registras se va restando: **Te quedan $X**, el porcentaje usado y cuánto puedes gastar por día lo que resta del mes.
- La barra cambia de color: azul normal, **ámbar** al llegar al 80 % y **rojo** si te pasas (**Te pasaste por $X**).
- Hay un presupuesto por mes (`AAAA-MM`). Al empezar un mes nuevo la app sugiere el monto del mes anterior.
- Se guarda en el celular (IndexedDB, almacén `presupuestos`) y se sincroniza con tu cuenta (`presupuestos/<id del usuario>` en Netlify Blobs); si lo cambias en dos celulares, gana el cambio más reciente.

## Estado de cuenta mensual

- Botón **Ver estado de cuenta** (o el acceso directo del ícono de la app). Se elige el mes en la parte de arriba.
- Incluye: titular y periodo, **resumen** (presupuesto, total gastado, saldo final, número de compras, promedio por compra y comparación con el mes anterior), **gasto por categoría**, **tiendas donde más gastaste** y la lista de **movimientos** con su saldo, como un estado de cuenta del banco.
- **Imprimir / PDF** imprime solo la hoja (en el celular se puede elegir "Guardar como PDF").
- Se arma con los datos del celular, así que también funciona sin internet. No es un comprobante fiscal.

## Novedades de la versión 4

La app ahora tiene una barra de pestañas abajo: **Inicio · Gastos · Lista · Precios · Hogar**.

- **Editar gastos**: en la pestaña Gastos cada gasto tiene **Editar** (producto, monto, fecha, categoría y tienda). El cambio se sincroniza.
- **Buscar y filtrar**: por texto (producto o tienda), categoría, tienda y rango de fechas; muestra cuántos gastos y cuánto suman.
- **Exportar a Excel (CSV)**: botón **Exportar CSV** en Gastos (exporta lo filtrado) y **CSV** en el estado de cuenta.
- **Lista del súper**: agrega lo que necesitas (con cantidad). Al registrar un gasto o un ticket, lo que coincide se **palomea solo**. "Quizá te falte" sugiere lo que compras seguido según cada cuántos días lo compras. Se sincroniza con tu cuenta (`lista/<id>`).
- **Historial de precios**: por producto (agrupado por código de barras o por nombre): último precio, en qué tienda sale más barato, cuánto subió o bajó y una mini gráfica. El precio se compara por unidad ("Leche (x4)" de $112 = $28 c/u). Al escribir un producto en "Nuevo gasto" aparece su último precio.
- **Código de barras**: botón junto a "Producto". Abre la cámara y lee el código con la API nativa `BarcodeDetector`; en celulares que no la tienen (iPhone) carga el lector `barcode-detector` (ZXing) desde jsDelivr. Busca el producto en tus gastos y, si no, en **Open Food Facts**. El código se guarda en el gasto para reconocerlo después sin internet. También se puede escribir el número.
- **Presupuesto por categoría** (opcional): al definir el presupuesto, abre "Presupuesto por categoría" y pon límites (ej. Carnes $800). Se muestran barras en Inicio y una columna en el estado de cuenta.
- **Alertas de presupuesto**: la campana 🔔 de la tarjeta de presupuesto pide permiso de notificaciones y avisa una vez al llegar al 80 % y otra si te pasas. Se revisa cada vez que se registra o sincroniza un gasto (también los que llegan de otro celular).
- **Gráficas en el estado de cuenta**: gasto acumulado día por día contra la línea del presupuesto, y los últimos 6 meses. Al pasar el dedo o el cursor se ve el detalle.
- **Compartir el estado de cuenta**: usa la hoja de compartir del celular (Web Share API) con un resumen y el CSV adjunto; en computadora abre WhatsApp Web.
- **Modo oscuro**: botón junto a "Instalar app": automático (como el celular) → claro → oscuro. El estado de cuenta se queda en blanco porque es una hoja para imprimir.
- **Despensa compartida (Hogar)**: crea un hogar y comparte el código de 6 letras; cada miembro sigue registrando en su cuenta y en la pestaña Hogar ven el presupuesto de la casa, cuánto lleva cada quien, los últimos gastos de todos y el estado de cuenta del hogar. Máximo 8 miembros. API: `/api/hogar` (en Netlify Blobs: `hogar/<id>`, `hogar-codigo/<código>`, `hogar-de/<usuario>`).

## Catálogo de productos

`catalogo.json` tiene productos comunes de despensa con su categoría y palabras clave. La app lo usa para **autocompletar** el campo "Producto", **elegir la categoría sola** (si no la cambiaste a mano) y mejorar las categorías de los artículos leídos del ticket. Se carga con **Network First**, así que sin internet se usa la última copia guardada. Para agregar productos, edita el archivo y sube la `VERSION` de `sw.js`.

## Lectura de tickets

1. Al tomar o elegir la foto del ticket, la app lo lee automáticamente con **Tesseract.js** (OCR en el mismo celular, idioma español).
2. `ticket.js` analiza el texto: encuentra cada artículo con su importe (incluye cantidades como `2 X 27.50` o `1.250 KG X 32.00`, descuentos, precios a los que el OCR les quitó el punto), el **total**, la **fecha** y la **tienda**, y propone una **categoría** por palabras clave.
3. Se abre la pantalla **Revisa tu ticket**: se puede corregir nombre, precio, cantidad y categoría, quitar renglones o agregar los que falten. La app compara la suma con el total del ticket y avisa si no cuadran. Los precios dudosos aparecen en amarillo.
4. Cada artículo se guarda como un gasto ligado al ticket (`ticketId`); la foto se guarda una sola vez. También se puede guardar **solo el total** como un único gasto.

La primera lectura necesita internet para descargar el motor y el idioma (unos MB); el service worker los guarda (Cache First) para usarlos después sin conexión.

## Panel de administrador

Las cuentas administradoras se definen en Netlify con la variable de entorno **`ADMIN_USUARIOS`** (usuarios separados por coma; para cuentas de Google, el correo). Ejemplo: `joyce.zamora`.

- El botón **Admin** aparece solo para esas cuentas y abre `/admin.html`.
- Muestra todas las cuentas (las más nuevas primero, con etiqueta **Nuevo** si se registraron esta semana), cuántos gastos tiene cada una y cuánto lleva gastado.
- Al abrir una cuenta se ven sus gastos y se puede:
  - **Agregar gastos** (uno o varios a la vez) y **Editar** cualquiera. Lo que agrega el administrador aparece en el celular de la persona al sincronizar, con la etiqueta **Agregado por soporte**. Opcionalmente se le avisa por el chat.
  - **Eliminar un gasto** (también desaparece del celular de esa persona al sincronizar) o **eliminar la cuenta** completa (pide escribir el usuario para confirmar).
- El servidor revisa el permiso en cada petición (`/api/admin/*`): una cuenta normal recibe "Solo el administrador puede ver esto" aunque abra la página directamente. Las contraseñas nunca se muestran (solo se guarda su hash).
- La pantalla de inicio de sesión avisa que el administrador puede ver y eliminar los gastos.

Después de agregar o cambiar `ADMIN_USUARIOS`, hay que volver a desplegar (**Deploys → Trigger deploy**).

## Soporte

- Todas las cuentas ven el botón flotante **Soporte**. Abre un chat donde la persona escribe su problema.
- Cada mensaje llega a la pestaña **Soporte** del panel de administrador, con datos para ayudar: celular y navegador, si tiene la app instalada, cuántos gastos tiene, cuántos faltan por sincronizar y la versión de la app. No se envían fotos ni gastos.
- El administrador responde desde el panel y puede **marcar el caso como resuelto** (o reabrirlo) y abrir **Ver sus gastos** para revisar la cuenta.
- La persona puede **adjuntar una foto** (por ejemplo, del ticket que no se leyó). Las fotos se guardan en Netlify Blobs y solo las pueden ver esa persona y el administrador.
- Desde la foto en el panel, **Leer ticket y agregar a su cuenta** usa el mismo lector (OCR) y abre un editor para revisar los artículos antes de guardarlos.
- La persona ve la respuesta en su app; el botón muestra un número rojo con las respuestas nuevas y aparece un aviso. La app revisa cada minuto y el chat abierto cada 15 segundos.
- Se necesita internet para enviar y leer mensajes.

## Activar "Continuar con Google"

1. En https://console.cloud.google.com crea un proyecto.
2. Configura la pantalla de consentimiento de OAuth (**Google Auth Platform**): tipo **Externo**, nombre de la app y tu correo. En **Audiencia** publica la app (o agrega usuarios de prueba).
3. En **Clientes** crea un **ID de cliente de OAuth** de tipo **Aplicación web** y en **Orígenes autorizados de JavaScript** agrega la dirección de tu sitio (por ejemplo `https://miidespensaa.netlify.app`).
4. Copia el **ID de cliente** (termina en `.apps.googleusercontent.com`).
5. En Netlify: **Project configuration → Environment variables → Add a variable**: nombre `GOOGLE_CLIENT_ID`, valor el ID de cliente.
6. Vuelve a desplegar (**Deploys → Trigger deploy**). El botón de Google aparece solo cuando la variable existe.

> Cada vez que cambies archivos de la app, sube el número de `VERSION` en `sw.js` para que los celulares descarguen la nueva versión.
