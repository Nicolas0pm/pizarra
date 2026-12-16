import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { LIMITS, elementSchema } from '../src/shared/element';
import { chunkElements, type ServerMessage } from '../src/shared/protocol';
import { clientIp } from '../src/server/attach';
import { Hub, type Connection } from '../src/server/hub';
import { MemoryStore, type RoomStore } from '../src/server/store';
import { layoutDiagram } from '../src/mcp/shapes';
import { el } from './fixtures';

function fakeConn() {
  const sent: ServerMessage[] = [];
  const closed: number[] = [];
  const conn: Connection = { send: (m) => sent.push(m), close: (code) => closed.push(code) };
  return { conn, sent, closed };
}
const join = (room = 'sala-dura') => JSON.stringify({ t: 'join', room, name: 'Ana', color: '#1971c2', rejoin: true });

describe('esquema de elementos', () => {
  it('no permite puntos en un texto ni texto en un trazo', () => {
    expect(elementSchema.safeParse(el({ type: 'text', text: 'hola', points: [[0, 0]] })).success).toBe(false);
    expect(elementSchema.safeParse(el({ type: 'freedraw', points: [[0, 0]], text: 'x' })).success).toBe(false);
    expect(elementSchema.safeParse(el({ type: 'freedraw', points: [[0, 0]] })).success).toBe(true);
  });
});

describe('presupuesto de memoria', () => {
  it('rechaza lo que haga crecer la sala por encima del máximo de bytes', async () => {
    const hub = new Hub({ store: new MemoryStore(), ratePerSecond: 1e9, burst: 1e9 });
    const a = fakeConn();
    const c = hub.connect(a.conn);
    await c.receive(join());
    const points = Array.from({ length: LIMITS.maxPoints }, (_, i) => [i, i] as [number, number]);
    for (let i = 0; i < 200; i++) {
      await c.receive(JSON.stringify({ t: 'elements', elements: [el({ type: 'freedraw', points, width: 2000, height: 2000 })] }));
    }
    expect(hub.stats().bytes).toBeLessThanOrEqual(LIMITS.maxRoomBytes);
    expect(a.sent.some((m) => m.t === 'error' && m.code === 'ROOM_LIMIT')).toBe(true);
  });

  it('guarda lo borrado sin su contenido pesado', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const b = fakeConn();
    await hub.connect(a.conn).receive(join());
    const cb = hub.connect(b.conn);
    await cb.receive(join());
    const stroke = el({ type: 'freedraw', points: [[0, 0], [5, 5]], version: 1 });
    await cb.receive(JSON.stringify({ t: 'elements', elements: [stroke] }));
    await cb.receive(JSON.stringify({ t: 'elements', elements: [{ ...stroke, version: 2, isDeleted: true }] }));
    const last = a.sent.filter((m) => m.t === 'elements').at(-1) as Extract<ServerMessage, { t: 'elements' }>;
    expect(last.elements[0]).toMatchObject({ isDeleted: true });
    expect(last.elements[0]!.points).toBeUndefined();
  });

  it('no deja saltar la versión para congelar un elemento', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const c = hub.connect(a.conn);
    await c.receive(join());
    await c.receive(JSON.stringify({ t: 'elements', elements: [el({ version: Number.MAX_SAFE_INTEGER })] }));
    expect(a.sent.filter((m) => m.t === 'elements')).toHaveLength(0);
  });
});

describe('ciclo de vida de las salas', () => {
  it('cierra la conexión cuando la sala está llena', async () => {
    const hub = new Hub({ store: new MemoryStore(), maxRooms: 0 });
    const a = fakeConn();
    await hub.connect(a.conn).receive(join());
    expect(a.closed).toEqual([1013]);
  });

  it('no deja salas abiertas si alguien se va mientras carga', async () => {
    let release!: () => void;
    const slow: RoomStore = {
      load: () => new Promise((r) => (release = () => r(null))),
      save: async () => {},
    };
    const hub = new Hub({ store: slow, evictDelayMs: 0 });
    const a = fakeConn();
    const c = hub.connect(a.conn);
    const pending = c.receive(join());
    await new Promise((r) => setTimeout(r, 0)); // deja que empiece la carga
    c.disconnect();
    release();
    await pending;
    await new Promise((r) => setTimeout(r, 10));
    expect(hub.roomCount).toBe(0);
  });
});

describe('IP del cliente', () => {
  const req = (xff?: string) => ({ socket: { remoteAddress: '10.0.0.1' }, headers: xff ? { 'x-forwarded-for': xff } : {} }) as unknown as IncomingMessage;
  it('sin proxy usa la IP directa e ignora la cabecera', () => {
    expect(clientIp(req('1.2.3.4'), 0)).toBe('10.0.0.1');
  });
  it('con un proxy toma la última IP (la que añadió el proxy), no la inventada', () => {
    expect(clientIp(req('6.6.6.6, 1.2.3.4'), 1)).toBe('1.2.3.4');
  });
});

describe('utilidades', () => {
  it('chunkElements respeta número y bytes', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ i, pad: 'x'.repeat(100) }));
    expect(chunkElements(items, 3).map((c) => c.length)).toEqual([3, 3, 3, 1]);
    expect(chunkElements(items, 100, 250).every((c) => c.length <= 2)).toBe(true);
  });
  it('layoutDiagram ignora ids repetidos y autoconexiones', () => {
    const { warnings, edges } = layoutDiagram(
      [{ id: 'a', texto: 'A' }, { id: 'a', texto: 'otra A' }, { id: 'b', texto: 'B' }],
      [{ de: 'a', a: 'a' }, { de: 'a', a: 'b' }, { de: 'a', a: 'zzz' }],
      { direccion: 'derecha', origin: { x: 0, y: 0 }, z: 1 },
    );
    expect(edges).toBe(1);
    expect(warnings).toHaveLength(3);
  });
});
