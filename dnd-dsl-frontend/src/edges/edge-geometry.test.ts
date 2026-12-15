import { describe, expect, test } from 'vitest';
import { assignParallelSlots, labelPosition, shortenEnd } from './edge-geometry';

describe('shortenEnd', () => {
  test('moves the end back along the line', () => {
    expect(shortenEnd({ x: 0, y: 0 }, { x: 30, y: 40 }, 10)).toEqual({ x: 24, y: 32 });
  });

  test('never past the start, and a zero-length line stays put', () => {
    expect(shortenEnd({ x: 5, y: 5 }, { x: 8, y: 9 }, 100)).toEqual({ x: 5, y: 5 });
    expect(shortenEnd({ x: 5, y: 5 }, { x: 5, y: 5 }, 3)).toEqual({ x: 5, y: 5 });
  });
});

describe('assignParallelSlots', () => {
  test('a lone edge is slot 0 of 1', () => {
    expect(assignParallelSlots([{ source: 'A', target: 'B' }])).toEqual([{ index: 0, count: 1, flip: false, chars: 0 }]);
  });

  test('both directions between two nodes share a group', () => {
    const slots = assignParallelSlots([{ source: 'A', target: 'B' }, { source: 'B', target: 'A' }]);
    expect(slots).toEqual([
      { index: 0, count: 2, flip: false, chars: 0 },
      { index: 1, count: 2, flip: true, chars: 0 },
    ]);
  });

  test('two exits in the same direction share a group', () => {
    const slots = assignParallelSlots([{ source: 'A', target: 'B' }, { source: 'A', target: 'B' }]);
    expect(slots.map(s => [s.index, s.count])).toEqual([[0, 2], [1, 2]]);
  });

  test('different pairs are counted apart, in input order', () => {
    const slots = assignParallelSlots([
      { source: 'A', target: 'B' },
      { source: 'A', target: 'C' },
      { source: 'B', target: 'A' },
    ]);
    expect(slots.map(s => [s.index, s.count])).toEqual([[0, 2], [0, 1], [1, 2]]);
  });

  test('every edge of a pair carries the longest label of the pair', () => {
    const slots = assignParallelSlots([
      { source: 'A', target: 'B', label: 'Up' },
      { source: 'B', target: 'A', label: 'Upstairs' },
      { source: 'A', target: 'C', label: 'Out' },
    ]);
    expect(slots.map(s => s.chars)).toEqual([8, 8, 3]);
  });

  test('no edges, no slots', () => {
    expect(assignParallelSlots([])).toEqual([]);
  });
});

describe('labelPosition', () => {
  const SIZE = { width: 60, height: 20 };
  const from = { x: 0, y: 0 };
  const to = { x: 100, y: 0 };

  test('a lone edge: the middle of the line', () => {
    expect(labelPosition(from, to, { index: 0, count: 1, flip: false }, SIZE)).toEqual({ x: 50, y: 0 });
  });

  test('two edges are pushed to opposite sides by half the spacing each', () => {
    const a = labelPosition(from, to, { index: 0, count: 2, flip: false }, SIZE);
    const b = labelPosition(from, to, { index: 1, count: 2, flip: false }, SIZE);
    expect(a.x).toBeCloseTo(50);
    expect(b.x).toBeCloseTo(50);
    expect(Math.abs(a.y - b.y)).toBeCloseTo(20);
    expect(a.y + b.y).toBeCloseTo(0);
  });

  test('the opposite direction of a pair lands on the other side, not on top', () => {
    const forward = labelPosition(from, to, { index: 0, count: 2, flip: false }, SIZE);
    const back = labelPosition(to, from, { index: 1, count: 2, flip: true }, SIZE);
    expect(Math.abs(forward.y - back.y)).toBeCloseTo(20);
  });

  test('the same slot gives the same spot whichever way the line runs', () => {
    const one = labelPosition(from, to, { index: 0, count: 2, flip: false }, SIZE);
    const other = labelPosition(to, from, { index: 0, count: 2, flip: true }, SIZE);
    expect(other.x).toBeCloseTo(one.x);
    expect(other.y).toBeCloseTo(one.y);
  });

  test('a zero-length line does not produce NaN', () => {
    const p = labelPosition(from, from, { index: 0, count: 3, flip: false }, SIZE);
    expect(p).toEqual({ x: 0, y: 0 });
  });

  // Two labels of SIZE (centred on a and b) overlap when they are closer than the width in x and the height in y.
  const overlap = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) < SIZE.width - 1e-9 && Math.abs(a.y - b.y) < SIZE.height - 1e-9;

  test.each([0, 15, 30, 45, 60, 75, 90, 135])('a pair on a line at %i degrees does not overlap', deg => {
    const r = (deg * Math.PI) / 180;
    const end = { x: 100 * Math.cos(r), y: 100 * Math.sin(r) };
    const a = labelPosition(from, end, { index: 0, count: 2, flip: false }, SIZE);
    const b = labelPosition(end, from, { index: 1, count: 2, flip: true }, SIZE);
    expect(overlap(a, b)).toBe(false);
  });

  test('a sloped pair moves no further apart than it needs', () => {
    const end = { x: 100, y: 100 };
    const a = labelPosition(from, end, { index: 0, count: 2, flip: false }, SIZE);
    const b = labelPosition(from, end, { index: 1, count: 2, flip: false }, SIZE);
    expect(Math.abs(a.y - b.y)).toBeCloseTo(SIZE.height);
  });
});
