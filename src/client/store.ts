import { useSyncExternalStore } from 'react';
import type { FillStyle } from '../shared/element';
import type { Peer } from '../shared/protocol';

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

export const PEER_COLORS = ['#e8590c', '#1971c2', '#2f9e44', '#9c36b5', '#c2255c', '#0c8599', '#f08c00', '#5f3dc4'];

const savedName = typeof localStorage !== 'undefined' ? localStorage.getItem('pizarra:name') : null;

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
    name: savedName ?? `Invitado ${Math.floor(100 + Math.random() * 900)}`,
    color: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)]!,
  },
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
