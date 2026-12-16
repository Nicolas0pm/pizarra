import { nanoid } from 'nanoid';
import { normalizePoints, randomInt, type ElementType, type FillStyle, type SceneElement } from '../shared/element.ts';
import { unionBounds } from '../shared/geometry.ts';

export interface StyleInput {
  color?: string;
  fondo?: string;
  relleno?: FillStyle;
  grosor?: number;
  trazo?: 'limpio' | 'natural' | 'garabato';
}

const ROUGHNESS = { limpio: 0, natural: 1, garabato: 2 } as const;
const LINE_HEIGHT = 1.25;

export function base(type: ElementType, x: number, y: number, z: number, style: StyleInput = {}): SceneElement {
  return {
    id: nanoid(16),
    type,
    x,
    y,
    width: 0,
    height: 0,
    z,
    strokeColor: style.color ?? '#1e1e1e',
    backgroundColor: style.fondo ?? 'transparent',
    fillStyle: style.relleno ?? 'hachure',
    strokeWidth: style.grosor ?? 2,
    roughness: ROUGHNESS[style.trazo ?? 'natural'],
    opacity: 1,
    seed: randomInt() || 1,
    version: 1,
    versionNonce: randomInt(),
    isDeleted: false,
    updated: Date.now(),
  };
}

/** Sin canvas en Node: estimación del ancho de la letra Caveat (~0.5 em por carácter). */
export function textSize(text: string, fontSize: number) {
  const lines = text.split('\n');
  const longest = Math.max(...lines.map((l) => l.length), 1);
  return { width: Math.ceil(longest * fontSize * 0.5), height: Math.ceil(lines.length * fontSize * LINE_HEIGHT) };
}

export function text(t: string, x: number, y: number, z: number, fontSize: number, style: StyleInput = {}): SceneElement {
  return { ...base('text', x, y, z, { ...style, fondo: 'transparent' }), text: t, fontSize, ...textSize(t, fontSize) };
}

export function centeredText(t: string, box: { x: number; y: number; width: number; height: number }, z: number, fontSize: number, style: StyleInput = {}) {
  const size = textSize(t, fontSize);
  return text(t, box.x + (box.width - size.width) / 2, box.y + (box.height - size.height) / 2, z, fontSize, style);
}

export function line(type: 'line' | 'arrow', from: [number, number], to: [number, number], z: number, style: StyleInput = {}): SceneElement {
  return normalizePoints({
    ...base(type, from[0], from[1], z, { ...style, fondo: 'transparent' }),
    points: [
      [0, 0],
      [to[0] - from[0], to[1] - from[1]],
    ],
  });
}

/** Dónde empezar a dibujar algo nuevo sin tapar lo que ya hay: a la derecha del contenido. */
export function freeSpot(existing: SceneElement[]): { x: number; y: number } {
  const b = unionBounds(existing);
  if (!b) return { x: 100, y: 100 };
  // Si ya no cabe a la derecha, debajo de todo.
  if (b.maxX > 200_000) return { x: Math.round(b.minX), y: Math.round(b.maxY + 120) };
  return { x: Math.round(b.maxX + 120), y: Math.round(b.minY) };
}

/* ---------- Diagramas ---------- */

export type NodeShape = 'rectangulo' | 'elipse' | 'rombo';
export interface DiagramNode {
  id: string;
  texto: string;
  forma?: NodeShape;
  fondo?: string;
}
export interface DiagramEdge {
  de: string;
  a: string;
  texto?: string;
}

const SHAPE: Record<NodeShape, ElementType> = { rectangulo: 'rectangle', elipse: 'ellipse', rombo: 'diamond' };

/**
 * Coloca los nodos por niveles (el nivel de un nodo es la longitud del camino más largo
 * desde una raíz) y conecta con flechas de borde a borde.
 */
export function layoutDiagram(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  opts: { direccion: 'derecha' | 'abajo'; origin: { x: number; y: number }; z: number; estilo?: StyleInput },
): { elements: SceneElement[]; warnings: string[]; edges: number } {
  const warnings: string[] = [];
  const byId = new Map<string, DiagramNode>();
  for (const n of nodes) {
    if (byId.has(n.id)) warnings.push(`Nodo "${n.id}" repetido: se usa solo el primero`);
    else byId.set(n.id, n);
  }
  nodes = [...byId.values()];
  const valid = edges.filter((e) => {
    if (!byId.has(e.de) || !byId.has(e.a)) {
      warnings.push(`Conexión ${e.de} → ${e.a} ignorada: nodo inexistente`);
      return false;
    }
    if (e.de === e.a) {
      warnings.push(`Conexión ${e.de} → ${e.a} ignorada: un nodo no puede conectarse consigo mismo`);
      return false;
    }
    return true;
  });

  // Niveles con relajación acotada (tolera ciclos sin colgarse).
  const level = new Map(nodes.map((n) => [n.id, 0]));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const e of valid) {
      if (e.de === e.a) continue;
      const next = level.get(e.de)! + 1;
      if (next > level.get(e.a)! && next < nodes.length) {
        level.set(e.a, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const fontSize = 24;
  const sizes = new Map(
    nodes.map((n) => {
      const t = textSize(n.texto, fontSize);
      const shape = n.forma ?? 'rectangulo';
      const pad = shape === 'rectangulo' ? 1.0 : 1.5;
      return [n.id, { width: Math.max(160, t.width * pad + 48), height: Math.max(80, t.height * pad + 36) }];
    }),
  );

  const columns = new Map<number, DiagramNode[]>();
  for (const n of nodes) {
    const l = level.get(n.id)!;
    columns.set(l, [...(columns.get(l) ?? []), n]);
  }

  const horizontal = opts.direccion === 'derecha';
  const gapMain = 110;
  const gapCross = 50;
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>();
  const levels = [...columns.keys()].sort((a, b) => a - b);

  // Tamaño de cada nivel en el eje principal y longitud total de cada nivel en el eje cruzado.
  let mainPos = horizontal ? opts.origin.x : opts.origin.y;
  const crossLengths = levels.map((l) =>
    columns.get(l)!.reduce((acc, n) => acc + (horizontal ? sizes.get(n.id)!.height : sizes.get(n.id)!.width) + gapCross, -gapCross),
  );
  const maxCross = Math.max(...crossLengths);

  levels.forEach((l, li) => {
    const col = columns.get(l)!;
    const depth = Math.max(...col.map((n) => (horizontal ? sizes.get(n.id)!.width : sizes.get(n.id)!.height)));
    let crossPos = (horizontal ? opts.origin.y : opts.origin.x) + (maxCross - crossLengths[li]!) / 2;
    for (const n of col) {
      const s = sizes.get(n.id)!;
      const box = horizontal
        ? { x: mainPos + (depth - s.width) / 2, y: crossPos, ...s }
        : { x: crossPos, y: mainPos + (depth - s.height) / 2, ...s };
      boxes.set(n.id, box);
      crossPos += (horizontal ? s.height : s.width) + gapCross;
    }
    mainPos += depth + gapMain;
  });

  let z = opts.z;
  const elements: SceneElement[] = [];
  for (const n of nodes) {
    const box = boxes.get(n.id)!;
    const shape = base(SHAPE[n.forma ?? 'rectangulo'], box.x, box.y, z++, { ...opts.estilo, fondo: n.fondo ?? opts.estilo?.fondo });
    elements.push({ ...shape, width: box.width, height: box.height });
    elements.push(centeredText(n.texto, box, z++, fontSize, { color: opts.estilo?.color }));
  }

  for (const e of valid) {
    const a = boxes.get(e.de)!;
    const b = boxes.get(e.a)!;
    const ca: [number, number] = [a.x + a.width / 2, a.y + a.height / 2];
    const cb: [number, number] = [b.x + b.width / 2, b.y + b.height / 2];
    const from = edgePoint(a, cb);
    const to = edgePoint(b, ca);
    elements.push(line('arrow', from, to, z++, { color: opts.estilo?.color }));
    if (e.texto) {
      const size = textSize(e.texto, 18);
      elements.push(text(e.texto, (from[0] + to[0]) / 2 - size.width / 2, (from[1] + to[1]) / 2 - size.height - 4, z++, 18, { color: '#495057' }));
    }
  }
  return { elements, warnings, edges: valid.length };
}

/** Punto del borde de la caja en dirección a `target` (con un pequeño margen). */
function edgePoint(box: { x: number; y: number; width: number; height: number }, target: [number, number]): [number, number] {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = target[0] - cx;
  const dy = target[1] - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const sx = Math.abs(dx) / (box.width / 2 + 8);
  const sy = Math.abs(dy) / (box.height / 2 + 8);
  const k = 1 / Math.max(sx, sy);
  return [cx + dx * k, cy + dy * k];
}
