import { z } from 'zod';

/** Límites compartidos por cliente y servidor. */
/**
 * Pensados para una instancia gratuita de 512 MB: además del número de elementos,
 * el servidor limita los bytes por sala y en total (ver hub.ts).
 */
export const LIMITS = {
  maxElementsPerRoom: 3000,
  maxPoints: 2000,
  maxTextLength: 2000,
  maxElementsPerMessage: 200,
  /** Tamaño JSON máximo de una sala y de todas las salas en memoria. */
  maxRoomBytes: 3_000_000,
  maxTotalBytes: 40_000_000,
  /** Lo máximo que una versión puede saltar de golpe (evita "congelar" un elemento). */
  maxVersionJump: 1_000_000,
  maxCoordinate: 1_000_000,
  maxNameLength: 32,
  maxPeersPerRoom: 30,
} as const;

export const ELEMENT_TYPES = ['rectangle', 'ellipse', 'diamond', 'line', 'arrow', 'freedraw', 'text'] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export const FILL_STYLES = ['hachure', 'cross-hatch', 'solid'] as const;
export type FillStyle = (typeof FILL_STYLES)[number];

const coord = z.number().finite().min(-LIMITS.maxCoordinate).max(LIMITS.maxCoordinate);
const size = z.number().finite().min(0).max(LIMITS.maxCoordinate);
const color = z.string().regex(/^(#[0-9a-fA-F]{6}|transparent)$/);

export const elementSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{6,32}$/),
  type: z.enum(ELEMENT_TYPES),
  x: coord,
  y: coord,
  width: size,
  height: size,
  /** Orden de apilado: mayor = encima. Se sincroniza para que todos vean el mismo orden. */
  z: z.number().finite(),
  strokeColor: color,
  backgroundColor: color,
  fillStyle: z.enum(FILL_STYLES),
  strokeWidth: z.number().finite().min(0.5).max(16),
  roughness: z.number().finite().min(0).max(3),
  opacity: z.number().finite().min(0.1).max(1),
  seed: z.number().int().min(0).max(2 ** 31),
  /** Se incrementa en cada cambio; gana la versión más alta. */
  version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /** Desempate determinista cuando dos clientes llegan a la misma versión. */
  versionNonce: z.number().int().min(0).max(2 ** 31),
  isDeleted: z.boolean(),
  updated: z.number().finite(),
  /** Para line/arrow/freedraw: puntos relativos a (x, y). */
  points: z.array(z.tuple([coord, coord])).max(LIMITS.maxPoints).optional(),
  text: z.string().max(LIMITS.maxTextLength).optional(),
  fontSize: z.number().finite().min(4).max(400).optional(),
}).refine(
  // Cada tipo solo lleva sus campos: un elemento no puede cargar puntos y texto a la vez.
  (el) =>
    (el.points === undefined || el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw') &&
    (el.text === undefined || el.type === 'text'),
  { message: 'Campos no válidos para este tipo de elemento' },
);

export type SceneElement = z.infer<typeof elementSchema>;
export type Point = [number, number];

export const isLinear = (el: Pick<SceneElement, 'type'>): boolean =>
  el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw';

export const randomInt = (): number => Math.floor(Math.random() * 2 ** 31);

/** Devuelve una copia con la versión incrementada y un nonce nuevo. */
export function bump(el: SceneElement, changes: Partial<SceneElement> = {}): SceneElement {
  return {
    ...el,
    ...changes,
    version: el.version + 1,
    versionNonce: randomInt(),
    updated: Date.now(),
  };
}

/** Recalcula width/height (y normaliza el origen) de un elemento con puntos. */
export function normalizePoints(el: SceneElement): SceneElement {
  if (!el.points || el.points.length === 0) return el;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of el.points) {
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }
  return {
    ...el,
    x: el.x + minX,
    y: el.y + minY,
    width: maxX - minX,
    height: maxY - minY,
    points: el.points.map(([px, py]) => [px - minX, py - minY] as Point),
  };
}
