import { WebSocket } from 'ws';
import type { SceneElement } from '../shared/element.ts';
import { LIMITS } from '../shared/element.ts';
import { ROOM_ID_RE, WS_PATH, chunkElements, type ClientMessage, type ServerMessage } from '../shared/protocol.ts';
import { mergeInto } from '../shared/reconcile.ts';

/** Un participante más de la sala, pero controlado por un asistente a través de MCP. */
export class BoardClient {
  readonly elements = new Map<string, SceneElement>();
  private ws: WebSocket | null = null;
  private joined = false;
  room = '';
  baseUrl = '';
  lastError: string | null = null;

  get connected(): boolean {
    return this.joined && this.ws?.readyState === WebSocket.OPEN;
  }

  get link(): string {
    return `${this.baseUrl}/#sala=${this.room}`;
  }

  /** Se une a la sala `room`; con `null` crea una nueva y el servidor le da código. */
  async connect(baseUrl: string, room: string | null, name: string, color: string): Promise<void> {
    if (room !== null && !ROOM_ID_RE.test(room)) throw new Error('El código de sala debe tener 6-40 caracteres: letras, números, - o _');
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('La URL debe empezar por http:// o https://');
    this.close();
    this.elements.clear();
    this.baseUrl = url.origin;
    this.room = room ?? '';

    const wsUrl = `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}${WS_PATH}`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          ws.terminate();
          reject(err);
        } else resolve();
      };
      const timer = setTimeout(() => done(new Error(`Sin respuesta de ${wsUrl} (¿está arrancada la pizarra?)`)), 15_000);
      // Listener permanente: un error sin manejar tumbaría el proceso MCP.
      ws.on('error', (err) => {
        this.lastError = err.message;
        done(new Error(`No se pudo conectar a ${wsUrl}: ${err.message}`));
      });
      ws.on('close', (_code, reason) => {
        if (this.ws === ws) this.joined = false;
        done(new Error(`La pizarra cerró la conexión${reason.length ? `: ${reason.toString()}` : ''}`));
      });
      ws.on('message', (data) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(data.toString()) as ServerMessage;
        } catch {
          return;
        }
        if (msg.t === 'welcome') {
          this.room = msg.room;
          mergeInto(this.elements, msg.elements);
          this.joined = true;
          done();
        } else if (msg.t === 'elements') {
          mergeInto(this.elements, msg.elements);
        } else if (msg.t === 'error') {
          this.lastError = msg.message;
          if (!this.joined) done(new Error(msg.message));
        }
      });
      ws.once('open', () => this.send(room === null ? { t: 'create', name, color } : { t: 'join', room, name, color }));
    });
  }

  visible(): SceneElement[] {
    return [...this.elements.values()].filter((e) => !e.isDeleted).sort((a, b) => a.z - b.z);
  }

  maxZ(): number {
    let z = 0;
    for (const e of this.elements.values()) z = Math.max(z, e.z);
    return z;
  }

  /** Último error del servidor (p. ej. límite de elementos), una sola vez. */
  takeError(): string | null {
    const e = this.lastError;
    this.lastError = null;
    return e;
  }

  publish(elements: SceneElement[]): void {
    if (!this.connected) throw new Error('No hay sala abierta o se perdió la conexión: usa pizarra_abrir_sala');
    mergeInto(this.elements, elements);
    for (const chunk of chunkElements(elements, LIMITS.maxElementsPerMessage)) this.send({ t: 'elements', elements: chunk });
  }

  pointer(x: number | null, y: number | null): void {
    if (this.connected) this.send({ t: 'pointer', x, y });
  }

  close(): void {
    this.joined = false;
    this.ws?.close();
    this.ws = null;
  }

  private send(msg: ClientMessage): void {
    this.ws?.send(JSON.stringify(msg));
  }
}
