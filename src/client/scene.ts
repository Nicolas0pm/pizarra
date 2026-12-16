import { bump, type SceneElement } from '../shared/element';
import { mergeInto } from '../shared/reconcile';
import { forgetElement } from './renderer';
import { appStore } from './store';

type LocalListener = (elements: SceneElement[]) => void;

/**
 * Estado de la escena fuera de React: el lienzo se redibuja de forma imperativa
 * y React solo se entera mediante `sceneVersion`.
 */
class Scene {
  private readonly map = new Map<string, SceneElement>();
  private sortedCache: SceneElement[] | null = null;
  private readonly localListeners = new Set<LocalListener>();
  private readonly changeListeners = new Set<() => void>();

  get(id: string): SceneElement | undefined {
    return this.map.get(id);
  }

  /** Elementos visibles en orden de apilado (de abajo arriba). */
  visible(): SceneElement[] {
    if (!this.sortedCache) {
      this.sortedCache = [...this.map.values()]
        .filter((el) => !el.isDeleted)
        .sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
    }
    return this.sortedCache;
  }

  /** Todo, incluidos los borrados (para sincronizar). */
  everything(): SceneElement[] {
    return [...this.map.values()];
  }

  maxZ(): number {
    let z = 0;
    for (const el of this.map.values()) z = Math.max(z, el.z);
    return z;
  }

  minZ(): number {
    let z = 0;
    for (const el of this.map.values()) z = Math.min(z, el.z);
    return z;
  }

  /** Cambios hechos por este usuario: se aplican y se envían a los demás. */
  applyLocal(elements: SceneElement[]): void {
    if (elements.length === 0) return;
    for (const el of elements) this.map.set(el.id, el);
    this.changed(elements);
    for (const l of this.localListeners) l(elements);
  }

  /** Atajo: modifica elementos existentes incrementando su versión. */
  update(ids: Iterable<string>, changes: (el: SceneElement) => Partial<SceneElement>): SceneElement[] {
    const next: SceneElement[] = [];
    for (const id of ids) {
      const el = this.map.get(id);
      if (el) next.push(bump(el, changes(el)));
    }
    this.applyLocal(next);
    return next;
  }

  /** Cambios que llegan del servidor. Devuelve los aceptados. */
  applyRemote(elements: SceneElement[]): SceneElement[] {
    const { accepted } = mergeInto(this.map, elements);
    if (accepted.length > 0) this.changed(accepted);
    return accepted;
  }

  onLocalChange(l: LocalListener): () => void {
    this.localListeners.add(l);
    return () => this.localListeners.delete(l);
  }

  onChange(l: () => void): () => void {
    this.changeListeners.add(l);
    return () => this.changeListeners.delete(l);
  }

  private changed(elements: readonly SceneElement[] = []): void {
    // Lo borrado ya no se dibuja: se libera su caché de dibujo.
    for (const el of elements) if (el.isDeleted) forgetElement(el.id);
    this.sortedCache = null;
    for (const l of this.changeListeners) l();
    appStore.set((s) => ({ sceneVersion: s.sceneVersion + 1 }));
  }
}

export const scene = new Scene();
