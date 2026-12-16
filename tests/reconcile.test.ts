import { describe, expect, it } from 'vitest';
import { mergeInto, shouldAccept } from '../src/shared/reconcile';
import { el } from './fixtures';

describe('shouldAccept', () => {
  it('acepta elementos nuevos', () => {
    expect(shouldAccept(undefined, el())).toBe(true);
  });
  it('gana la versión más alta', () => {
    const a = el({ version: 3 });
    expect(shouldAccept(a, { ...a, version: 4 })).toBe(true);
    expect(shouldAccept(a, { ...a, version: 2 })).toBe(false);
  });
  it('desempata con el nonce más bajo', () => {
    const a = el({ version: 3, versionNonce: 50 });
    expect(shouldAccept(a, { ...a, versionNonce: 10 })).toBe(true);
    expect(shouldAccept(a, { ...a, versionNonce: 90 })).toBe(false);
    expect(shouldAccept(a, { ...a })).toBe(false);
  });
});

describe('mergeInto', () => {
  it('converge sin importar el orden de llegada', () => {
    const base = el({ version: 1 });
    const fromA = { ...base, x: 10, version: 2, versionNonce: 7 };
    const fromB = { ...base, x: 99, version: 2, versionNonce: 3 };
    const m1 = new Map([[base.id, base]]);
    const m2 = new Map([[base.id, base]]);
    mergeInto(m1, [fromA]);
    mergeInto(m1, [fromB]);
    mergeInto(m2, [fromB]);
    mergeInto(m2, [fromA]);
    expect(m1.get(base.id)).toEqual(m2.get(base.id));
    expect(m1.get(base.id)!.x).toBe(99);
  });
  it('devuelve la versión ganadora de lo rechazado', () => {
    const current = el({ version: 5 });
    const m = new Map([[current.id, current]]);
    const { accepted, rejected } = mergeInto(m, [{ ...current, version: 4 }]);
    expect(accepted).toHaveLength(0);
    expect(rejected).toEqual([current]);
  });
});
