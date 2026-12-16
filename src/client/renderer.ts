import { getStroke } from 'perfect-freehand';
import rough from 'roughjs';
import type { Drawable, Options } from 'roughjs/bin/core';
import type { RoughCanvas } from 'roughjs/bin/canvas';
import type { Point, SceneElement } from '../shared/element';
import { elementBounds, unionBounds, type Bounds } from '../shared/geometry';
import type { RemotePeer, Viewport } from './store';

export const FONT_FAMILY = "Caveat, 'Comic Sans MS', 'Segoe Print', cursive";
export const LINE_HEIGHT = 1.25;
export const SELECTION_COLOR = '#3b5bdb';
export const HANDLE_SIZE = 9;

const generator = rough.generator();

type Cached = { version: number; nonce: number; drawables: Drawable[]; path?: Path2D };
const cache = new Map<string, Cached>();

function roughOptions(el: SceneElement): Options {
  const filled = el.backgroundColor !== 'transparent';
  return {
    seed: el.seed || 1,
    roughness: el.roughness,
    bowing: el.roughness > 0 ? 1 : 0,
    stroke: el.strokeColor,
    strokeWidth: el.strokeWidth,
    fill: filled ? el.backgroundColor : undefined,
    fillStyle: el.fillStyle,
    fillWeight: el.strokeWidth / 2,
    hachureGap: el.strokeWidth * 4 + 2,
    disableMultiStroke: el.roughness === 0,
    preserveVertices: el.roughness < 2,
  };
}

/** Punta de flecha: dos trazos desde el extremo final. */
export function arrowHead(points: readonly Point[], strokeWidth: number): [Point, Point, Point] | null {
  if (points.length < 2) return null;
  const tip = points[points.length - 1]!;
  // Busca un punto anterior lo bastante lejos para que la dirección sea estable.
  let prev = points[points.length - 2]!;
  for (let i = points.length - 2; i >= 0; i--) {
    prev = points[i]!;
    if (Math.hypot(tip[0] - prev[0], tip[1] - prev[1]) > 8) break;
  }
  const len = Math.hypot(tip[0] - prev[0], tip[1] - prev[1]);
  if (len < 1) return null;
  const size = Math.min(16 + strokeWidth * 3, len * 0.6);
  const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
  const spread = Math.PI / 7;
  return [
    [tip[0] - size * Math.cos(angle - spread), tip[1] - size * Math.sin(angle - spread)],
    tip,
    [tip[0] - size * Math.cos(angle + spread), tip[1] - size * Math.sin(angle + spread)],
  ];
}

function freedrawPath(el: SceneElement): Path2D {
  const outline = getStroke(el.points ?? [], {
    size: el.strokeWidth * 2.5 + 2,
    thinning: 0.55,
    smoothing: 0.5,
    streamline: 0.45,
    simulatePressure: true,
    last: true,
  });
  const path = new Path2D();
  if (outline.length < 2) return path;
  path.moveTo(outline[0]![0], outline[0]![1]);
  for (let i = 1; i < outline.length; i++) {
    const [x0, y0] = outline[i]!;
    const [x1, y1] = outline[(i + 1) % outline.length]!;
    path.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  path.closePath();
  return path;
}

function build(el: SceneElement): Cached {
  const o = roughOptions(el);
  const w = el.width;
  const h = el.height;
  switch (el.type) {
    case 'rectangle':
      return { version: el.version, nonce: el.versionNonce, drawables: [generator.rectangle(0, 0, w, h, o)] };
    case 'ellipse':
      return { version: el.version, nonce: el.versionNonce, drawables: [generator.ellipse(w / 2, h / 2, w, h, o)] };
    case 'diamond':
      return {
        version: el.version,
        nonce: el.versionNonce,
        drawables: [generator.polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], o)],
      };
    case 'line':
    case 'arrow': {
      const pts = el.points ?? [];
      const drawables = pts.length >= 2 ? [generator.linearPath(pts, { ...o, fill: undefined })] : [];
      if (el.type === 'arrow') {
        const head = arrowHead(pts, el.strokeWidth);
        if (head) drawables.push(generator.linearPath(head, { ...o, fill: undefined }));
      }
      return { version: el.version, nonce: el.versionNonce, drawables };
    }
    case 'freedraw':
      return { version: el.version, nonce: el.versionNonce, drawables: [], path: freedrawPath(el) };
    case 'text':
      return { version: el.version, nonce: el.versionNonce, drawables: [] };
  }
}

export function textLines(el: SceneElement): string[] {
  return (el.text ?? '').split('\n');
}

export function drawElement(ctx: CanvasRenderingContext2D, rc: RoughCanvas, el: SceneElement): void {
  let c = cache.get(el.id);
  if (!c || c.version !== el.version || c.nonce !== el.versionNonce) {
    c = build(el);
    cache.set(el.id, c);
  }
  ctx.save();
  ctx.globalAlpha = el.opacity;
  ctx.translate(el.x, el.y);
  if (el.type === 'text') {
    const size = el.fontSize ?? 20;
    ctx.font = `${size}px ${FONT_FAMILY}`;
    ctx.fillStyle = el.strokeColor;
    ctx.textBaseline = 'top';
    textLines(el).forEach((line, i) => ctx.fillText(line, 0, i * size * LINE_HEIGHT));
  } else if (c.path) {
    ctx.fillStyle = el.strokeColor;
    ctx.fill(c.path);
  } else {
    for (const d of c.drawables) rc.draw(d);
  }
  ctx.restore();
}

export function forgetElement(id: string): void {
  cache.delete(id);
}

export interface RenderInput {
  elements: readonly SceneElement[];
  viewport: Viewport;
  selected: readonly SceneElement[];
  /** Dibujar asas de redimensionado (solo cuando hay selección y la herramienta es seleccionar). */
  showHandles: boolean;
  marquee: Bounds | null;
  eraserTrail: readonly Point[];
  hiddenId: string | null;
  peers: ReadonlyMap<string, RemotePeer>;
  pointers: ReadonlyMap<string, { x: number; y: number }>;
  width: number;
  height: number;
  dpr: number;
}

export type HandleId = 'nw' | 'ne' | 'sw' | 'se';

export function handlePositions(b: Bounds, zoom: number): Record<HandleId, Point> {
  const pad = 6 / zoom;
  return {
    nw: [b.minX - pad, b.minY - pad],
    ne: [b.maxX + pad, b.minY - pad],
    sw: [b.minX - pad, b.maxY + pad],
    se: [b.maxX + pad, b.maxY + pad],
  };
}

function drawGrid(ctx: CanvasRenderingContext2D, vp: Viewport, width: number, height: number) {
  const step = 24;
  if (vp.zoom < 0.4) return;
  const x0 = -vp.scrollX;
  const y0 = -vp.scrollY;
  const x1 = x0 + width / vp.zoom;
  const y1 = y0 + height / vp.zoom;
  ctx.fillStyle = 'rgba(30, 30, 30, 0.13)';
  const r = 1 / vp.zoom;
  for (let x = Math.floor(x0 / step) * step; x < x1; x += step) {
    for (let y = Math.floor(y0 / step) * step; y < y1; y += step) {
      ctx.fillRect(x - r / 2, y - r / 2, r * 1.2, r * 1.2);
    }
  }
}

export function render(canvas: HTMLCanvasElement, rc: RoughCanvas, input: RenderInput): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { viewport: vp, dpr, width, height } = input;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fbfaf7';
  ctx.fillRect(0, 0, width, height);

  const k = dpr * vp.zoom;
  ctx.setTransform(k, 0, 0, k, k * vp.scrollX, k * vp.scrollY);
  drawGrid(ctx, vp, width, height);

  // Solo se dibuja lo que cae dentro de la pantalla.
  const view: Bounds = {
    minX: -vp.scrollX,
    minY: -vp.scrollY,
    maxX: -vp.scrollX + width / vp.zoom,
    maxY: -vp.scrollY + height / vp.zoom,
  };
  for (const el of input.elements) {
    if (el.id === input.hiddenId) continue;
    const b = elementBounds(el);
    const m = el.strokeWidth * 4 + 20;
    if (b.maxX + m < view.minX || b.minX - m > view.maxX || b.maxY + m < view.minY || b.minY - m > view.maxY) continue;
    drawElement(ctx, rc, el);
  }

  // Selección
  const lw = 1 / vp.zoom;
  ctx.strokeStyle = SELECTION_COLOR;
  ctx.lineWidth = lw;
  if (input.selected.length > 0) {
    const pad = 5 / vp.zoom;
    ctx.setLineDash([5 * lw, 4 * lw]);
    if (input.selected.length > 1) {
      for (const el of input.selected) {
        const b = elementBounds(el);
        ctx.strokeRect(b.minX - pad / 2, b.minY - pad / 2, b.maxX - b.minX + pad, b.maxY - b.minY + pad);
      }
    }
    const all = unionBounds(input.selected)!;
    ctx.setLineDash([]);
    ctx.strokeRect(all.minX - pad, all.minY - pad, all.maxX - all.minX + pad * 2, all.maxY - all.minY + pad * 2);
    if (input.showHandles) {
      const hs = HANDLE_SIZE / vp.zoom;
      ctx.fillStyle = '#fff';
      for (const [hx, hy] of Object.values(handlePositions(all, vp.zoom))) {
        ctx.beginPath();
        ctx.roundRect(hx - hs / 2, hy - hs / 2, hs, hs, 2 * lw);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  if (input.marquee) {
    const m = input.marquee;
    ctx.fillStyle = 'rgba(59, 91, 219, 0.08)';
    ctx.fillRect(m.minX, m.minY, m.maxX - m.minX, m.maxY - m.minY);
    ctx.strokeRect(m.minX, m.minY, m.maxX - m.minX, m.maxY - m.minY);
  }

  if (input.eraserTrail.length > 1) {
    ctx.strokeStyle = 'rgba(120, 120, 120, 0.35)';
    ctx.lineWidth = 6 / vp.zoom;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    input.eraserTrail.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  }

  // Cursores de los demás, en coordenadas de pantalla para que no cambien de tamaño con el zoom.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const [id, pointer] of input.pointers) {
    const peer = input.peers.get(id);
    if (!peer) continue;
    const sx = (pointer.x + vp.scrollX) * vp.zoom;
    const sy = (pointer.y + vp.scrollY) * vp.zoom;
    if (sx < -20 || sy < -20 || sx > width + 20 || sy > height + 20) continue;
    drawCursor(ctx, sx, sy, peer.color, peer.name);
  }
}

function drawCursor(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, name: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 17);
  ctx.lineTo(4.5, 13);
  ctx.lineTo(8, 20);
  ctx.lineTo(10.5, 19);
  ctx.lineTo(7.2, 12);
  ctx.lineTo(12.5, 12);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();

  ctx.font = '600 12px system-ui, sans-serif';
  const tw = ctx.measureText(name).width;
  ctx.beginPath();
  ctx.roundRect(12, 20, tw + 12, 20, 6);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 18, 30.5);
  ctx.restore();
}
