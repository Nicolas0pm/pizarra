# Pizarra

Pizarra colaborativa en tiempo real: varias personas dibujan a la vez en la misma sala, con trazo "a mano", cursores en directo y sin registrarse. Proyecto de portafolio hecho con **React + TypeScript** en el cliente y **Node + WebSocket** en el servidor, más un **servidor MCP** para que un asistente de IA dibuje diagramas en la sala.

## Funciones
- Rectángulos, rombos, elipses, flechas, líneas, lápiz, texto y borrador, con estilo de boceto (roughjs) y trazo a mano alzada (perfect-freehand).
- Colaboración en directo: cambios, cursores y lista de participantes. Se comparte la sala con un enlace (`#sala=…`).
- Seleccionar, mover, redimensionar, duplicar, copiar/pegar, ordenar capas, deshacer/rehacer, zoom y desplazamiento (rueda, Espacio, pellizco).
- Funciona sin conexión: al reconectar envía lo dibujado mientras tanto.
- Exportar a PNG, guardar y abrir `.json`.
- Interfaz en español, accesible, con versión móvil y modo oscuro en los paneles.

## Arquitectura

```mermaid
flowchart LR
  A[Navegador A] -- cambios / cursor --> WS[/WebSocket /ws/]
  B[Navegador B] -- cambios / cursor --> WS
  M[Asistente vía MCP] -- dibujos --> WS
  WS --> H[Hub de salas<br/>validación zod · rate limit]
  H -- difusión --> A & B & M
  H -- guardado con debounce --> F[(data/&lt;sala&gt;.json)]
```

- **Sin estado compartido en el cliente:** cada elemento lleva `version` y `versionNonce`. Gana la versión más alta y, si empatan, el nonce más bajo. La regla es la misma en el cliente y en el servidor (`src/shared/reconcile.ts`), así todos convergen aunque los mensajes lleguen desordenados.
- **Borrar es marcar** (`isDeleted`), para que un cliente desconectado no resucite lo borrado.
- **Deshacer publica una versión nueva** con el contenido anterior, así los demás lo reciben como un cambio más.
- El servidor es transporte puro: el `Hub` no conoce los sockets y se prueba con conexiones falsas.
- En desarrollo el WebSocket vive dentro del servidor de Vite (un comando, un puerto). En producción, un único proceso Node sirve los estáticos y el WebSocket.

```
src/
  shared/   modelo de elementos, protocolo, reconciliación y geometría (cliente y servidor)
  server/   hub de salas, WebSocket, persistencia, servidor http
  client/   escena, sincronización, historial, lienzo, interfaz
  mcp/      servidor MCP (stdio) que se une a una sala como participante
tests/      vitest: reconciliación, geometría, hub y WebSocket de extremo a extremo
```

## Desarrollo

```bash
npm install
npm run dev          # http://localhost:5180
npx tsc -b && npx eslint . && npx vitest run
npm run build && npm start   # producción en http://localhost:8787
```

## Servidor MCP

`src/mcp` es un servidor MCP por stdio con estas herramientas: `pizarra_abrir_sala`, `pizarra_leer`, `pizarra_dibujar`, `pizarra_diagrama` (nodos y flechas con colocación automática) y `pizarra_borrar`. El asistente aparece en la sala con su propio cursor.

En Claude Code ya queda configurado por `.mcp.json` al abrir este proyecto. Para otro cliente:

```json
{
  "mcpServers": {
    "pizarra": {
      "command": "npx",
      "args": ["tsx", "src/mcp/index.ts"],
      "env": { "PIZARRA_URL": "http://localhost:5180" }
    }
  }
}
```

## Seguridad
- Todo mensaje entrante se valida con zod, con límites de tamaño (1 MiB por mensaje, 5000 elementos por sala, 4000 puntos por trazo).
- Límite de mensajes por conexión (token bucket), límites de salas y de participantes, latido para cerrar conexiones muertas y corte de clientes lentos.
- Comprobación de `Origin` en el WebSocket, CSP estricta y cabeceras de seguridad.
- El id de sala va en el hash de la URL: no llega a los logs del servidor. Quien tiene el enlace puede entrar (no hay cuentas por diseño).

## Despliegue gratuito
Un único servicio web gratuito en Render sirve el frontend y el WebSocket (`/ws`) en el mismo puerto. Todo es gratis y no pide tarjeta.

1. Crea un repositorio en GitHub y sube el proyecto (la rama `main`). La CI (`.github/workflows/ci.yml`) se ejecuta sola.
2. En [dashboard.render.com](https://dashboard.render.com) inicia sesión con GitHub: **New > Blueprint**, elige el repositorio y confirma. Render lee `render.yaml` (plan `free`, health check `/healthz`).
3. Espera al primer build; la URL será `https://pizarra-xxxx.onrender.com`. Con `autoDeployTrigger: checksPass` cada push a `main` solo se despliega si la CI pasa.
4. Para volver atrás: en el servicio, pestaña **Events/Deploys**, elige un despliegue anterior y pulsa **Rollback**.

Variables (ya definidas en `render.yaml`): `NODE_VERSION=22`, `DATA_DIR=/tmp/pizarra-data`, `TRUSTED_PROXIES`, `NODE_OPTIONS`. `PORT` lo inyecta Render. No hace falta `ALLOWED_ORIGINS` mientras el frontend y el WebSocket compartan dominio.

Limitaciones del plan gratuito ([fuente](https://render.com/docs/free)):
- Se duerme tras 15 minutos sin tráfico entrante (cuentan peticiones HTTP y mensajes WebSocket de conexiones abiertas); despertar tarda aproximadamente un minuto.
- Disco efímero: las salas se pierden al dormir, reiniciar o redesplegar. Render puede reiniciar el servicio en cualquier momento.
- 750 horas de instancia al mes, 0,1 CPU y 512 MB de RAM.
- Para guardar las salas de forma permanente basta con implementar `RoomStore` sobre Postgres (p. ej. Neon gratis; el Postgres gratuito de Render caduca a los 30 días).

`TRUSTED_PROXIES`: Render no documenta cuántas entradas añade a `X-Forwarded-For`. Si el valor es menor que el real, todos los usuarios compartirían la IP de la infraestructura y el límite de 20 conexiones por IP los afectaría a la vez; si es mayor, un cliente podría falsificar su IP. Tras desplegar, añade temporalmente `DEBUG_IP=1` en Environment, conéctate desde el móvil y mira en los logs el evento `debug-ip`: ajusta `TRUSTED_PROXIES` hasta que `elegida` sea tu IP real y luego quita `DEBUG_IP`.

## Licencia
MIT
