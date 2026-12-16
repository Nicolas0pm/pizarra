import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { MAX_MESSAGE_BYTES, WS_PATH } from '../shared/protocol.ts';
import type { Hub } from './hub.ts';

export interface AttachOptions {
  /** Orígenes permitidos además del propio host (p. ej. el dominio del frontend). */
  allowedOrigins?: string[];
  heartbeatMs?: number;
  /** Conexiones simultáneas máximas en total y por IP. */
  maxConnections?: number;
  maxPerIp?: number;
  /**
   * Detrás de un proxy (Render) la IP real llega en X-Forwarded-For. Indica cuántos
   * proxies de confianza hay delante: se toma la IP que añadió el más externo de ellos,
   * nunca la primera de la lista (esa la puede inventar el cliente). 0 = sin proxy.
   */
  trustedProxies?: number;
  /** Diagnóstico temporal para ajustar trustedProxies: registra la cadena X-Forwarded-For. */
  debugIp?: (data: Record<string, unknown>) => void;
}

export function clientIp(req: IncomingMessage, trustedProxies: number): string {
  const direct = req.socket.remoteAddress ?? 'desconocida';
  if (trustedProxies <= 0) return direct;
  const header = req.headers['x-forwarded-for'];
  const list = (Array.isArray(header) ? header.join(',') : header ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list[list.length - trustedProxies] ?? direct;
}

function reject(socket: import('node:stream').Duplex, status: string) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/** Si el cliente no lee y el búfer crece más que esto, se cierra la conexión. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

function originAllowed(req: IncomingMessage, allowed: readonly string[]): boolean {
  const origin = req.headers.origin;
  // Los navegadores siempre envían Origin; sin él es un cliente que no es navegador.
  if (!origin) return true;
  if (allowed.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/**
 * Monta el servidor WebSocket sobre un servidor HTTP existente, en la ruta /ws.
 * Se usa igual en producción y dentro del servidor de desarrollo de Vite.
 */
export function attachWebSocket(server: Server, hub: Hub, opts: AttachOptions = {}) {
  const allowed = opts.allowedOrigins ?? [];
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const alive = new WeakMap<WebSocket, boolean>();
  const maxConnections = opts.maxConnections ?? 300;
  const maxPerIp = opts.maxPerIp ?? 20;
  const perIp = new Map<string, number>();
  let total = 0;

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (pathname !== WS_PATH) return; // otras rutas (p. ej. el HMR de Vite) no son nuestras
    if (!originAllowed(req, allowed)) return reject(socket, '403 Forbidden');
    const ip = clientIp(req, opts.trustedProxies ?? 0);
    opts.debugIp?.({ xff: req.headers['x-forwarded-for'] ?? null, remote: req.socket.remoteAddress, elegida: ip });
    if (total >= maxConnections) return reject(socket, '503 Service Unavailable');
    if ((perIp.get(ip) ?? 0) >= maxPerIp) return reject(socket, '429 Too Many Requests');
    // Se cuenta ya, antes del handshake, para que muchos intentos simultáneos no se cuelen.
    total++;
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      total--;
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n <= 0) perIp.delete(ip);
      else perIp.set(ip, n);
    };
    socket.once('close', release);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.once('close', release);
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    alive.set(ws, true);
    const client = hub.connect({
      send(msg) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
          ws.close(1013, 'Conexión demasiado lenta');
          return;
        }
        ws.send(JSON.stringify(msg));
      },
      close(code, reason) {
        ws.close(code, reason);
      },
    });

    ws.on('pong', () => alive.set(ws, true));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      void client.receive(data.toString());
    });
    ws.on('close', () => client.disconnect());
    ws.on('error', () => ws.terminate());
  });

  // Latido: detecta conexiones muertas (portátil cerrado, red caída) y las libera.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, opts.heartbeatMs ?? 30_000);
  heartbeat.unref();

  return {
    wss,
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.close(1001, 'Servidor reiniciándose');
      wss.close();
    },
  };
}
