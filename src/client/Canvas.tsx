import { useEffect, useRef } from 'react';
import rough from 'roughjs';
import type { RoughCanvas } from 'roughjs/bin/canvas';
import { LIMITS, normalizePoints, type Point, type SceneElement } from '../shared/element';
import { fitToBounds, hitTest, isInside, normalizeBox, unionBounds, type Bounds } from '../shared/geometry';
import {
  copySelected,
  deleteSelected,
  duplicateSelected,
  newElement,
  pasteClipboard,
  select,
  selectAll,
  selectedElements,
  setTool,
  zoomAt,
  zoomBy,
  resetZoom,
} from './actions';
import { collab } from './collab';
import { history } from './history';
import { HANDLE_SIZE, handlePositions, render, type HandleId } from './renderer';
import { scene } from './scene';
import { onPointers, remotePointers } from './pointers';
import { appStore, useApp, type Tool } from './store';

type Gesture =
  | { kind: 'none' }
  | { kind: 'pan'; startX: number; startY: number; scrollX: number; scrollY: number }
  | { kind: 'pinch'; dist: number; zoom: number }
  | { kind: 'create'; tool: Tool; origin: Point; id: string | null; before: ReturnType<typeof history.capture> }
  | { kind: 'freedraw'; id: string; origin: Point; raw: Point[]; before: ReturnType<typeof history.capture> }
  | { kind: 'move'; origin: Point; originals: SceneElement[]; before: ReturnType<typeof history.capture>; moved: boolean }
  | { kind: 'resize'; handle: HandleId; from: Bounds; originals: SceneElement[]; before: ReturnType<typeof history.capture> }
  | { kind: 'marquee'; origin: Point; current: Point; additive: ReadonlySet<string> }
  | { kind: 'erase'; trail: Point[]; before: ReturnType<typeof history.capture> };

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select', '1': 'select',
  h: 'hand',
  r: 'rectangle', '2': 'rectangle',
  d: 'diamond', '3': 'diamond',
  o: 'ellipse', '4': 'ellipse',
  a: 'arrow', '5': 'arrow',
  l: 'line', '6': 'line',
  p: 'freedraw', '7': 'freedraw',
  t: 'text', '8': 'text',
  e: 'eraser', '9': 'eraser',
};

const CURSORS: Record<Tool, string> = {
  select: 'default',
  hand: 'grab',
  rectangle: 'crosshair',
  ellipse: 'crosshair',
  diamond: 'crosshair',
  arrow: 'crosshair',
  line: 'crosshair',
  freedraw: 'crosshair',
  text: 'text',
  eraser: 'cell',
};

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

/** Ajusta el ángulo a múltiplos de 15° (con Shift). */
function snapAngle(dx: number, dy: number): Point {
  const len = Math.hypot(dx, dy);
  const step = Math.PI / 12;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  return [Math.cos(a) * len, Math.sin(a) * len];
}

export function Canvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tool = useApp((s) => s.tool);
  const spaceRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const rc: RoughCanvas = rough.canvas(canvas);
    let gesture: Gesture = { kind: 'none' };
    let size = { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 };
    let frame = 0;
    const pointers = new Map<number, Point>();

    /* ---------- Dibujo ---------- */

    const draw = () => {
      frame = 0;
      const s = appStore.get();
      const selected = scene.visible().filter((el) => s.selectedIds.has(el.id));
      render(canvas, rc, {
        elements: scene.visible(),
        viewport: s.viewport,
        selected,
        showHandles: s.tool === 'select' && gesture.kind !== 'move' && !(selected.length === 1 && selected[0]!.type === 'text' && s.editingText),
        marquee: gesture.kind === 'marquee' ? normalizeBox(gesture.origin, gesture.current) : null,
        eraserTrail: gesture.kind === 'erase' ? gesture.trail : [],
        hiddenId: s.editingText?.id ?? null,
        peers: s.peers,
        pointers: remotePointers,
        width: size.width,
        height: size.height,
        dpr: size.dpr,
      });
    };
    const requestDraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    const resize = () => {
      size = { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 };
      canvas.width = Math.floor(size.width * size.dpr);
      canvas.height = Math.floor(size.height * size.dpr);
      canvas.style.width = `${size.width}px`;
      canvas.style.height = `${size.height}px`;
      draw();
    };
    resize();
    // Las fuentes web llegan después del primer dibujo: redibujar cuando estén.
    void document.fonts?.ready.then(requestDraw);

    const unsubScene = scene.onChange(requestDraw);
    const unsubStore = appStore.subscribe(requestDraw);
    const unsubPointers = onPointers(requestDraw);

    /* ---------- Coordenadas ---------- */

    const screenPoint = (e: { clientX: number; clientY: number }): Point => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const toScene = ([sx, sy]: Point): Point => {
      const { zoom, scrollX, scrollY } = appStore.get().viewport;
      return [sx / zoom - scrollX, sy / zoom - scrollY];
    };

    const hitAt = (p: Point): SceneElement | null => {
      const tol = 6 / appStore.get().viewport.zoom;
      const els = scene.visible();
      for (let i = els.length - 1; i >= 0; i--) {
        if (hitTest(els[i]!, p, tol)) return els[i]!;
      }
      return null;
    };

    const handleAt = (p: Point): HandleId | null => {
      const s = appStore.get();
      if (s.tool !== 'select' || s.selectedIds.size === 0) return null;
      const b = unionBounds(selectedElements());
      if (!b) return null;
      const r = (HANDLE_SIZE / s.viewport.zoom) * 0.9;
      for (const [id, [hx, hy]] of Object.entries(handlePositions(b, s.viewport.zoom))) {
        if (Math.abs(p[0] - hx) <= r && Math.abs(p[1] - hy) <= r) return id as HandleId;
      }
      return null;
    };

    const finishTool = () => {
      if (!appStore.get().toolLocked) appStore.set({ tool: 'select' });
    };

    const startTextEditing = (at: Point, existing?: SceneElement) => {
      if (existing) {
        appStore.set({ editingText: { id: existing.id, x: existing.x, y: existing.y, isNew: false }, selectedIds: new Set([existing.id]) });
      } else {
        const { style } = appStore.get();
        const el = newElement('text', at[0], at[1] - style.fontSize * 0.6, style);
        appStore.set({ editingText: { id: el.id, x: el.x, y: el.y, isNew: true }, selectedIds: new Set() });
      }
    };

    const eraseAt = (p: Point, before: ReturnType<typeof history.capture>) => {
      const tol = 8 / appStore.get().viewport.zoom;
      const hits = scene.visible().filter((el) => hitTest(el, p, tol));
      if (hits.length === 0) return;
      for (const el of hits) if (!before.has(el.id)) before.set(el.id, el);
      scene.update(hits.map((el) => el.id), () => ({ isDeleted: true }));
    };

    /* ---------- Puntero ---------- */

    const onPointerDown = (e: PointerEvent) => {
      if (appStore.get().editingText) return; // el textarea se cerrará con su blur
      // Evita que el mousedown posterior robe el foco (p. ej. al textarea recién abierto).
      if (e.button !== 0 && e.button !== 1) return; // clic derecho u otros: no inician gestos
      e.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      canvas.setPointerCapture(e.pointerId);
      const sp = screenPoint(e);
      pointers.set(e.pointerId, sp);

      // Dos dedos: pellizcar para hacer zoom (se cancela el gesto en curso).
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [Point, Point];
        cancelGesture();
        gesture = { kind: 'pinch', dist: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: appStore.get().viewport.zoom };
        return;
      }
      if (pointers.size > 2) return;

      const s = appStore.get();
      const p = toScene(sp);

      if (s.tool === 'hand' || e.button === 1 || spaceRef.current) {
        gesture = { kind: 'pan', startX: sp[0], startY: sp[1], scrollX: s.viewport.scrollX, scrollY: s.viewport.scrollY };
        canvas.style.cursor = 'grabbing';
        return;
      }
      if (e.button !== 0) return;

      switch (s.tool) {
        case 'select': {
          const handle = handleAt(p);
          if (handle) {
            const originals = selectedElements();
            gesture = {
              kind: 'resize',
              handle,
              from: unionBounds(originals)!,
              originals,
              before: history.capture(originals.map((el) => el.id)),
            };
            return;
          }
          const hit = hitAt(p);
          if (hit) {
            let ids = new Set(s.selectedIds);
            if (e.shiftKey) {
              if (ids.has(hit.id)) {
                ids.delete(hit.id);
                select(ids);
                return;
              }
              ids.add(hit.id);
            } else if (!ids.has(hit.id)) {
              ids = new Set([hit.id]);
            }
            select(ids);
            const originals = scene.visible().filter((el) => ids.has(el.id));
            gesture = { kind: 'move', origin: p, originals, before: history.capture(ids), moved: false };
          } else {
            if (!e.shiftKey) select([]);
            gesture = { kind: 'marquee', origin: p, current: p, additive: e.shiftKey ? s.selectedIds : new Set() };
          }
          return;
        }
        case 'text':
          startTextEditing(p, hitAt(p)?.type === 'text' ? hitAt(p)! : undefined);
          return;
        case 'eraser': {
          const before = history.capture([]);
          gesture = { kind: 'erase', trail: [p], before };
          eraseAt(p, before);
          return;
        }
        case 'freedraw': {
          const el = { ...newElement('freedraw', p[0], p[1], s.style), points: [[0, 0]] as Point[] };
          const before = history.capture([el.id]);
          scene.applyLocal([el]);
          gesture = { kind: 'freedraw', id: el.id, origin: p, raw: [[0, 0]], before };
          return;
        }
        case 'rectangle':
        case 'ellipse':
        case 'diamond':
        case 'line':
        case 'arrow':
          gesture = { kind: 'create', tool: s.tool, origin: p, id: null, before: new Map() };
          return;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const sp = screenPoint(e);
      const p = toScene(sp);
      collab.sendPointer(p[0], p[1]);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, sp);

      const s = appStore.get();
      if (gesture.kind === 'none') {
        if (s.tool === 'select' && !spaceRef.current) {
          const handle = handleAt(p);
          canvas.style.cursor = handle ? (handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize') : hitAt(p) ? 'move' : 'default';
        }
        return;
      }

      switch (gesture.kind) {
        case 'pinch': {
          if (pointers.size < 2) return;
          const [a, b] = [...pointers.values()] as [Point, Point];
          const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
          zoomAt((gesture.zoom * dist) / gesture.dist, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          return;
        }
        case 'pan': {
          const { zoom } = s.viewport;
          appStore.set({
            viewport: {
              zoom,
              scrollX: gesture.scrollX + (sp[0] - gesture.startX) / zoom,
              scrollY: gesture.scrollY + (sp[1] - gesture.startY) / zoom,
            },
          });
          return;
        }
        case 'create': {
          let dx = p[0] - gesture.origin[0];
          let dy = p[1] - gesture.origin[1];
          // No crear nada hasta que el arrastre sea perceptible (un clic suelto no deja basura).
          if (!gesture.id && Math.hypot(dx, dy) * s.viewport.zoom < 3) return;
          const linear = gesture.tool === 'line' || gesture.tool === 'arrow';
          if (e.shiftKey) {
            if (linear) [dx, dy] = snapAngle(dx, dy);
            else {
              const m = Math.max(Math.abs(dx), Math.abs(dy));
              dx = Math.sign(dx || 1) * m;
              dy = Math.sign(dy || 1) * m;
            }
          }
          const [ox, oy] = gesture.origin;
          const shape: Partial<SceneElement> = linear
            ? normalizePoints({ ...newElement('line', ox, oy, s.style), points: [[0, 0], [dx, dy]] })
            : { x: Math.min(ox, ox + dx), y: Math.min(oy, oy + dy), width: Math.abs(dx), height: Math.abs(dy) };
          if (!gesture.id) {
            const base = newElement(gesture.tool as SceneElement['type'], ox, oy, s.style);
            gesture.id = base.id;
            gesture.before = history.capture([base.id]);
            const { x, y, width, height, points } = shape;
            scene.applyLocal([{ ...base, x: x!, y: y!, width: width!, height: height!, ...(points ? { points } : {}) }]);
          } else {
            const { x, y, width, height, points } = shape;
            scene.update([gesture.id], () => ({ x, y, width, height, ...(points ? { points } : {}) }));
          }
          return;
        }
        case 'freedraw': {
          const last = gesture.raw[gesture.raw.length - 1]!;
          const rel: Point = [p[0] - gesture.origin[0], p[1] - gesture.origin[1]];
          if (Math.hypot(rel[0] - last[0], rel[1] - last[1]) * s.viewport.zoom < 1.5) return;
          if (gesture.raw.length >= LIMITS.maxPoints) return;
          gesture.raw.push(rel);
          const [ox, oy] = gesture.origin;
          const raw = gesture.raw;
          scene.update([gesture.id], (el) => {
            const n = normalizePoints({ ...el, x: ox, y: oy, points: raw });
            return { x: n.x, y: n.y, width: n.width, height: n.height, points: n.points };
          });
          return;
        }
        case 'move': {
          const dx = p[0] - gesture.origin[0];
          const dy = p[1] - gesture.origin[1];
          if (!gesture.moved && Math.hypot(dx, dy) * s.viewport.zoom < 2) return;
          gesture.moved = true;
          const byId = new Map(gesture.originals.map((o) => [o.id, o]));
          scene.update(byId.keys(), (el) => {
            const o = byId.get(el.id)!;
            return { x: o.x + dx, y: o.y + dy };
          });
          return;
        }
        case 'resize': {
          const f = gesture.from;
          const fixed: Point = {
            nw: [f.maxX, f.maxY],
            ne: [f.minX, f.maxY],
            sw: [f.maxX, f.minY],
            se: [f.minX, f.minY],
          }[gesture.handle] as Point;
          let to = normalizeBox(fixed, p);
          const onlyText = gesture.originals.every((el) => el.type === 'text');
          if (e.shiftKey || onlyText) {
            // Mantener proporción.
            const fw = f.maxX - f.minX || 1;
            const fh = f.maxY - f.minY || 1;
            const scale = Math.max((to.maxX - to.minX) / fw, (to.maxY - to.minY) / fh);
            const w = fw * scale;
            const h = fh * scale;
            const left = p[0] < fixed[0];
            const up = p[1] < fixed[1];
            to = normalizeBox(fixed, [fixed[0] + (left ? -w : w), fixed[1] + (up ? -h : h)]);
          }
          if (to.maxX - to.minX < 2) to.maxX = to.minX + 2;
          if (to.maxY - to.minY < 2) to.maxY = to.minY + 2;
          const byId = new Map(gesture.originals.map((o) => [o.id, o]));
          const from = gesture.from;
          scene.update(byId.keys(), (el) => fitToBounds(byId.get(el.id)!, from, to));
          return;
        }
        case 'marquee': {
          gesture.current = p;
          const box = normalizeBox(gesture.origin, p);
          const ids = new Set(gesture.additive);
          for (const el of scene.visible()) if (isInside(el, box)) ids.add(el.id);
          select(ids);
          return;
        }
        case 'erase':
          gesture.trail.push(p);
          if (gesture.trail.length > 30) gesture.trail.shift();
          eraseAt(p, gesture.before);
          requestDraw();
          return;
      }
    };

    const endGesture = () => {
      const g = gesture;
      gesture = { kind: 'none' };
      switch (g.kind) {
        case 'create':
          if (g.id) {
            history.commit(g.before);
            select([g.id]);
            finishTool();
          }
          break;
        case 'freedraw':
          history.commit(g.before);
          break;
        case 'move':
        case 'resize':
          history.commit(g.before);
          break;
        case 'erase':
          history.commit(g.before);
          break;
        case 'pan':
          canvas.style.cursor = spaceRef.current ? 'grab' : CURSORS[appStore.get().tool];
          break;
        default:
          break;
      }
      requestDraw();
    };

    /** Cancela el gesto y deja todo como estaba, sin registrar en el historial. */
    const cancelGesture = () => {
      const g = gesture;
      gesture = { kind: 'none' };
      switch (g.kind) {
        case 'create':
          if (g.id) scene.update([g.id], () => ({ isDeleted: true }));
          break;
        case 'freedraw':
          scene.update([g.id], () => ({ isDeleted: true }));
          break;
        case 'move':
        case 'resize':
        case 'erase':
          history.revert(g.before);
          break;
        case 'pan':
          canvas.style.cursor = CURSORS[appStore.get().tool];
          break;
        default:
          break;
      }
      requestDraw();
    };

    /** Al perder el foco (Alt+Tab…) no llega el keyup ni el pointerup: se limpia todo. */
    const onBlurWindow = () => {
      spaceRef.current = false;
      pointers.clear();
      if (gesture.kind !== 'none') cancelGesture();
      canvas.style.cursor = CURSORS[appStore.get().tool];
    };
    const onVisibility = () => {
      if (document.hidden) onBlurWindow();
    };
    const onPointerCancel = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      cancelGesture();
    };
    const onLostCapture = (e: PointerEvent) => pointers.delete(e.pointerId);
    // Ningún mousedown del lienzo debe mover el foco (protege el textarea del texto).
    const onMouseDown = (e: MouseEvent) => e.preventDefault();

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (gesture.kind === 'pinch') {
        if (pointers.size < 2) gesture = { kind: 'none' };
        return;
      }
      endGesture();
    };

    const onDoubleClick = (e: MouseEvent) => {
      const s = appStore.get();
      if (s.tool !== 'select') return;
      const p = toScene(screenPoint(e));
      const hit = hitAt(p);
      if (hit?.type === 'text') startTextEditing(p, hit);
      else if (!hit) startTextEditing(p);
    };

    const onLeave = () => collab.sendPointer(null, null);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (appStore.get().editingText) return;
      const sp = screenPoint(e);
      if (e.ctrlKey || e.metaKey) {
        const delta = Math.max(-50, Math.min(50, e.deltaY));
        zoomAt(appStore.get().viewport.zoom * Math.exp(-delta * 0.01), sp[0], sp[1]);
        return;
      }
      const { zoom, scrollX, scrollY } = appStore.get().viewport;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      appStore.set({ viewport: { zoom, scrollX: scrollX - dx / zoom, scrollY: scrollY - dy / zoom } });
    };

    /* ---------- Teclado ---------- */

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || appStore.get().editingText) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (gesture.kind !== 'none' && key !== 'escape' && key !== ' ') return;

      if (key === ' ' && !spaceRef.current) {
        spaceRef.current = true;
        canvas.style.cursor = 'grab';
        e.preventDefault();
        return;
      }
      if (mod) {
        if (key === 'z' && e.shiftKey) history.redo();
        else if (key === 'z') history.undo();
        else if (key === 'y') history.redo();
        else if (key === 'd') duplicateSelected();
        else if (key === 'a') selectAll();
        else if (key === 'c') copySelected();
        else if (key === 'v') pasteClipboard();
        else if (key === '=' || key === '+') zoomBy(1.2);
        else if (key === '-') zoomBy(1 / 1.2);
        else if (key === '0') resetZoom();
        else return;
        e.preventDefault();
        return;
      }
      if (key === 'delete' || key === 'backspace') {
        deleteSelected();
        e.preventDefault();
        return;
      }
      if (key === 'escape') {
        cancelGesture();
        select([]);
        setTool('select');
        return;
      }
      if (key === 'enter') {
        const sel = selectedElements();
        if (sel.length === 1 && sel[0]!.type === 'text') {
          startTextEditing([sel[0]!.x, sel[0]!.y], sel[0]);
          e.preventDefault();
        }
        return;
      }
      if (key.startsWith('arrow')) {
        const ids = [...appStore.get().selectedIds];
        if (ids.length === 0) return;
        const step = e.shiftKey ? 10 : 1;
        const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
        const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
        const before = history.capture(ids);
        scene.update(ids, (el) => ({ x: el.x + dx, y: el.y + dy }));
        history.commit(before);
        e.preventDefault();
        return;
      }
      if (key === 'q') {
        appStore.set((s) => ({ toolLocked: !s.toolLocked }));
        return;
      }
      const t = TOOL_KEYS[key];
      if (t && !e.altKey) setTool(t);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        spaceRef.current = false;
        canvas.style.cursor = CURSORS[appStore.get().tool];
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('lostpointercapture', onLostCapture);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('blur', onBlurWindow);
    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', resize);

    return () => {
      cancelAnimationFrame(frame);
      unsubScene();
      unsubStore();
      unsubPointers();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('lostpointercapture', onLostCapture);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('blur', onBlurWindow);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', resize);
    };
  }, []);

  useEffect(() => {
    if (canvasRef.current && !spaceRef.current) canvasRef.current.style.cursor = CURSORS[tool];
  }, [tool]);

  return <canvas ref={canvasRef} className="board" aria-label="Lienzo de dibujo" />;
}
