# Pizarra

[![CI](https://github.com/Nicolas0pm/pizarra/actions/workflows/ci.yml/badge.svg)](https://github.com/Nicolas0pm/pizarra/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Licencia MIT](https://img.shields.io/badge/licencia-MIT-green)

**Pizarra colaborativa en tiempo real**: varias personas dibujan a la vez en la misma sala, con trazo de boceto a mano alzada, cursores en directo y sin registrarse. Incluye un **servidor MCP** con el que un asistente de IA entra a la sala y dibuja diagramas como un participante más.

### 👉 Pruébala: **[pizarra-tikf.onrender.com](https://pizarra-tikf.onrender.com)**

Funciona como un juego por salas: escribe tu nombre, pulsa **Crear sala nueva** y te dará un código de 6 letras (por ejemplo `K7P2QX`). Quien quiera unirse abre la página, escribe su nombre y el código, y pulsa **Unirse**. También puedes mandar el enlace de invitación (`#sala=K7P2QX`), que rellena el código. Cada persona tiene su propio color, y su cursor se ve en directo con su nombre.

> Está en el plan gratuito de Render: si nadie la ha usado en los últimos 15 minutos, la primera carga tarda alrededor de un minuto mientras el servidor despierta, y las salas antiguas se borran.

![Pizarra con un diagrama de su propia arquitectura, dibujado por un asistente de IA a través del servidor MCP](docs/captura.jpg)

*El diagrama de la captura lo dibujó un asistente de IA usando el servidor MCP del proyecto, directamente en la app desplegada.*

## Qué se puede hacer

- **Dibujar:** rectángulos, rombos, elipses, flechas, líneas, lápiz a mano alzada y texto, con aspecto de boceto (más o menos "a mano") y colores, rellenos, grosor y opacidad.
- **Editar:** seleccionar (clic o recuadro), mover, redimensionar, duplicar, copiar/pegar, traer al frente / enviar al fondo, borrador y deshacer/rehacer.
- **Moverse:** zoom con Ctrl+rueda o pellizco, desplazamiento con la rueda, la barra espaciadora o la mano, y "ver todo".
- **Salas con código:** crear una sala da un código corto para invitar; unirse a un código que no existe avisa del error. El código se ve siempre arriba a la derecha y se copia con un clic.
- **Identidad:** eliges nombre y color al entrar (se recuerdan para la próxima vez). El servidor garantiza que nadie de la sala comparte color.
- **Colaborar en directo:** cambios, cursores de colores con el nombre de cada persona y lista de participantes. Si se corta la conexión puedes seguir dibujando y al volver se envía lo pendiente.
- **Exportar e importar:** PNG (todo o solo la selección) y archivos `.json`.
- **Interfaz** en español, accesible (teclado, contraste AA, lectores de pantalla), con versión móvil y modo oscuro en los paneles.

## Arquitectura

### Visión general

Un único proceso **Node.js** sirve la aplicación web y el **WebSocket** en el mismo puerto. Cada pizarra es una *sala* que vive en memoria en el servidor y se guarda en disco poco después de cada cambio.

```mermaid
flowchart LR
  subgraph Clientes
    A["Navegador A<br/>React + canvas"]
    B["Navegador B<br/>React + canvas"]
    M["Asistente IA<br/>servidor MCP (stdio)"]
  end
  subgraph Servidor["Node.js (un proceso)"]
    S["HTTP: estáticos (sirv)<br/>+ cabeceras de seguridad"]
    W["WebSocket /ws<br/>Origin · límites de conexión"]
    H["Hub de salas<br/>validación zod · rate limit<br/>presupuesto de memoria"]
    R[("RoomStore<br/>JSON por sala")]
  end
  A & B -->|"GET /"| S
  A & B & M <-->|"mensajes JSON"| W
  W --> H
  H -->|"guardado con debounce"| R
```

### Recorrido de un trazo

```mermaid
sequenceDiagram
  participant A as Navegador A
  participant S as Servidor (Hub)
  participant B as Navegador B
  A->>A: dibuja: el elemento pasa a version+1 y se pinta al instante
  A->>S: {t:"elements"} (agrupado cada 40 ms)
  S->>S: valida con zod y aplica la regla de convergencia
  alt la versión gana
    S-->>B: {t:"elements"} difusión al resto de la sala
    S->>S: marca la sala para guardarla en ~2 s
  else la versión pierde (alguien la cambió a la vez)
    S-->>A: la versión ganadora, para que A converja
  end
```

### Stack

| Capa | Tecnología | Por qué |
|---|---|---|
| Interfaz | React 19 + TypeScript estricto + Vite | La UI (paneles, menús) en React; el lienzo se dibuja de forma imperativa fuera de React para mantener 60 fps. |
| Dibujo | Canvas 2D, [roughjs](https://roughjs.com), [perfect-freehand](https://github.com/steveruizok/perfect-freehand) | Aspecto de boceto determinista (cada elemento tiene su `seed`) y trazos a mano con presión simulada. |
| Tiempo real | WebSocket ([`ws`](https://github.com/websockets/ws)) | Bidireccional y de baja latencia, sin dependencias pesadas. |
| Validación | [zod](https://zod.dev) | Un único esquema compartido valida en el servidor todo lo que entra y en el cliente los archivos importados. |
| Servidor | Node.js `http` + [sirv](https://github.com/lukeed/sirv), empaquetado con esbuild | Mínimo y rápido de arrancar; un solo archivo `dist/server.js`. |
| IA | [Model Context Protocol](https://modelcontextprotocol.io) (SDK oficial) | Un asistente se une a una sala por el mismo protocolo que los navegadores. |
| Calidad | Vitest, ESLint, GitHub Actions | 34 tests, incluido uno de extremo a extremo con sockets reales. |
| Despliegue | Render (plan gratuito, Blueprint `render.yaml`) | Admite WebSocket gratis; despliegue automático solo si la CI pasa. |

### Salas y participantes

- `{t:"create"}` hace que el servidor elija un código libre de 6 caracteres sin ambigüedades (sin `0/O` ni `1/I/L`). `{t:"join", room}` solo entra si la sala existe: está abierta o está guardada.
- Al reconectar, el cliente envía `rejoin: true`. Así, si el servidor se reinició y perdió la sala, se recrea con lo que el cliente tenía.
- El color que pides se respeta si nadie de la sala lo usa. Si no, el servidor te da el primero libre de la paleta y te lo confirma (`welcome.me` o un mensaje `peer` con tu id).
- Un código equivocado no ocupa memoria: la sala vacía se descarta al momento.

### Cómo se mantienen todos sincronizados

No hay un "estado maestro" que haya que bloquear. Cada elemento del dibujo se sincroniza por separado:

- **Versión por elemento.** Cada cambio sube `version` y genera un `versionNonce` aleatorio. Ante dos versiones gana la más alta y, si empatan, la de nonce más bajo. Es una regla determinista (*last-writer-wins*), la misma en cliente y servidor (`src/shared/reconcile.ts`). Por eso todos llegan al mismo resultado aunque los mensajes lleguen desordenados.
- **Borrar es marcar** (`isDeleted`), no eliminar: así un cliente que estuvo desconectado no "resucita" lo borrado.
- **El orden de capas es un dato** (`z`) que también se sincroniza, en vez de depender del orden de llegada.
- **Deshacer publica una versión nueva** con el contenido anterior, de modo que los demás lo reciben como un cambio más. Solo deshace tus propios cambios.
- **Sin conexión:** los cambios se acumulan. Al reconectar, el servidor envía su estado y el cliente reenvía lo que el servidor no tenga o tenga más antiguo.
- **Cursores** aparte: van a ~25 Hz, no se guardan y no pasan por el estado de React (solo redibujan el lienzo).

### Organización del código

```
src/
  shared/   modelo de elementos (esquema zod + límites), protocolo, reconciliación, geometría
  server/   hub.ts (salas, sin sockets: se prueba con conexiones falsas), attach.ts (WebSocket),
            store.ts (persistencia intercambiable), index.ts (HTTP + estáticos + apagado ordenado)
  client/   scene.ts (elementos, fuera de React), collab.ts (WebSocket con reconexión),
            history.ts, Canvas.tsx (gestos), renderer.ts (dibujo con caché), components/
  mcp/      servidor MCP: board.ts (cliente de la sala), shapes.ts (formas y diagramas), index.ts
tests/      vitest: reconciliación, geometría, hub, endurecimiento y WebSocket de extremo a extremo
```

Decisiones de diseño destacables:

- **El código compartido es la fuente de verdad.** Cliente, servidor y servidor MCP importan el mismo esquema y la misma regla de convergencia, así que no pueden desincronizarse.
- **El `Hub` no conoce los sockets.** Recibe texto y devuelve mensajes mediante una interfaz `Connection`, lo que permite probar salas, límites y carreras sin red.
- **La persistencia es una interfaz** (`RoomStore`): hoy un JSON por sala con escritura atómica; mañana Postgres sin tocar el resto.
- **En desarrollo** el WebSocket se monta dentro del servidor de Vite: un comando y un puerto, con recarga en caliente.

## Servidor MCP

`src/mcp` expone por stdio cinco herramientas: `pizarra_abrir_sala` (con un código se une a esa sala; sin código crea una y devuelve el código), `pizarra_leer`, `pizarra_dibujar` (formas con coordenadas), `pizarra_diagrama` (nodos y flechas con colocación automática por niveles) y `pizarra_borrar`. El asistente aparece en la sala con su propio cursor y su nombre.

Los clientes que leen `.mcp.json` (como Claude Code) lo cargan al abrir el proyecto. Para otro cliente MCP:

```json
{
  "mcpServers": {
    "pizarra": {
      "command": "npx",
      "args": ["tsx", "src/mcp/index.ts"],
      "env": { "PIZARRA_URL": "https://pizarra-tikf.onrender.com", "PIZARRA_NOMBRE": "Asistente" }
    }
  }
}
```

## Seguridad

No hay cuentas por diseño: quien tiene el código de una sala puede entrar. Hay unos 887 millones de códigos posibles y cada intento fallido cierra la conexión, así que adivinar una sala ajena al azar no es práctico. El código va en el *hash* de la URL, así que nunca llega a los logs del servidor. Al estar abierto a cualquiera, el servidor se protege de abusos:

- **Validación estricta** de cada mensaje con zod: tipos, rangos de coordenadas, colores y campos permitidos por tipo de elemento.
- **Memoria acotada** para caber en 512 MB: hasta 3000 elementos y 3 MB por sala, 40 MB entre todas las salas, 2000 puntos por trazo y 256 KiB por mensaje. Lo borrado se guarda sin su contenido.
- **Límites de uso:** *token bucket* por conexión que cobra según el tamaño del mensaje, 300 conexiones en total y 20 por IP, 30 personas por sala y 200 salas abiertas.
- **Robustez:** latido para cerrar conexiones muertas, corte de clientes que no leen, guardados en serie con escritura atómica, y un archivo ilegible se aparta en vez de sobrescribirse.
- **Navegador:** comprobación de `Origin` en el WebSocket, CSP estricta (`default-src 'self'`, `frame-ancestors 'none'`), `nosniff`, `Referrer-Policy: no-referrer` y COOP. El texto del usuario solo se pinta en el canvas o mediante React, nunca como HTML.

## Desarrollo local

Requiere Node 20 o superior.

```bash
npm install
npm run dev                      # http://localhost:5180 (web + WebSocket)
npx tsc -b && npx eslint . && npx vitest run
npm run build && npm start       # producción en http://localhost:8787
```

## Despliegue (gratis)

`render.yaml` define un único servicio web gratuito en Render. Cada push a `main` pasa la CI y, si está en verde, se despliega solo.

1. En [dashboard.render.com](https://dashboard.render.com): **New › Blueprint**, elige el repositorio y confirma.
2. Comprueba `https://<servicio>.onrender.com/healthz`.
3. Para volver atrás: pestaña **Deploys** del servicio › despliegue anterior › **Rollback**.

| Variable | Valor | Para qué |
|---|---|---|
| `PORT` | la pone Render | puerto HTTP y WebSocket |
| `DATA_DIR` | `/tmp/pizarra-data` | carpeta de las salas |
| `TRUSTED_PROXIES` | `1` | proxies delante, para leer la IP real de `X-Forwarded-For` |
| `NODE_OPTIONS` | `--max-old-space-size=400` | deja margen dentro de los 512 MB |
| `ALLOWED_ORIGINS` | (vacío) | otros dominios con permiso para abrir el WebSocket |
| `DEBUG_IP` | `1` solo temporalmente | registra la cadena `X-Forwarded-For` para calibrar `TRUSTED_PROXIES` |

Limitaciones del plan gratuito ([fuente](https://render.com/docs/free)):

- **Se duerme** tras 15 minutos sin tráfico, y despertarlo tarda alrededor de un minuto.
- **El disco es efímero:** las salas se pierden al dormir o redesplegar. Para guardarlas de forma permanente basta con implementar `RoomStore` sobre Postgres (por ejemplo, Neon gratis).
- **`TRUSTED_PROXIES` sin confirmar:** Render no documenta cuántas entradas añade a `X-Forwarded-For`. Para calibrarlo, pon `DEBUG_IP=1`, conéctate y mira el evento `debug-ip` en los logs. Ajusta el valor hasta que `elegida` sea tu IP real y luego quita `DEBUG_IP`.

## Licencia

[MIT](LICENSE)
