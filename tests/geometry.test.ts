import { describe, expect, it } from 'vitest';
import { normalizePoints } from '../src/shared/element';
import { distanceToSegment, fitToBounds, hitTest, isInside } from '../src/shared/geometry';
import { el } from './fixtures';

describe('hitTest', () => {
  const rect = el({ x: 0, y: 0, width: 100, height: 100 });
  it('un rectángulo sin relleno solo se toca por el borde', () => {
    expect(hitTest(rect, [0, 50], 4)).toBe(true);
    expect(hitTest(rect, [50, 50], 4)).toBe(false);
  });
  it('un rectángulo con relleno se toca por dentro', () => {
    expect(hitTest({ ...rect, backgroundColor: '#ffc9c9' }, [50, 50], 4)).toBe(true);
  });
  it('elipse: borde sí, centro no (sin relleno)', () => {
    const e = { ...rect, type: 'ellipse' as const };
    expect(hitTest(e, [100, 50], 4)).toBe(true);
    expect(hitTest(e, [50, 50], 4)).toBe(false);
  });
  it('línea: cerca del segmento', () => {
    const line = el({ type: 'line', x: 0, y: 0, width: 100, height: 100, points: [[0, 0], [100, 100]] });
    expect(hitTest(line, [50, 52], 4)).toBe(true);
    expect(hitTest(line, [80, 20], 4)).toBe(false);
  });
  it('ignora los borrados', () => {
    expect(hitTest({ ...rect, isDeleted: true }, [0, 50], 4)).toBe(false);
  });
});

describe('utilidades', () => {
  it('distanceToSegment', () => {
    expect(distanceToSegment([5, 5], [0, 0], [10, 0])).toBe(5);
    expect(distanceToSegment([-3, 4], [0, 0], [10, 0])).toBe(5);
  });
  it('normalizePoints mueve el origen al mínimo', () => {
    const n = normalizePoints(el({ type: 'line', x: 10, y: 10, points: [[0, 0], [-20, 30]] }));
    expect(n).toMatchObject({ x: -10, y: 10, width: 20, height: 30, points: [[20, 0], [0, 30]] });
  });
  it('isInside', () => {
    const r = el({ x: 10, y: 10, width: 10, height: 10 });
    expect(isInside(r, { minX: 0, minY: 0, maxX: 30, maxY: 30 })).toBe(true);
    expect(isInside(r, { minX: 15, minY: 0, maxX: 30, maxY: 30 })).toBe(false);
  });
  it('fitToBounds escala puntos y texto', () => {
    const line = el({ type: 'line', x: 0, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]] });
    const from = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    const to = { minX: 0, minY: 0, maxX: 20, maxY: 40 };
    expect(fitToBounds(line, from, to).points).toEqual([[0, 0], [20, 40]]);
    const text = el({ type: 'text', width: 10, height: 10, fontSize: 20, text: 'hola' });
    expect(fitToBounds(text, from, { minX: 0, minY: 0, maxX: 20, maxY: 20 }).fontSize).toBe(40);
  });
});
