---
name: pizarra-dev
description: Cómo trabajar en el código de Pizarra (pizarra colaborativa en tiempo real con React + Node + WebSocket). Úsala antes de añadir herramientas o tipos de elemento, tocar el protocolo o la sincronización, cambiar el servidor, o ejecutar/probar/desplegar la app.
---

# Pizarra: guía de desarrollo

## Comandos
| Qué | Comando |
|---|---|
| Desarrollo (Vite + WebSocket en el mismo puerto) | `npm run dev` (o `npx vite --port 5180`) |
| Tipos / lint / tests | `npx tsc -b && npx eslint . && npx vitest run` |
| Build de producción | `npm run build` → `dist/client` + `dist/server.js` |
| Servidor de producción | `PORT=8787 DATA_DIR=./data node dist/server.js` |

Antes de dar algo por terminado: tipos, lint y tests en verde, y probarlo en el navegador con **dos pestañas en la misma sala** (una crea la sala desde el vestíbulo y la otra se une con el código), porque casi todos los bugs de esta app son de sincronización.

## Mapa del código
- `src/shared/`: código común de cliente y servidor. `element.ts` (esquema zod + `LIMITS`), `protocol.ts` (mensajes), `reconcile.ts` (regla de convergencia), `geometry.ts`.
- `src/server/`: `hub.ts` (salas, sin sockets, se prueba con conexiones falsas), `attach.ts` (ws en `/ws`), `store.ts` (persistencia), `index.ts` (http + estáticos).
- `src/client/`: `scene.ts` (elementos, fuera de React), `collab.ts` (WebSocket), `history.ts`, `Canvas.tsx` (gestos), `renderer.ts`, `actions.ts`, `components/`.
- `src/mcp/`: servidor MCP que permite a un asistente dibujar en una sala.

## Invariantes de sincronización (no romper)
1. **Nunca mutar un elemento.** Todo cambio pasa por `bump()` / `scene.update()`, que suben `version` y renuevan `versionNonce`. Si no, los demás no lo reciben o lo descartan.
2. **Gana la versión más alta; empate → `versionNonce` más bajo** (`reconcile.ts`). Cliente y servidor usan la misma función.
3. **Borrar = `isDeleted: true`** (lápida), nunca quitar del mapa: si no, un cliente desconectado lo resucita.
4. **El orden de apilado es el campo `z`**, sincronizado. No depender del orden de inserción del `Map`.
5. Los puntos de `line`/`arrow`/`freedraw` son **relativos a (x, y)** y se normalizan con `normalizePoints()` para que `width/height` sean el rectángulo envolvente.
6. Los cambios propios que deban poder deshacerse: `const before = history.capture(ids)` → cambios → `history.commit(before)`.
7. Todo lo que llega por la red se valida con zod en el servidor (`clientMessageSchema`). Si añades un campo, añádelo al esquema **con límites**.

## Receta: añadir un tipo de elemento
1. `ELEMENT_TYPES` en `src/shared/element.ts` (y campos nuevos en `elementSchema`, con límites).
2. `hitTest` en `src/shared/geometry.ts` (+ test en `tests/geometry.test.ts`).
3. `build()` en `src/client/renderer.ts`.
4. Herramienta en `Tool` (`store.ts`), `TOOL_KEYS`/`CURSORS` y el gesto en `Canvas.tsx`, botón en `components/Ui.tsx`, icono en `icons.tsx`.
5. Si el MCP debe poder dibujarlo: `src/mcp/shapes.ts`.

## Receta: añadir un mensaje al protocolo
1. Esquema en `clientMessageSchema` o tipo en `ServerMessage` (`protocol.ts`).
2. Manejo en `hub.ts` (recuerda: cuenta para el rate limit y nunca confíes en ids que mande el cliente para identificar a otro peer).
3. Manejo en `collab.ts`.
4. Test en `tests/hub.test.ts` (unitario) y, si afecta al socket, en `tests/ws.test.ts`.

## Seguridad
- Sin autenticación por diseño: el código de sala es el secreto. Va en el hash para que no llegue a logs.
- Salas: `create` (el servidor elige el código) y `join` (solo si la sala existe; `rejoin: true` al reconectar la recrea). El servidor asigna colores únicos por sala (`pickColor`) y el cliente adopta `welcome.me.color` y los `peer` con su propio id. En los tests del hub, `join` lleva `rejoin: true` para no depender del vestíbulo.
- No ampliar `MAX_MESSAGE_BYTES` ni `LIMITS` sin pensar en el DoS.
- El texto del usuario solo se pinta en canvas o con React (nunca `innerHTML`).

## Git
Commits con la identidad del usuario y **sin ninguna atribución a Claude** (ni `Co-Authored-By`, ni "Generated with Claude Code"), tampoco en PRs.
