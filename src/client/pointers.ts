/**
 * Cursores de los demás. Viven fuera del store de React a propósito: llegan ~25 veces
 * por segundo por persona y solo hacen falta para redibujar el lienzo.
 */
const pointers = new Map<string, { x: number; y: number }>();
const listeners = new Set<() => void>();

export const remotePointers: ReadonlyMap<string, { x: number; y: number }> = pointers;

export function setPointer(id: string, p: { x: number; y: number } | null): void {
  if (p) pointers.set(id, p);
  else pointers.delete(id);
  for (const l of listeners) l();
}

export function clearPointers(): void {
  pointers.clear();
  for (const l of listeners) l();
}

export function onPointers(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
