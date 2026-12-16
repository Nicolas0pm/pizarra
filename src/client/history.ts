import { bump, type SceneElement } from '../shared/element';
import { scene } from './scene';
import { appStore } from './store';

type Snapshot = Map<string, SceneElement | null>;

interface Entry {
  before: Snapshot;
  after: Snapshot;
}

const MAX_ENTRIES = 200;

/**
 * Deshacer/rehacer local: solo afecta a los cambios propios.
 * Deshacer no "viaja en el tiempo": publica una versión nueva con el contenido anterior,
 * así los demás la reciben como cualquier otro cambio.
 */
class History {
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  private readonly listeners = new Set<() => void>();

  /** Foto de los elementos antes de un gesto (null = aún no existía). */
  capture(ids: Iterable<string>): Snapshot {
    const snap: Snapshot = new Map();
    for (const id of ids) snap.set(id, scene.get(id) ?? null);
    return snap;
  }

  /** Registra el gesto comparando la foto previa con el estado actual. */
  commit(before: Snapshot): void {
    const after: Snapshot = new Map();
    let changed = false;
    for (const [id, prev] of before) {
      const now = scene.get(id) ?? null;
      after.set(id, now);
      if (now?.version !== prev?.version) changed = true;
    }
    if (!changed) return;
    this.undoStack.push({ before, after });
    if (this.undoStack.length > MAX_ENTRIES) this.undoStack.shift();
    this.redoStack = [];
    this.emit();
  }

  undo(): void {
    const entry = this.undoStack.pop();
    if (!entry) return;
    this.restore(entry.before);
    this.redoStack.push(entry);
    this.emit();
  }

  redo(): void {
    const entry = this.redoStack.pop();
    if (!entry) return;
    this.restore(entry.after);
    this.undoStack.push(entry);
    this.emit();
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Vuelve al estado de la foto sin registrar nada (cancelar un gesto a medias). */
  revert(snapshot: Snapshot): void {
    this.restore(snapshot);
  }

  private restore(snapshot: Snapshot): void {
    const out: SceneElement[] = [];
    for (const [id, target] of snapshot) {
      const current = scene.get(id);
      if (!current) continue;
      out.push(
        target
          ? bump({ ...target, version: current.version })
          : bump(current, { isDeleted: true }),
      );
    }
    scene.applyLocal(out);
    const visible = new Set(out.filter((e) => !e.isDeleted).map((e) => e.id));
    appStore.set((s) => ({ selectedIds: new Set([...s.selectedIds].filter((id) => visible.has(id))) }));
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

export const history = new History();
