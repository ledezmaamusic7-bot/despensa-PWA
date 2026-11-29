# Mi Despensa · PWA de gastos de despensa

PWA instalable para registrar los gastos del súper desde el celular. Funciona **con y sin internet**, guarda la **foto del ticket con la cámara** y **sincroniza** los datos en formato JSON con la nube de Netlify.

## Estructura

```
despensa-pwa/
├── netlify.toml              ← configuración de Netlify (carpeta pública, funciones, headers)
├── package.json              ← dependencia @netlify/blobs para la función de sincronización
├── netlify/functions/
│   └── sync.mjs              ← API /api/sync (GET y POST) que guarda el JSON en Netlify Blobs
└── public/                   ← lo que se publica
    ├── index.html
    ├── offline.html          ← página de respaldo sin conexión
    ├── manifest.json         ← hace la app instalable
    ├── sw.js                 ← service worker (caché + Background Sync)
    ├── css/styles.css
    ├── js/db.js              ← IndexedDB (guardado local, offline)
    ├── js/sync.js            ← carga y sincronización de datos JSON
    ├── js/camara.js          ← sensor nativo: cámara (getUserMedia)
    ├── js/app.js             ← interfaz
    ├── data/gastos.json      ← datos JSON iniciales
    └── icons/                ← íconos 192, 512, maskable y Apple
```

## Requisitos cubiertos

| Requisito | Dónde |
|---|---|
| Online y offline | `sw.js` + `js/db.js` (IndexedDB) |
| Instalable / manifest correcto | `manifest.json` (name, short_name, start_url, scope, display standalone, íconos 192/512 + maskable, theme/background color) y botón **Instalar app** (`beforeinstallprompt`) |
| Service worker con **2 estrategias de caché** | **Cache First** para la app (HTML, CSS, JS, íconos) y **Network First** para los datos JSON (`/data/*` y `/api/*`) |
| Datos JSON para sincronizar | `data/gastos.json` + `/api/sync` (Netlify Function + Netlify Blobs) + Background Sync |
| API de sensor nativo | Cámara con `navigator.mediaDevices.getUserMedia` (cámara trasera, cambio de cámara) y respaldo `<input capture="environment">`. Extra: vibración al guardar |
| Botón para cargar datos | **Cargar datos** (lee el JSON; sin internet usa la copia en caché) |
| Barra de estado online/offline | Barra superior verde/roja con número de registros sin sincronizar |

## Cómo funciona la sincronización

1. Cada gasto se guarda primero en el celular (IndexedDB) marcado como **Pendiente**.
2. Con internet, la app hace `POST /api/sync` con los pendientes; el servidor los fusiona y regresa la lista completa → quedan **Sincronizado**.
3. Sin internet, se registra una *Background Sync* (`sync-gastos`); cuando vuelve la conexión el service worker sube los pendientes (en Chrome/Android). En otros navegadores se sincroniza al detectar el evento `online` o con el botón **Sincronizar**.
4. Si dos dispositivos editan el mismo gasto, gana el cambio más reciente (`actualizado`).
5. Las fotos de los tickets se quedan en el celular (no se suben, para no gastar datos).

## Publicar en Netlify

**Opción recomendada (con sincronización en la nube):** sube la carpeta a un repositorio de GitHub y en Netlify elige *Add new site → Import an existing project*. Netlify lee `netlify.toml` solo: carpeta pública `public`, funciones en `netlify/functions`. No necesitas comando de build.

También con la CLI:
```bash
npm install
npx netlify deploy --prod
```

**Opción rápida (arrastrar y soltar):** arrastra **solo la carpeta `public`** a https://app.netlify.com/drop. Todo funciona (instalación, offline, cámara, cargar datos) excepto la sincronización con la nube, porque ese método no publica funciones; los gastos quedan guardados en el celular y la app avisa que el servidor no está disponible.

## Probar

- En Chrome: DevTools → **Application** → *Manifest* (debe decir que es instalable) y *Service workers*.
- DevTools → **Network** → *Offline*: recarga la página, sigue abriendo; agrega gastos y verás la barra roja y el contador de pendientes.
- Al quitar *Offline* la barra se pone verde y los gastos se sincronizan.
- La cámara solo funciona en **HTTPS** (Netlify ya lo da) o en `localhost`.

> Cada vez que cambies archivos de la app, sube el número de `VERSION` en `public/sw.js` para que los celulares descarguen la nueva versión.
