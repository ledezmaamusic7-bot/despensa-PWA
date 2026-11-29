# Mi Despensa · PWA de gastos de despensa

PWA instalable para registrar los gastos del súper desde el celular. Funciona **con y sin internet**, guarda la **foto del ticket con la cámara**, cada persona tiene **su propia cuenta** (usuario y contraseña o Google) y los datos se **sincronizan** en formato JSON con la nube de Netlify.

## Estructura del repositorio

```
├── netlify.toml               ← configuración de Netlify (publicación, funciones, redirecciones, headers)
├── package.json               ← dependencia @netlify/blobs
├── netlify/functions/
│   └── sync.mjs               ← API: cuentas (/api/auth/*) y gastos de cada usuario (/api/sync)
├── index.html                 ← app + pantalla de inicio de sesión
├── offline.html               ← página de respaldo sin conexión
├── manifest.json              ← hace la app instalable
├── sw.js                      ← service worker (caché + Background Sync)
├── styles.css
├── db.js                      ← IndexedDB: una base de datos por usuario + sesión
├── sync.js                    ← carga y sincronización de datos JSON
├── auth.js                    ← inicio de sesión (usuario/contraseña y Google)
├── camara.js                  ← sensor nativo: cámara (getUserMedia)
├── app.js                     ← interfaz
├── gastos.json                ← datos JSON iniciales (se sirve como /data/gastos.json)
└── *.png                      ← íconos (se sirven como /icons/...)
```

Los archivos están en la raíz; las reglas de `netlify.toml` hacen que `/css/`, `/js/`, `/icons/` y `/data/` los encuentren.

## Requisitos cubiertos

| Requisito | Dónde |
|---|---|
| Online y offline | `sw.js` + `db.js` (IndexedDB) |
| Instalable / manifest correcto | `manifest.json` + botón **Instalar app** |
| Service worker con **2 estrategias de caché** | **Cache First** para la app y **Network First** para los datos JSON (`/data/*`) |
| Datos JSON y sincronización | `gastos.json` + `/api/sync` (Netlify Blobs) + Background Sync |
| Sensor nativo | Cámara con `getUserMedia` (y respaldo `<input capture>`); vibración al guardar |
| Botón para cargar datos | **Cargar datos** |
| Barra de estado online/offline | Barra superior verde/roja con número de gastos sin sincronizar |
| Cuentas de usuario | Usuario y contraseña, o **Continuar con Google** |

## Cuentas y privacidad

- Cada cuenta guarda sus gastos aparte en la nube (`gastos/<id del usuario>`). La API solo entrega los gastos de quien inició sesión.
- Las contraseñas se guardan cifradas con **scrypt** y una sal aleatoria; nunca en texto.
- La sesión dura 90 días. Solo se necesita internet para entrar la primera vez; después la app funciona offline.
- En el celular, cada usuario tiene su propia base de datos. Al presionar **Salir** se borran del celular los gastos de esa cuenta (siguen en la nube).
- Las respuestas de `/api/` nunca se guardan en la caché del service worker.

## Activar "Continuar con Google"

1. En https://console.cloud.google.com crea un proyecto.
2. Configura la pantalla de consentimiento de OAuth (**Google Auth Platform**): tipo **Externo**, nombre de la app y tu correo. En **Audiencia** publica la app (o agrega usuarios de prueba).
3. En **Clientes** crea un **ID de cliente de OAuth** de tipo **Aplicación web** y en **Orígenes autorizados de JavaScript** agrega `https://miidespensaa.netlify.app`.
4. Copia el **ID de cliente** (termina en `.apps.googleusercontent.com`).
5. En Netlify: **Project configuration → Environment variables → Add a variable**: nombre `GOOGLE_CLIENT_ID`, valor el ID de cliente.
6. Vuelve a desplegar (**Deploys → Trigger deploy**). El botón de Google aparece solo cuando la variable existe.

> Cada vez que cambies archivos de la app, sube el número de `VERSION` en `sw.js` para que los celulares descarguen la nueva versión.
