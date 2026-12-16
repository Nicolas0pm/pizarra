import { customAlphabet, nanoid } from 'nanoid';
import { LIMITS, type SceneElement } from '../shared/element.ts';
import { PEER_COLORS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, parseClientMessage, type ClientMessage, type ErrorCode, type Peer, type ServerMessage } from '../shared/protocol.ts';
import { shouldAccept } from '../shared/reconcile.ts';
import type { RoomStore } from './store.ts';

/** Lo mínimo que el hub necesita de una conexión: así se prueba sin sockets reales. */
export interface Connection {
  send(msg: ServerMessage): void;
  close(code: number, reason: string): void;
}

export interface HubOptions {
  store: RoomStore;
  saveDelayMs?: number;
  evictDelayMs?: number;
  maxRooms?: number;
  /** Mensajes por segundo sostenidos y ráfaga máxima por conexión. */
  ratePerSecond?: number;
  burst?: number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  now?: () => number;
}

interface Member {
  conn: Connection;
  peer: Peer;
}

interface Room {
  id: string;
  elements: Map<string, SceneElement>;
  members: Map<string, Member>;
  ready: Promise<void>;
  saveTimer: NodeJS.Timeout | null;
  evictTimer: NodeJS.Timeout | null;
  dirty: boolean;
  saving: Promise<void>;
  /** La sala existe: se creó, alguien entró o estaba guardada. Si no, "unirse" la rechaza. */
  known: boolean;
  /** Tamaño JSON de cada elemento y total de la sala (presupuesto de memoria). */
  sizes: Map<string, number>;
  bytes: number;
}

const roomCode = customAlphabet(ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH);

const sizeOf = (el: SceneElement) => JSON.stringify(el).length;

/** Lo borrado no se dibuja: se guarda sin su contenido pesado para ahorrar memoria. */
function slim(el: SceneElement): SceneElement {
  if (!el.isDeleted || (el.points === undefined && el.text === undefined)) return el;
  const { points: _p, text: _t, ...rest } = el;
  return rest;
}

export interface Client {
  readonly id: string;
  /** Procesa un mensaje de texto recibido por el socket. */
  receive(raw: string): Promise<void>;
  /** Llamar cuando el socket se cierra. */
  disconnect(): void;
}

export class Hub {
  private readonly rooms = new Map<string, Room>();
  private readonly store: RoomStore;
  private readonly saveDelayMs: number;
  private readonly evictDelayMs: number;
  private readonly maxRooms: number;
  private readonly ratePerSecond: number;
  private readonly burst: number;
  private readonly log: NonNullable<HubOptions['log']>;
  private readonly now: () => number;
  /** Bytes de todas las salas en memoria. */
  private totalBytes = 0;

  constructor(opts: HubOptions) {
    this.store = opts.store;
    this.saveDelayMs = opts.saveDelayMs ?? 2000;
    this.evictDelayMs = opts.evictDelayMs ?? 5 * 60_000;
    this.maxRooms = opts.maxRooms ?? 200;
    this.ratePerSecond = opts.ratePerSecond ?? 120;
    this.burst = opts.burst ?? 300;
    this.log = opts.log ?? (() => {});
    this.now = opts.now ?? (() => performance.now());
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  stats() {
    let peers = 0;
    for (const r of this.rooms.values()) peers += r.members.size;
    return { rooms: this.rooms.size, peers, bytes: this.totalBytes };
  }

  connect(conn: Connection): Client {
    const id = nanoid(10);
    let room: Room | null = null;
    let peer: Peer | null = null;
    let tokens = this.burst;
    let lastRefill = this.now();
    let drops = 0;
    let lastRateWarning = -Infinity;
    let closed = false;
    // Los mensajes de una conexión se procesan en orden, aunque unirse a la sala sea asíncrono.
    let queue: Promise<void> = Promise.resolve();

    const fail = (code: ErrorCode, message: string) => conn.send({ t: 'error', code, message });

    // Un mensaje cuesta 1 ficha más 1 por cada 16 KiB: limita también el coste de parsear.
    const takeToken = (cost: number): boolean => {
      const now = this.now();
      tokens = Math.min(this.burst, tokens + ((now - lastRefill) / 1000) * this.ratePerSecond);
      lastRefill = now;
      if (tokens >= cost) {
        tokens -= cost;
        return true;
      }
      return false;
    };

    const handle = async (msg: ClientMessage) => {
      if (closed) return;
      if (msg.t === 'join' || msg.t === 'create') {
        if (room) return fail('BAD_MESSAGE', 'Ya estás en una sala');
        let target = msg.t === 'create' ? await this.createRoom() : await this.openRoom(msg.room);
        // Otro cliente pudo descartar la sala mientras cargaba: se vuelve a abrir.
        if (target && this.rooms.get(target.id) !== target) target = await this.openRoom(target.id);
        if (closed) {
          // Se fue mientras cargaba la sala: que no quede abierta para siempre.
          if (target) this.scheduleEvict(target);
          return;
        }
        if (!target) {
          fail('SERVER_BUSY', 'El servidor tiene demasiadas salas abiertas');
          conn.close(1013, 'Servidor ocupado');
          return;
        }
        // Unirse con un código solo funciona si la sala existe (como en un juego por salas).
        if (msg.t === 'join' && !msg.rejoin && !target.known) {
          fail('ROOM_NOT_FOUND', `No existe ninguna sala con el código ${msg.room}`);
          this.scheduleEvict(target);
          conn.close(4004, 'Sala no encontrada');
          return;
        }
        if (target.members.size >= LIMITS.maxPeersPerRoom) {
          fail('ROOM_FULL', 'La sala está llena');
          this.scheduleEvict(target);
          conn.close(1013, 'Sala llena');
          return;
        }
        room = target;
        room.known = true;
        peer = { id, name: msg.name, color: this.pickColor(room, msg.color, id) };
        if (room.evictTimer) {
          clearTimeout(room.evictTimer);
          room.evictTimer = null;
        }
        const others = [...room.members.values()].map((m) => m.peer);
        room.members.set(id, { conn, peer });
        conn.send({ t: 'welcome', you: id, room: room.id, me: peer, elements: [...room.elements.values()], peers: others });
        this.broadcast(room, { t: 'peer', peer }, id);
        this.log(msg.t, { room: room.id, peers: room.members.size });
        return;
      }

      if (!room || !peer) return fail('NOT_JOINED', 'Primero únete a una sala');

      switch (msg.t) {
        case 'profile':
          peer.name = msg.name;
          peer.color = this.pickColor(room, msg.color, id);
          // También a quien lo pidió: puede recibir otro color si el suyo ya está cogido.
          this.broadcast(room, { t: 'peer', peer }, null);
          return;
        case 'pointer':
          this.broadcast(room, { t: 'pointer', id, x: msg.x, y: msg.y }, id);
          return;
        case 'elements': {
          const incoming = this.enforceLimit(room, msg.elements);
          const { accepted, rejected, overBudget } = this.apply(room, incoming);
          if (incoming.length < msg.elements.length || overBudget) {
            fail('ROOM_LIMIT', 'La pizarra está llena: borra cosas o usa otra sala');
          }
          if (accepted.length > 0) {
            this.broadcast(room, { t: 'elements', elements: accepted, from: id }, id);
            this.markDirty(room);
          }
          // Quien envió una versión perdedora recibe la ganadora y converge.
          if (rejected.length > 0) conn.send({ t: 'elements', elements: rejected, from: null });
          return;
        }
      }
    };

    const client: Client = {
      id,
      receive: (raw: string) => {
        if (!takeToken(1 + Math.floor(raw.length / 16_384))) {
          // Solo cuenta el abuso sostenido: se reinicia en cuanto vuelve a haber margen.
          drops++;
          if (drops > 500) {
            closed = true;
            conn.close(1008, 'Demasiados mensajes');
          } else if (this.now() - lastRateWarning > 1000) {
            lastRateWarning = this.now();
            fail('RATE_LIMIT', 'Vas demasiado rápido; algunos cambios se descartaron');
          }
          return queue;
        }
        drops = 0;
        const msg = parseClientMessage(raw);
        if (!msg) {
          fail('BAD_MESSAGE', 'Mensaje inválido');
          return queue;
        }
        queue = queue.then(() => handle(msg)).catch((err: unknown) => {
          this.log('error', { error: String(err) });
          fail('SERVER_BUSY', 'Error interno');
        });
        return queue;
      },
      disconnect: () => {
        closed = true;
        if (!room) return;
        room.members.delete(id);
        this.broadcast(room, { t: 'peer-leave', id }, id);
        this.log('leave', { room: room.id, peers: room.members.size });
        this.scheduleEvict(room);
        room = null;
      },
    };
    return client;
  }

  /** Guarda todas las salas con cambios pendientes (al apagar el servidor). */
  async flushAll(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((r) => this.save(r)));
  }

  private async openRoom(roomId: string): Promise<Room | null> {
    let room = this.rooms.get(roomId);
    if (!room) {
      if (this.rooms.size >= this.maxRooms) return null;
      const elements = new Map<string, SceneElement>();
      room = {
        id: roomId,
        elements,
        members: new Map(),
        ready: this.store.load(roomId).then((saved) => {
          if (saved) room!.known = true;
          for (const el of saved ?? []) this.put(room!, slim(el));
        }),
        known: false,
        saveTimer: null,
        evictTimer: null,
        dirty: false,
        saving: Promise.resolve(),
        sizes: new Map(),
        bytes: 0,
      };
      this.rooms.set(roomId, room);
    }
    try {
      await room.ready;
    } catch (err) {
      this.dropRoom(room);
      throw err;
    }
    return room;
  }

  /** Abre una sala nueva con un código corto que no esté en uso (ni en memoria ni guardado). */
  private async createRoom(): Promise<Room | null> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = roomCode();
      if (this.rooms.has(code)) continue;
      const room = await this.openRoom(code);
      if (!room) return null;
      if (!room.known) return room;
      this.scheduleEvict(room);
    }
    throw new Error('No se pudo generar un código de sala libre');
  }

  /** El color pedido si nadie más de la sala lo usa; si no, el primero libre de la paleta. */
  private pickColor(room: Room, wanted: string, selfId: string): string {
    const used = new Set<string>();
    for (const [id, m] of room.members) if (id !== selfId) used.add(m.peer.color.toLowerCase());
    if (!used.has(wanted.toLowerCase())) return wanted;
    return PEER_COLORS.find((c) => !used.has(c)) ?? wanted;
  }

  private put(room: Room, el: SceneElement): void {
    const size = sizeOf(el);
    const delta = size - (room.sizes.get(el.id) ?? 0);
    room.elements.set(el.id, el);
    room.sizes.set(el.id, size);
    room.bytes += delta;
    this.totalBytes += delta;
  }

  private remove(room: Room, id: string): void {
    const size = room.sizes.get(id) ?? 0;
    room.elements.delete(id);
    room.sizes.delete(id);
    room.bytes -= size;
    this.totalBytes -= size;
  }

  private dropRoom(room: Room): void {
    if (this.rooms.get(room.id) !== room) return;
    this.rooms.delete(room.id);
    this.totalBytes -= room.bytes;
  }

  /**
   * Aplica la regla de convergencia respetando el presupuesto de memoria:
   * un cambio que haga crecer la sala por encima del límite se descarta.
   */
  private apply(room: Room, incoming: SceneElement[]) {
    const accepted: SceneElement[] = [];
    const rejected: SceneElement[] = [];
    let overBudget = false;
    for (const raw of incoming) {
      const current = room.elements.get(raw.id);
      if (raw.version > (current?.version ?? 0) + LIMITS.maxVersionJump) {
        if (current) rejected.push(current);
        continue;
      }
      if (!shouldAccept(current, raw)) {
        if (current) rejected.push(current);
        continue;
      }
      const el = slim(raw);
      const delta = sizeOf(el) - (room.sizes.get(el.id) ?? 0);
      if (delta > 0 && (room.bytes + delta > LIMITS.maxRoomBytes || this.totalBytes + delta > LIMITS.maxTotalBytes)) {
        overBudget = true;
        if (current) rejected.push(current);
        continue;
      }
      this.put(room, el);
      accepted.push(el);
    }
    return { accepted, rejected, overBudget };
  }

  /**
   * Respeta el máximo de elementos por sala. Si hace falta espacio, purga primero
   * los elementos borrados más antiguos; si aun así no cabe, descarta los nuevos.
   */
  private enforceLimit(room: Room, incoming: SceneElement[]): SceneElement[] {
    const newIds = incoming.filter((el) => !room.elements.has(el.id));
    const overflow = room.elements.size + newIds.length - LIMITS.maxElementsPerRoom;
    if (overflow <= 0) return incoming;

    const tombstones = [...room.elements.values()]
      .filter((el) => el.isDeleted)
      .sort((a, b) => a.updated - b.updated)
      .slice(0, overflow);
    for (const el of tombstones) this.remove(room, el.id);

    const free = LIMITS.maxElementsPerRoom - room.elements.size;
    if (free >= newIds.length) return incoming;
    const allowedNew = new Set(newIds.slice(0, Math.max(0, free)).map((el) => el.id));
    return incoming.filter((el) => room.elements.has(el.id) || allowedNew.has(el.id));
  }

  private broadcast(room: Room, msg: ServerMessage, exceptId: string | null): void {
    for (const [memberId, m] of room.members) {
      if (memberId !== exceptId) m.conn.send(msg);
    }
  }

  private markDirty(room: Room): void {
    room.dirty = true;
    if (room.saveTimer) return;
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      void this.save(room);
    }, this.saveDelayMs);
  }

  /** Guardados de una sala en serie: nunca dos escrituras del mismo archivo a la vez. */
  private save(room: Room): Promise<void> {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    room.saving = room.saving.then(async () => {
      if (!room.dirty) return;
      room.dirty = false;
      try {
        await this.store.save(room.id, [...room.elements.values()]);
      } catch (err) {
        room.dirty = true;
        this.log('save-error', { room: room.id, error: String(err) });
      }
    });
    return room.saving;
  }

  private scheduleEvict(room: Room): void {
    if (room.members.size > 0 || room.evictTimer) return;
    // Una sala que nunca existió (código equivocado) no ocupa sitio: se descarta ya.
    if (!room.known && !room.dirty) {
      if (this.rooms.get(room.id) === room) this.dropRoom(room);
      return;
    }
    room.evictTimer = setTimeout(() => {
      room.evictTimer = null;
      if (room.members.size > 0) return;
      void this.save(room).then(() => {
        if (room.members.size > 0) return;
        if (room.dirty) this.scheduleEvict(room); // el guardado falló: reintentar más tarde
        else this.dropRoom(room);
      });
    }, this.evictDelayMs);
  }
}
