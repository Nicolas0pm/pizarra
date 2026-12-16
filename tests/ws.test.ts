import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMessage } from '../src/shared/protocol';
import { attachWebSocket } from '../src/server/attach';
import { Hub } from '../src/server/hub';
import { MemoryStore } from '../src/server/store';
import { el } from './fixtures';

let server: Server;
let detach: () => void;

async function start() {
  server = createServer();
  const ws = attachWebSocket(server, new Hub({ store: new MemoryStore() }));
  detach = ws.close;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as AddressInfo).port;
}

afterEach(async () => {
  detach?.();
  await new Promise((r) => server?.close(r));
});

function client(port: number, origin?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, origin ? { origin } : {});
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on('message', (d) => {
    inbox.push(JSON.parse(d.toString()));
    waiters.splice(0).forEach((w) => w());
  });
  const next = async (t: ServerMessage['t']) => {
    for (;;) {
      const i = inbox.findIndex((m) => m.t === t);
      if (i >= 0) return inbox.splice(i, 1)[0]!;
      await new Promise<void>((r) => waiters.push(r));
    }
  };
  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('unexpected-response', (_req, res) => reject(new Error(String(res.statusCode))));
    ws.once('error', reject);
  });
  return { ws, next, opened };
}

describe('WebSocket de extremo a extremo', () => {
  it('dos clientes en la misma sala se ven y comparten cambios', async () => {
    const port = await start();
    const a = client(port);
    const b = client(port);
    await Promise.all([a.opened, b.opened]);
    a.ws.send(JSON.stringify({ t: 'create', name: 'Ana', color: '#1971c2' }));
    const welcome = (await a.next('welcome')) as Extract<ServerMessage, { t: 'welcome' }>;
    b.ws.send(JSON.stringify({ t: 'join', room: welcome.room, name: 'Beto', color: '#2f9e44' }));
    await b.next('welcome');
    expect(await a.next('peer')).toMatchObject({ peer: { name: 'Beto' } });

    const shape = el();
    b.ws.send(JSON.stringify({ t: 'elements', elements: [shape] }));
    expect(await a.next('elements')).toMatchObject({ elements: [shape] });

    b.ws.close();
    expect(await a.next('peer-leave')).toMatchObject({ t: 'peer-leave' });
    a.ws.close();
  });

  it('rechaza orígenes de otros sitios', async () => {
    const port = await start();
    const evil = client(port, 'https://sitio-malo.example');
    await expect(evil.opened).rejects.toThrow('403');
  });
});
