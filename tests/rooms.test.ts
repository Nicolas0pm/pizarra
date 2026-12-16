import { describe, expect, it } from 'vitest';
import { PEER_COLORS, ROOM_CODE_ALPHABET, normalizeRoomCode, type ServerMessage } from '../src/shared/protocol';
import { Hub, type Connection } from '../src/server/hub';
import { MemoryStore } from '../src/server/store';
import { el } from './fixtures';

function fakeConn() {
  const sent: ServerMessage[] = [];
  const closed: number[] = [];
  const conn: Connection = { send: (m) => sent.push(m), close: (code) => closed.push(code) };
  const last = <T extends ServerMessage['t']>(t: T) => sent.filter((m) => m.t === t).at(-1) as Extract<ServerMessage, { t: T }> | undefined;
  return { conn, sent, closed, last };
}
const create = (name = 'Ana', color = '#1971c2') => JSON.stringify({ t: 'create', name, color });
const join = (room: string, name = 'Beto', color = '#2f9e44') => JSON.stringify({ t: 'join', room, name, color });

describe('salas con código', () => {
  it('crear da un código corto y otra persona entra con él', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    await hub.connect(a.conn).receive(create());
    const code = a.last('welcome')!.room;
    expect(code).toMatch(new RegExp(`^[${ROOM_CODE_ALPHABET}]{6}$`));
    expect(a.last('welcome')!.me).toMatchObject({ name: 'Ana', color: '#1971c2' });

    const b = fakeConn();
    await hub.connect(b.conn).receive(join(code));
    expect(b.last('welcome')).toMatchObject({ room: code, peers: [{ name: 'Ana' }] });
    expect(a.last('peer')!.peer.name).toBe('Beto');
  });

  it('unirse a un código que no existe falla y no deja la sala abierta', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    await hub.connect(a.conn).receive(join('ZZZZZZ'));
    expect(a.last('error')!.code).toBe('ROOM_NOT_FOUND');
    expect(a.last('welcome')).toBeUndefined();
    expect(a.closed).toEqual([4004]);
    expect(hub.roomCount).toBe(0);
  });

  it('una sala guardada se puede unir; al reconectar (rejoin) se recrea si se perdió', async () => {
    const store = new MemoryStore();
    await store.save('GUARDA', [el()]);
    const hub = new Hub({ store });
    const a = fakeConn();
    await hub.connect(a.conn).receive(join('GUARDA'));
    expect(a.last('welcome')!.elements).toHaveLength(1);

    const b = fakeConn();
    await hub.connect(b.conn).receive(JSON.stringify({ t: 'join', room: 'PERDID', name: 'B', color: '#2f9e44', rejoin: true }));
    expect(b.last('welcome')!.room).toBe('PERDID');
  });

  it('una sala vacía recién creada sigue existiendo mientras no se cierre', async () => {
    const hub = new Hub({ store: new MemoryStore(), evictDelayMs: 60_000 });
    const a = fakeConn();
    const ca = hub.connect(a.conn);
    await ca.receive(create());
    const code = a.last('welcome')!.room;
    ca.disconnect();
    const b = fakeConn();
    await hub.connect(b.conn).receive(join(code));
    expect(b.last('welcome')!.room).toBe(code);
  });

  it('normaliza lo que escribe la persona', () => {
    expect(normalizeRoomCode(' k7p 2qx ')).toBe('K7P2QX');
    expect(normalizeRoomCode('k7p-2qx')).toBe('K7P2QX');
  });
});

describe('colores de participante', () => {
  it('nadie de la sala comparte color', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    await hub.connect(a.conn).receive(create('Ana', '#1971c2'));
    const code = a.last('welcome')!.room;
    const colors = new Set(['#1971c2']);
    for (let i = 0; i < 5; i++) {
      const c = fakeConn();
      await hub.connect(c.conn).receive(join(code, `P${i}`, '#1971c2'));
      colors.add(c.last('welcome')!.me.color);
    }
    expect(colors.size).toBe(6);
    for (const c of colors) expect([...PEER_COLORS, '#1971c2']).toContain(c);
  });

  it('cambiar a un color ocupado asigna otro y se lo confirma a quien lo pidió', async () => {
    const hub = new Hub({ store: new MemoryStore() });
    const a = fakeConn();
    await hub.connect(a.conn).receive(create('Ana', '#1971c2'));
    const b = fakeConn();
    const cb = hub.connect(b.conn);
    await cb.receive(join(a.last('welcome')!.room, 'Beto', '#2f9e44'));
    await cb.receive(JSON.stringify({ t: 'profile', name: 'Beto B', color: '#1971c2' }));
    const mine = b.last('peer')!.peer;
    expect(mine).toMatchObject({ id: cb.id, name: 'Beto B' });
    expect(mine.color).not.toBe('#1971c2');
    expect(a.last('peer')!.peer.color).toBe(mine.color);
  });
});
