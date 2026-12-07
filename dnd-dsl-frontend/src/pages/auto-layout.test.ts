import { describe, expect, test } from 'vitest';
import { NODE_RADIUS, placeNodes, ringPoint, SPAWN_RADIUS, type LayoutLink, type LayoutNode, type NormPos } from './auto-layout';
import { mapRectFor } from './map-coords';

const rect = mapRectFor(null);
const ids = (...names: string[]): LayoutNode[] => names.map(id => ({ id }));
const toMap = (p: NormPos) => ({ x: rect.x + p.x * rect.width, y: rect.y + p.y * rect.height });
const gap = (a: NormPos, b: NormPos) => Math.hypot(toMap(a).x - toMap(b).x, toMap(a).y - toMap(b).y);

function minGap(positions: Record<string, NormPos>): number {
  const all = Object.values(positions);
  let best = Infinity;
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) best = Math.min(best, gap(all[i], all[j]));
  return best;
}

describe('placeNodes', () => {
  test('the same input gives the same positions', () => {
    const nodes = ids('A', 'B', 'C', 'D', 'E');
    const links: LayoutLink[] = [{ source: 'A', target: 'B' }, { source: 'B', target: 'C' }, { source: 'C', target: 'D' }];
    expect(placeNodes(nodes, links, {}, rect)).toEqual(placeNodes(nodes, links, {}, rect));
  });

  test('a fresh set of nodes is spread out, not piled up', () => {
    const nodes = ids('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L');
    const links = nodes.slice(1).map(n => ({ source: 'A', target: n.id }));
    const positions = placeNodes(nodes, links, {}, rect);
    expect(Object.keys(positions)).toHaveLength(12);
    expect(minGap(positions)).toBeGreaterThan(NODE_RADIUS);
  });

  test('every node ends up inside the map', () => {
    const nodes = ids('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H');
    const links = nodes.slice(1).map(n => ({ source: 'A', target: n.id }));
    for (const p of Object.values(placeNodes(nodes, links, {}, rect))) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(1);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(1);
    }
  });

  test('a lone node goes to the middle', () => {
    const p = placeNodes(ids('A'), [], {}, rect).A;
    expect(p.x).toBeCloseTo(0.5, 1);
    expect(p.y).toBeCloseTo(0.5, 1);
  });

  test('a node with a saved position does not move, and the new ones keep away from it', () => {
    const known = { A: { x: 0.5, y: 0.5 }, B: { x: 0.2, y: 0.3 } };
    const positions = placeNodes(ids('A', 'B', 'C', 'D'), [{ source: 'A', target: 'C' }, { source: 'A', target: 'D' }], known, rect);
    expect(positions.A).toEqual(known.A);
    expect(positions.B).toEqual(known.B);
    expect(gap(positions.C, known.A)).toBeGreaterThanOrEqual(NODE_RADIUS * 0.9);
    expect(gap(positions.D, known.A)).toBeGreaterThanOrEqual(NODE_RADIUS * 0.9);
    expect(gap(positions.C, positions.D)).toBeGreaterThanOrEqual(NODE_RADIUS * 0.9);
  });

  test('adding a node leaves the already placed ones where they are', () => {
    const first = placeNodes(ids('A', 'B', 'C'), [{ source: 'A', target: 'B' }, { source: 'B', target: 'C' }], {}, rect);
    const second = placeNodes(ids('A', 'B', 'C', 'D'), [{ source: 'A', target: 'B' }, { source: 'B', target: 'C' }, { source: 'C', target: 'D' }], first, rect);
    for (const id of ['A', 'B', 'C']) expect(second[id]).toEqual(first[id]);
    expect(second.D).toBeDefined();
  });

  test('a node that starts near another one lands close to it', () => {
    const known = { P: { x: 0.5, y: 0.5 } };
    const positions = placeNodes(ids('P', 'X', 'Y', 'Z'), [{ source: 'P', target: 'X' }, { source: 'P', target: 'Y' }, { source: 'P', target: 'Z' }], known, rect, { X: 'P', Y: 'P', Z: 'P' });
    for (const id of ['X', 'Y', 'Z']) {
      expect(gap(positions[id], known.P)).toBeLessThan(SPAWN_RADIUS * 2);
      expect(gap(positions[id], known.P)).toBeGreaterThan(NODE_RADIUS * 0.9);
    }
    expect(minGap({ X: positions.X, Y: positions.Y, Z: positions.Z })).toBeGreaterThan(NODE_RADIUS * 0.9);
  });

  test('a child with a parentId comes back relative to its parent', () => {
    const nodes: LayoutNode[] = [{ id: 'Root' }, { id: 'Child', parentId: 'Root' }];
    const positions = placeNodes(nodes, [{ source: 'Root', target: 'Child' }], { Root: { x: 0.5, y: 0.5 } }, rect, { Child: 'Root' });
    const root = toMap(positions.Root);
    const child = { x: root.x + positions.Child.x * rect.width, y: root.y + positions.Child.y * rect.height };
    expect(Math.hypot(child.x - root.x, child.y - root.y)).toBeGreaterThan(NODE_RADIUS * 0.9);
    expect(Math.hypot(child.x - root.x, child.y - root.y)).toBeLessThan(SPAWN_RADIUS * 2);
  });

  test('a saved child position is kept as it is', () => {
    const nodes: LayoutNode[] = [{ id: 'Root' }, { id: 'Child', parentId: 'Root' }];
    const known = { Root: { x: 0.5, y: 0.5 }, Child: { x: 0.1, y: -0.1 } };
    expect(placeNodes(nodes, [], known, rect).Child).toEqual(known.Child);
  });

  test('a link to a node that is not there is ignored', () => {
    expect(() => placeNodes(ids('A', 'B'), [{ source: 'A', target: 'Ghost' }], {}, rect)).not.toThrow();
  });

  test('no nodes, no positions', () => {
    expect(placeNodes([], [], {}, rect)).toEqual({});
  });
});

describe('ringPoint', () => {
  test('one point sits on the centre, the first of several straight above it', () => {
    expect(ringPoint(10, 10, 5, 0, 1)).toEqual({ x: 10, y: 10 });
    const top = ringPoint(10, 10, 5, 0, 4);
    expect(top.x).toBeCloseTo(10);
    expect(top.y).toBeCloseTo(5);
  });
});
