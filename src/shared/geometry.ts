import type { Point, SceneElement } from './element.ts';

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function elementBounds(el: SceneElement): Bounds {
  return { minX: el.x, minY: el.y, maxX: el.x + el.width, maxY: el.y + el.height };
}

export function unionBounds(elements: readonly SceneElement[]): Bounds | null {
  if (elements.length === 0) return null;
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const el of elements) {
    const e = elementBounds(el);
    b.minX = Math.min(b.minX, e.minX);
    b.minY = Math.min(b.minY, e.minY);
    b.maxX = Math.max(b.maxX, e.maxX);
    b.maxY = Math.max(b.maxY, e.maxY);
  }
  return b;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distanceToPolyline(p: Point, pts: readonly Point[]): number {
  if (pts.length === 1) return Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1]);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    best = Math.min(best, distanceToSegment(p, pts[i - 1]!, pts[i]!));
  }
  return best;
}

export function diamondPoints(el: SceneElement): Point[] {
  const { x, y, width: w, height: h } = el;
  return [
    [x + w / 2, y],
    [x + w, y + h / 2],
    [x + w / 2, y + h],
    [x, y + h / 2],
  ];
}

function insidePolygon([px, py]: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * ¿El punto (en coordenadas de la escena) toca el elemento?
 * Las figuras sin relleno solo se seleccionan por el borde, como en papel.
 */
export function hitTest(el: SceneElement, p: Point, tolerance: number): boolean {
  if (el.isDeleted) return false;
  const tol = tolerance + el.strokeWidth / 2;
  const b = elementBounds(el);
  if (p[0] < b.minX - tol || p[0] > b.maxX + tol || p[1] < b.minY - tol || p[1] > b.maxY + tol) return false;

  const filled = el.backgroundColor !== 'transparent';
  switch (el.type) {
    case 'text':
      return true;
    case 'rectangle': {
      if (filled) return true;
      const c: Point[] = [
        [b.minX, b.minY],
        [b.maxX, b.minY],
        [b.maxX, b.maxY],
        [b.minX, b.maxY],
        [b.minX, b.minY],
      ];
      return distanceToPolyline(p, c) <= tol;
    }
    case 'diamond': {
      const poly = diamondPoints(el);
      if (filled && insidePolygon(p, poly)) return true;
      return distanceToPolyline(p, [...poly, poly[0]!]) <= tol;
    }
    case 'ellipse': {
      const rx = el.width / 2;
      const ry = el.height / 2;
      if (rx < 1 || ry < 1) return true;
      const nx = (p[0] - (el.x + rx)) / rx;
      const ny = (p[1] - (el.y + ry)) / ry;
      const r = Math.hypot(nx, ny);
      if (filled && r <= 1) return true;
      return Math.abs(r - 1) * Math.min(rx, ry) <= tol;
    }
    case 'line':
    case 'arrow':
    case 'freedraw': {
      const pts = (el.points ?? []).map(([px, py]) => [el.x + px, el.y + py] as Point);
      if (pts.length === 0) return false;
      return distanceToPolyline(p, pts) <= tol;
    }
  }
}

/** Elementos cuyo rectángulo envolvente queda completamente dentro del recuadro. */
export function isInside(el: SceneElement, box: Bounds): boolean {
  const b = elementBounds(el);
  return b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY;
}

export function normalizeBox(a: Point, b: Point): Bounds {
  return {
    minX: Math.min(a[0], b[0]),
    minY: Math.min(a[1], b[1]),
    maxX: Math.max(a[0], b[0]),
    maxY: Math.max(a[1], b[1]),
  };
}

/**
 * Lleva un elemento de su rectángulo actual a otro (redimensionar).
 * Los puntos de líneas y trazos se escalan; el texto escala su tamaño de letra.
 */
export function fitToBounds(el: SceneElement, from: Bounds, to: Bounds): Partial<SceneElement> {
  const fw = Math.max(from.maxX - from.minX, 1e-6);
  const fh = Math.max(from.maxY - from.minY, 1e-6);
  const sx = (to.maxX - to.minX) / fw;
  const sy = (to.maxY - to.minY) / fh;
  const mapX = (x: number) => to.minX + (x - from.minX) * sx;
  const mapY = (y: number) => to.minY + (y - from.minY) * sy;

  const x = mapX(el.x);
  const y = mapY(el.y);
  const width = el.width * sx;
  const height = el.height * sy;

  if (el.type === 'text') {
    const s = Math.max(Math.min(sx, sy), 0.05);
    return { x, y, width: el.width * s, height: el.height * s, fontSize: Math.max(4, (el.fontSize ?? 20) * s) };
  }
  if (el.points) {
    return { x, y, width, height, points: el.points.map(([px, py]) => [px * sx, py * sy] as Point) };
  }
  return { x, y, width, height };
}
