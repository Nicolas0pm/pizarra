import type { SceneElement } from '../src/shared/element';

let n = 0;
export function el(overrides: Partial<SceneElement> = {}): SceneElement {
  n++;
  return {
    id: `elem_${String(n).padStart(4, '0')}`,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    z: n,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2,
    roughness: 1,
    opacity: 1,
    seed: 1,
    version: 1,
    versionNonce: 100,
    isDeleted: false,
    updated: 0,
    ...overrides,
  };
}
