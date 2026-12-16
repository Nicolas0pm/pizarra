import type { SceneElement } from './element.ts';

/**
 * Regla de convergencia (last-writer-wins por elemento):
 * gana la versión más alta; si empatan, el versionNonce más bajo.
 * Es determinista, así que todos los clientes y el servidor llegan al mismo estado
 * sin importar el orden en que reciban los mensajes.
 */
export function shouldAccept(current: SceneElement | undefined, incoming: SceneElement): boolean {
  if (!current) return true;
  if (incoming.version !== current.version) return incoming.version > current.version;
  return incoming.versionNonce < current.versionNonce;
}

/** Aplica los elementos entrantes sobre un mapa. Devuelve los aceptados y los rechazados. */
export function mergeInto(
  target: Map<string, SceneElement>,
  incoming: readonly SceneElement[],
): { accepted: SceneElement[]; rejected: SceneElement[] } {
  const accepted: SceneElement[] = [];
  const rejected: SceneElement[] = [];
  for (const el of incoming) {
    const current = target.get(el.id);
    if (shouldAccept(current, el)) {
      target.set(el.id, el);
      accepted.push(el);
    } else if (current) {
      rejected.push(current);
    }
  }
  return { accepted, rejected };
}
