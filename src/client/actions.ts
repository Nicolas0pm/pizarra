import { nanoid } from 'nanoid';
import rough from 'roughjs';
import { z } from 'zod';
import { elementSchema, randomInt, type ElementType, type SceneElement } from '../shared/element';
import { unionBounds } from '../shared/geometry';
import { history } from './history';
import { FONT_FAMILY, LINE_HEIGHT, drawElement } from './renderer';
import { scene } from './scene';
import { appStore, showToast, type Style, type Viewport } from './store';

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export function newElement(type: ElementType, x: number, y: number, style: Style): SceneElement {
  return {
    id: nanoid(16),
    type,
    x,
    y,
    width: 0,
    height: 0,
    z: scene.maxZ() + 1 + Math.random() * 1e-3,
    strokeColor: style.strokeColor,
    backgroundColor: type === 'line' || type === 'arrow' || type === 'freedraw' || type === 'text' ? 'transparent' : style.backgroundColor,
    fillStyle: style.fillStyle,
    strokeWidth: style.strokeWidth,
    roughness: style.roughness,
    opacity: style.opacity,
    seed: randomInt() || 1,
    version: 1,
    versionNonce: randomInt(),
    isDeleted: false,
    updated: Date.now(),
    ...(type === 'text' ? { text: '', fontSize: style.fontSize } : {}),
  };
}

let measureCtx: CanvasRenderingContext2D | null = null;
export function measureText(text: string, fontSize: number): { width: number; height: number } {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  const lines = text.split('\n');
  let width = 0;
  if (measureCtx) {
    measureCtx.font = `${fontSize}px ${FONT_FAMILY}`;
    for (const line of lines) width = Math.max(width, measureCtx.measureText(line).width);
  }
  return { width: Math.ceil(width), height: Math.ceil(lines.length * fontSize * LINE_HEIGHT) };
}

export function selectedElements(): SceneElement[] {
  const ids = appStore.get().selectedIds;
  return scene.visible().filter((el) => ids.has(el.id));
}

export function select(ids: Iterable<string>): void {
  appStore.set({ selectedIds: new Set(ids) });
}

export function setTool(tool: ReturnType<typeof appStore.get>['tool']): void {
  appStore.set((s) => ({ tool, selectedIds: tool === 'select' ? s.selectedIds : new Set() }));
}

export function deleteSelected(): void {
  const ids = [...appStore.get().selectedIds];
  if (ids.length === 0) return;
  const before = history.capture(ids);
  scene.update(ids, () => ({ isDeleted: true }));
  history.commit(before);
  select([]);
}

export function duplicateSelected(offset = 20): void {
  const els = selectedElements();
  if (els.length === 0) return;
  pasteElements(els, offset, offset);
}

let clipboard: SceneElement[] = [];
export function copySelected(): void {
  clipboard = selectedElements().map((el) => structuredClone(el));
  if (clipboard.length) showToast(`${clipboard.length} elemento(s) copiado(s)`);
}

export function pasteClipboard(): void {
  if (clipboard.length) pasteElements(clipboard, 24, 24);
}

function pasteElements(source: readonly SceneElement[], dx: number, dy: number): void {
  let z = scene.maxZ() + 1;
  const copies = [...source]
    .sort((a, b) => a.z - b.z)
    .map((el) => ({
      ...structuredClone(el),
      id: nanoid(16),
      x: el.x + dx,
      y: el.y + dy,
      z: z++,
      seed: randomInt() || 1,
      version: 1,
      versionNonce: randomInt(),
      isDeleted: false,
      updated: Date.now(),
    }));
  const before = history.capture(copies.map((c) => c.id));
  scene.applyLocal(copies);
  history.commit(before);
  appStore.set({ tool: 'select', selectedIds: new Set(copies.map((c) => c.id)) });
}

export function selectAll(): void {
  appStore.set({ tool: 'select', selectedIds: new Set(scene.visible().map((el) => el.id)) });
}

export function applyStyle(patch: Partial<Style>): void {
  appStore.set((s) => ({ style: { ...s.style, ...patch } }));
  const ids = [...appStore.get().selectedIds];
  if (ids.length === 0) return;
  const before = history.capture(ids);
  scene.update(ids, (el) => {
    const changes: Partial<SceneElement> = {};
    if (patch.strokeColor) changes.strokeColor = patch.strokeColor;
    if (patch.backgroundColor && el.type !== 'line' && el.type !== 'arrow' && el.type !== 'freedraw' && el.type !== 'text') {
      changes.backgroundColor = patch.backgroundColor;
    }
    if (patch.fillStyle) changes.fillStyle = patch.fillStyle;
    if (patch.strokeWidth !== undefined) changes.strokeWidth = patch.strokeWidth;
    if (patch.roughness !== undefined) changes.roughness = patch.roughness;
    if (patch.opacity !== undefined) changes.opacity = patch.opacity;
    if (patch.fontSize !== undefined && el.type === 'text') {
      Object.assign(changes, { fontSize: patch.fontSize }, measureText(el.text ?? '', patch.fontSize));
    }
    return changes;
  });
  history.commit(before);
}

export function reorderSelected(where: 'front' | 'back'): void {
  const els = selectedElements().sort((a, b) => a.z - b.z);
  if (els.length === 0) return;
  const before = history.capture(els.map((e) => e.id));
  let z = where === 'front' ? scene.maxZ() + 1 : scene.minZ() - els.length - 1;
  const zById = new Map(els.map((el) => [el.id, z++]));
  scene.update(zById.keys(), (el) => ({ z: zById.get(el.id)! }));
  history.commit(before);
}

export function clearCanvas(): void {
  const ids = scene.visible().map((el) => el.id);
  if (ids.length === 0) return;
  const before = history.capture(ids);
  scene.update(ids, () => ({ isDeleted: true }));
  history.commit(before);
  select([]);
  showToast('Lienzo limpio. Ctrl+Z para deshacer.');
}

/* ---------- Zoom y vista ---------- */

export function zoomAt(newZoom: number, screenX: number, screenY: number): void {
  const vp = appStore.get().viewport;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, newZoom));
  // Mantiene fijo el punto de la escena bajo el cursor.
  const sceneX = screenX / vp.zoom - vp.scrollX;
  const sceneY = screenY / vp.zoom - vp.scrollY;
  appStore.set({ viewport: { zoom, scrollX: screenX / zoom - sceneX, scrollY: screenY / zoom - sceneY } });
}

export function zoomBy(factor: number): void {
  zoomAt(appStore.get().viewport.zoom * factor, window.innerWidth / 2, window.innerHeight / 2);
}

export function resetZoom(): void {
  zoomAt(1, window.innerWidth / 2, window.innerHeight / 2);
}

export function zoomToFit(): void {
  const b = unionBounds(scene.visible());
  if (!b) {
    appStore.set({ viewport: { scrollX: 0, scrollY: 0, zoom: 1 } });
    return;
  }
  const pad = 80;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((w - pad * 2) / (b.maxX - b.minX || 1), (h - pad * 2) / (b.maxY - b.minY || 1), 2)));
  const vp: Viewport = {
    zoom,
    scrollX: w / 2 / zoom - (b.minX + b.maxX) / 2,
    scrollY: h / 2 / zoom - (b.minY + b.maxY) / 2,
  };
  appStore.set({ viewport: vp });
}

/* ---------- Exportar / importar ---------- */

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportPng(): Promise<void> {
  const selected = selectedElements();
  const els = selected.length ? selected : scene.visible();
  const b = unionBounds(els);
  if (!b) return showToast('No hay nada que exportar');
  const pad = 32;
  const scale = 2;
  const w = b.maxX - b.minX + pad * 2;
  const h = b.maxY - b.minY + pad * 2;
  if (w * h * scale * scale > 120_000_000) return showToast('El dibujo es demasiado grande para exportarlo');
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, (pad - b.minX) * scale, (pad - b.minY) * scale);
  const rc = rough.canvas(canvas);
  for (const el of els) drawElement(ctx, rc, el);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (blob) download(blob, 'pizarra.png');
}

const fileSchema = z.object({ type: z.literal('pizarra'), version: z.literal(1), elements: z.array(elementSchema) });

export function saveJson(): void {
  const data = { type: 'pizarra', version: 1, elements: scene.visible() };
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'pizarra.json');
}

/** Importa un .json: los elementos se añaden como copias nuevas, encima de lo que haya. */
export async function openJson(file: File): Promise<void> {
  if (file.size > 10 * 1024 * 1024) return showToast('El archivo es demasiado grande (máx. 10 MB)');
  let parsed: z.infer<typeof fileSchema>;
  try {
    parsed = fileSchema.parse(JSON.parse(await file.text()));
  } catch {
    return showToast('Ese archivo no es una pizarra válida');
  }
  const live = parsed.elements.filter((el) => !el.isDeleted);
  if (live.length === 0) return showToast('El archivo está vacío');
  pasteElements(live, 0, 0);
  zoomToFit();
  showToast(`${live.length} elemento(s) importado(s)`);
}
