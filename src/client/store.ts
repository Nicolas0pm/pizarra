import { useSyncExternalStore } from 'react';
import type { FillStyle } from '../shared/element';
import { PEER_COLORS, type Peer } from '../shared/protocol';

export { PEER_COLORS };

export type Tool = 'select' | 'hand' | 'rectangle' | 'ellipse' | 'diamond' | 'arrow' | 'line' | 'freedraw' | 'text' | 'eraser';

export interface Style {
  strokeColor: string;
  backgroundColor: string;
  fillStyle: FillStyle;
  strokeWidth: number;
  roughness: number;
  opacity: number;
  fontSize: number;
}

export interface Viewport {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface EditingText {
  /** id del elemento; si es nuevo aún no existe en la escena. */
  id: string;
  x: number;
  y: number;
  isNew: boolean;
}

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export type RemotePeer = Peer;

export interface AppState {
  tool: Tool;
  /** Mantener la herramienta tras dibujar (candado). */
  toolLocked: boolean;
  style: Style;
  selectedIds: ReadonlySet<string>;
  viewport: Viewport;
  status: ConnectionStatus;
  me: { id: string | null; name: string; color: string };
  /** Vestíbulo (elegir nombre, crear o unirse) o dentro de una sala. */
  screen: 'lobby' | 'room';
  /** Código de la sala actual. */
  room: string | null;
  /** Qué está intentando el vestíbulo y el último error (código inexistente, sala llena…). */
  lobby: { busy: 'create' | 'join' | null; error: string | null };
  peers: ReadonlyMap<string, RemotePeer>;
  /** Texto que se está escribiendo (nuevo o existente). */
  editingText: EditingText | null;
  /** Se incrementa cuando cambian los elementos, para que React sepa que debe releer. */
  sceneVersion: number;
  toast: { id: number; text: string } | null;
}

type Listener = () => void;

/** Almacén mínimo: un objeto inmutable + suscriptores. Sin dependencias. */
export function createStore<T>(initial: T) {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch: Partial<T> | ((s: T) => Partial<T>)) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...next };
      for (const l of listeners) l();
    },
    subscribe(l: Listener) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

const saved = (key: string) => (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null);
const savedName = saved('pizarra:name');
const savedColor = saved('pizarra:color');

export const appStore = createStore<AppState>({
  tool: 'select',
  toolLocked: false,
  style: {
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2,
    roughness: 1,
    opacity: 1,
    fontSize: 28,
  },
  selectedIds: new Set(),
  viewport: { scrollX: 0, scrollY: 0, zoom: 1 },
  status: 'connecting',
  me: {
    id: null,
    name: savedName ?? '',
    color: savedColor && /^#[0-9a-f]{6}$/i.test(savedColor) ? savedColor : PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)]!,
  },
  screen: 'lobby',
  room: null,
  lobby: { busy: null, error: null },
  peers: new Map(),
  editingText: null,
  sceneVersion: 0,
  toast: null,
});

export function useApp<S>(selector: (s: AppState) => S): S {
  return useSyncExternalStore(appStore.subscribe, () => selector(appStore.get()));
}

let toastSeq = 0;
export function showToast(text: string): void {
  const id = ++toastSeq;
  appStore.set({ toast: { id, text } });
  setTimeout(() => {
    if (appStore.get().toast?.id === id) appStore.set({ toast: null });
  }, 2600);
}
