import type { SceneElement } from '../shared/element';
import { LIMITS } from '../shared/element';
import { WS_PATH, chunkElements, type ClientMessage, type ServerMessage } from '../shared/protocol';
import { scene } from './scene';
import { shouldAccept } from '../shared/reconcile';
import { clearPointers, setPointer } from './pointers';
import { appStore, showToast, type RemotePeer } from './store';

const FLUSH_MS = 40;
const POINTER_MS = 40;

/**
 * Conexión en tiempo real con la sala.
 * - Agrupa los cambios locales y los envía cada 40 ms (último estado por elemento).
 * - Reconecta con espera exponencial; al volver, reenvía lo que el servidor no tenga.
 */
class Collab {
  private ws: WebSocket | null = null;
  /** Qué hacer al conectar: crear sala o unirse a un código. Tras entrar, siempre "unirse". */
  private intent: { kind: 'create' } | { kind: 'join'; room: string } | null = null;
  /** Ya se entró alguna vez: al reconectar se usa `rejoin` (recrea la sala si el servidor la perdió). */
  private welcomed = false;
  /** Error definitivo (código inexistente, sala llena): no se reintenta. */
  private stopped = false;
  private pending = new Map<string, SceneElement>();
  private flushTimer: number | null = null;
  private pointerTimer: number | null = null;
  private nextPointer: { x: number | null; y: number | null } | null = null;
  private retry = 0;
  private reconnectTimer: number | null = null;

  constructor() {
    scene.onLocalChange((elements) => {
      for (const el of elements) this.pending.set(el.id, el);
      this.scheduleFlush();
    });
  }

  /** Crea una sala nueva; el servidor responde con su código. */
  create(): void {
    this.start({ kind: 'create' }, 'create');
  }

  /** Se une a una sala existente por su código. */
  join(room: string): void {
    this.start({ kind: 'join', room }, 'join');
  }

  /** Vuelve al vestíbulo: se recarga para empezar con el lienzo y el historial limpios. */
  leave(): void {
    this.stopped = true;
    this.ws?.close();
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  }

  private start(intent: NonNullable<Collab['intent']>, busy: 'create' | 'join'): void {
    if (this.intent) return;
    this.intent = intent;
    this.stopped = false;
    appStore.set({ lobby: { busy, error: null } });
    this.open();
  }

  /** Fallo antes de entrar: se vuelve al vestíbulo con el motivo y se deja de reintentar. */
  private backToLobby(error: string): void {
    this.stopped = true;
    this.intent = null;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    appStore.set({ status: 'connecting', lobby: { busy: null, error } });
  }

  sendPointer(x: number | null, y: number | null): void {
    this.nextPointer = { x, y };
    if (this.pointerTimer !== null) return;
    this.pointerTimer = window.setTimeout(() => {
      this.pointerTimer = null;
      if (this.nextPointer) this.send({ t: 'pointer', ...this.nextPointer });
      this.nextPointer = null;
    }, POINTER_MS);
  }

  sendProfile(): void {
    const { name, color } = appStore.get().me;
    this.send({ t: 'profile', name, color });
  }

  private open(): void {
    appStore.set({ status: 'connecting' });
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}${WS_PATH}`);
    this.ws = ws;

    ws.onopen = () => {
      const { name, color } = appStore.get().me;
      const intent = this.intent;
      if (!intent) return;
      const msg: ClientMessage =
        intent.kind === 'create'
          ? { t: 'create', name, color }
          : { t: 'join', room: intent.room, name, color, rejoin: this.welcomed };
      ws.send(JSON.stringify(msg));
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        this.handle(JSON.parse(ev.data) as ServerMessage);
      } catch {
        /* mensaje ilegible: se ignora */
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped) return;
      appStore.set({ status: 'offline', peers: new Map() });
      clearPointers();
      const delay = Math.min(15_000, 500 * 2 ** this.retry) + Math.random() * 300;
      this.retry++;
      this.reconnectTimer = window.setTimeout(() => this.open(), delay);
    };
  }

  /** Reconectar ya (p. ej. al volver la red), sin esperar al temporizador. */
  reconnectNow(): void {
    if (this.ws || this.stopped || !this.intent) return;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.retry = 0;
    this.open();
  }

  private handle(msg: ServerMessage): void {
    switch (msg.t) {
      case 'welcome': {
        this.retry = 0;
        // A partir de aquí, reconectar es volver a esta misma sala.
        this.intent = { kind: 'join', room: msg.room };
        this.welcomed = true;
        history.replaceState(null, '', `#sala=${msg.room}`);
        localStorage.setItem('pizarra:color', msg.me.color);
        const server = new Map(msg.elements.map((el) => [el.id, el]));
        scene.applyRemote(msg.elements);
        // Lo dibujado sin conexión (o más nuevo que lo del servidor) se reenvía.
        for (const el of scene.everything()) {
          const s = server.get(el.id);
          if (!s || shouldAccept(s, el)) this.pending.set(el.id, el);
        }
        const peers = new Map<string, RemotePeer>(msg.peers.map((p) => [p.id, p]));
        appStore.set((s) => ({
          status: 'online',
          peers,
          me: { ...s.me, id: msg.you, color: msg.me.color },
          screen: 'room',
          room: msg.room,
          lobby: { busy: null, error: null },
        }));
        this.scheduleFlush();
        return;
      }
      case 'elements':
        scene.applyRemote(msg.elements);
        return;
      case 'peer':
        // El servidor confirma (o cambia) el propio color si otra persona ya lo usaba.
        if (msg.peer.id === appStore.get().me.id) {
          appStore.set((s) => ({ me: { ...s.me, name: msg.peer.name, color: msg.peer.color } }));
          localStorage.setItem('pizarra:color', msg.peer.color);
          return;
        }
        appStore.set((s) => {
          const peers = new Map(s.peers);
          peers.set(msg.peer.id, msg.peer);
          return { peers };
        });
        return;
      case 'peer-leave':
        appStore.set((s) => {
          const peers = new Map(s.peers);
          peers.delete(msg.id);
          return { peers };
        });
        setPointer(msg.id, null);
        return;
      case 'pointer':
        setPointer(msg.id, msg.x === null || msg.y === null ? null : { x: msg.x, y: msg.y });
        return;
      case 'error':
        if (!this.welcomed && (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL' || msg.code === 'SERVER_BUSY')) {
          this.backToLobby(msg.message);
          return;
        }
        showToast(msg.message);
        // Si el servidor descartó cambios por ir demasiado rápido, se reenvía todo en un momento.
        if (msg.code === 'RATE_LIMIT') this.scheduleResync();
        return;
    }
  }

  private resyncTimer: number | null = null;
  private scheduleResync(): void {
    if (this.resyncTimer !== null) return;
    this.resyncTimer = window.setTimeout(() => {
      this.resyncTimer = null;
      for (const el of scene.everything()) this.pending.set(el.id, el);
      this.scheduleFlush();
    }, 1500);
  }

  private scheduleFlush(): void {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, FLUSH_MS);
  }

  private flush(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || appStore.get().status !== 'online') return;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const elements of chunkElements(all, LIMITS.maxElementsPerMessage)) this.send({ t: 'elements', elements });
  }

  private send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}

export const collab = new Collab();
