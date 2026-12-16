import { describe, expect, it } from 'vitest';
import { LIMITS } from '../src/shared/element';
import type { ServerMessage } from '../src/shared/protocol';
import { Hub, type Connection } from '../src/server/hub';
import { MemoryStore } from '../src/server/store';
import { el } from './fixtures';

function fakeConn() {
  const sent: ServerMessage[] = [];
  const closed: { code: number; reason: string }[] = [];
  const conn: Connection = { send: (m) => sent.push(m), close: (code, reason) => closed.push({ code, reason }) };
  return { conn, sent, closed, last: <T extends ServerMessage['t']>(t: T) => sent.filter((m) => m.t === t).at(-1) as Extract<ServerMessage, { t: T }> | undefined };
}

// rejoin: entra aunque la sala no exista todavía (estos tests no van del vestíbulo).
const join = (room = 'sala-prueba') => JSON.stringify({ t: 'join', room, name: 'Ana', color: '#1971c2', rejoin: true });

describe('Hub', () => {
  it('da la bienvenida con los elementos y compañeros, y avisa a los demás', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const b = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive(join());
    const cb = hub.connect(b.conn);
    await cb.receive(join());

    expect(a.last('welcome')).toMatchObject({ elements: [], peers: [] });
    expect(b.last('welcome')!.peers).toHaveLength(1);
    expect(a.last('peer')!.peer.id).toBe(cb.id);
  });

  it('reenvía los cambios al resto pero no a quien los envía', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const b = fakeConn();
    const ca = hub.connect(a.conn);
    const cb = hub.connect(b.conn);
    await ca.receive(join());
    await cb.receive(join());
    const shape = el();
    await ca.receive(JSON.stringify({ t: 'elements', elements: [shape] }));
    expect(b.last('elements')).toEqual({ t: 'elements', elements: [shape], from: ca.id });
    expect(a.last('elements')).toBeUndefined();
  });

  it('devuelve la versión ganadora a quien envió una vieja', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive(join());
    const v2 = el({ version: 2 });
    await ca.receive(JSON.stringify({ t: 'elements', elements: [v2] }));
    await ca.receive(JSON.stringify({ t: 'elements', elements: [{ ...v2, version: 1, x: 500 }] }));
    expect(a.last('elements')).toEqual({ t: 'elements', elements: [v2], from: null });
  });

  it('rechaza mensajes inválidos y acciones antes de unirse', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive('no es json');
    expect(a.last('error')!.code).toBe('BAD_MESSAGE');
    await ca.receive(JSON.stringify({ t: 'elements', elements: [el({ x: Number.MAX_VALUE })] }));
    expect(a.last('error')!.code).toBe('BAD_MESSAGE');
    await ca.receive(JSON.stringify({ t: 'pointer', x: 1, y: 1 }));
    expect(a.last('error')!.code).toBe('NOT_JOINED');
    await ca.receive(JSON.stringify({ t: 'join', room: '../../etc', name: 'x', color: '#000000' }));
    expect(a.last('error')!.code).toBe('BAD_MESSAGE');
  });

  it('persiste y recupera la sala', async () => {
    const store = new MemoryStore();
    const hub = new Hub({ store, saveDelayMs: 0 });
    const a = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive(join());
    const shape = el();
    await ca.receive(JSON.stringify({ t: 'elements', elements: [shape] }));
    await hub.flushAll();
    expect(store.data.get('sala-prueba')).toEqual([shape]);

    const hub2 = new Hub({ store });
    const b = fakeConn();
    await hub2.connect(b.conn).receive(join());
    expect(b.last('welcome')!.elements).toEqual([shape]);
  });

  it('limita los mensajes por segundo y cierra a quien abusa', async () => {
    let now = 0;
    const hub = new Hub({ store: new MemoryStore(), ratePerSecond: 10, burst: 5, now: () => now });
    const a = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive(join());
    for (let i = 0; i < 10; i++) await ca.receive(JSON.stringify({ t: 'pointer', x: i, y: i }));
    expect(a.last('error')!.code).toBe('RATE_LIMIT');
    for (let i = 0; i < 600; i++) await ca.receive('{}');
    expect(a.closed[0]?.code).toBe(1008);
    now += 10_000;
  });

  it('respeta el máximo de elementos purgando primero los borrados', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive(join());
    const batch = LIMITS.maxElementsPerMessage;
    const total = LIMITS.maxElementsPerRoom;
    for (let i = 0; i < total; i += batch) {
      const els = Array.from({ length: batch }, (_, j) => el({ isDeleted: i + j < 10 }));
      await ca.receive(JSON.stringify({ t: 'elements', elements: els }));
    }
    // 10 borrados se purgan para hacer sitio a 10 nuevos; el 11.º no cabe.
    await ca.receive(JSON.stringify({ t: 'elements', elements: Array.from({ length: 11 }, () => el()) }));
    expect(a.last('error')!.code).toBe('ROOM_LIMIT');
  });

  it('avisa cuando alguien se va', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    const b = fakeConn();
    const ca = hub.connect(a.conn);
    const cb = hub.connect(b.conn);
    await ca.receive(join());
    await cb.receive(join());
    cb.disconnect();
    expect(a.last('peer-leave')).toEqual({ t: 'peer-leave', id: cb.id });
  });
});
