import { z } from 'zod';
import { LIMITS, elementSchema, type SceneElement } from './element.ts';

export const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

/** Códigos de sala cortos para dictarlos o escribirlos: sin 0/O ni 1/I/L. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

/** Normaliza lo que escribe una persona ("k7p 2qx" → "K7P2QX"). */
export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

/** Colores de participante: cada persona de una sala recibe uno distinto. */
export const PEER_COLORS = [
  '#e8590c', '#1971c2', '#2f9e44', '#9c36b5', '#c2255c', '#0c8599',
  '#f08c00', '#5f3dc4', '#e03131', '#087f5b', '#1864ab', '#a61e4d',
] as const;
export const WS_PATH = '/ws';
export const MAX_MESSAGE_BYTES = 256 * 1024;

const name = z.string().trim().min(1).max(LIMITS.maxNameLength);
const peerColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** Mensajes cliente → servidor. */
export const clientMessageSchema = z.discriminatedUnion('t', [
  /** Unirse a una sala existente. `rejoin` (al reconectar) la recrea si el servidor la perdió. */
  z.object({ t: z.literal('join'), room: z.string().regex(ROOM_ID_RE), name, color: peerColor, rejoin: z.boolean().optional() }),
  /** Crear una sala nueva: el servidor elige el código. */
  z.object({ t: z.literal('create'), name, color: peerColor }),
  z.object({ t: z.literal('profile'), name, color: peerColor }),
  z.object({ t: z.literal('elements'), elements: z.array(elementSchema).min(1).max(LIMITS.maxElementsPerMessage) }),
  z.object({
    t: z.literal('pointer'),
    x: z.number().finite().nullable(),
    y: z.number().finite().nullable(),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export interface Peer {
  id: string;
  name: string;
  color: string;
}

/** Mensajes servidor → cliente. */
export type ServerMessage =
  | { t: 'welcome'; you: string; room: string; me: Peer; elements: SceneElement[]; peers: Peer[] }
  | { t: 'elements'; elements: SceneElement[]; from: string | null }
  | { t: 'peer'; peer: Peer }
  | { t: 'peer-leave'; id: string }
  | { t: 'pointer'; id: string; x: number | null; y: number | null }
  | { t: 'error'; code: ErrorCode; message: string };

export type ErrorCode = 'ROOM_NOT_FOUND' | 'BAD_MESSAGE' | 'NOT_JOINED' | 'ROOM_FULL' | 'ROOM_LIMIT' | 'RATE_LIMIT' | 'SERVER_BUSY';

export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = clientMessageSchema.safeParse(data);
  return result.success ? result.data : null;
}

/** Parte una lista de elementos en lotes que respetan el máximo por mensaje (en número y en bytes). */
export function chunkElements<T>(elements: readonly T[], maxCount: number, maxBytes = MAX_MESSAGE_BYTES - 8 * 1024): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const el of elements) {
    const size = JSON.stringify(el).length + 1;
    if (current.length > 0 && (current.length >= maxCount || bytes + size > maxBytes)) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(el);
    bytes += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
