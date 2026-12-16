import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { attachWebSocket } from './attach.ts';
import { Hub } from './hub.ts';
import { FileStore } from './store.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const DATA_DIR = process.env.DATA_DIR ?? path.resolve(here, '../data');
const CLIENT_DIR = path.resolve(here, 'client');
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...data }));

const hub = new Hub({ store: new FileStore(DATA_DIR), log });

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
    "font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const assets = sirv(CLIENT_DIR, {
  single: true,
  etag: true,
  gzip: true,
  brotli: true,
  setHeaders(res, pathname) {
    if (pathname.startsWith('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', 'no-cache');
  },
});

const server = createServer((req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...hub.stats() }));
    return;
  }
  assets(req, res, () => {
    res.writeHead(404);
    res.end('No encontrado');
  });
});

const ws = attachWebSocket(server, hub, {
  allowedOrigins: ALLOWED_ORIGINS,
  // En Render hay un proxy delante: TRUSTED_PROXIES=1.
  trustedProxies: Number(process.env.TRUSTED_PROXIES ?? 0),
  maxConnections: Number(process.env.MAX_CONNECTIONS ?? 300),
  maxPerIp: Number(process.env.MAX_CONNECTIONS_PER_IP ?? 20),
  // DEBUG_IP=1 solo para calibrar TRUSTED_PROXIES tras desplegar; luego quitarlo (registra IPs).
  debugIp: process.env.DEBUG_IP === '1' ? (data) => log('debug-ip', data) : undefined,
});

server.listen(PORT, () => log('listening', { port: PORT, dataDir: DATA_DIR }));

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('shutdown', { signal });
  ws.close();
  server.close();
  await hub.flushAll();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
