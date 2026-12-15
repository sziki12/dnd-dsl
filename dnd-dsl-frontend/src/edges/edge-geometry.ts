// Pure geometry for the map's edges - no React/ReactFlow dependency.

export type Point = { x: number; y: number };

/** An arrowhead's viewBox is 20 units across and is drawn ARROW_SIZE map units wide at arrow size 1. */
export const ARROW_SIZE = 50;
/** How far before the arrow's tip, in marker units, its line stops, so the arrowhead covers the line's end. */
export const ARROW_INSET = 4;

/** The end of a line moved back towards its start by `distance`, never past the start. */
export function shortenEnd(from: Point, to: Point, distance: number): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) return to;
  const keep = Math.max(length - distance, 0) / length;
  return { x: from.x + (to.x - from.x) * keep, y: from.y + (to.y - from.y) * keep };
}

export interface ParallelSlot {
  /** Position among the edges that join the same two nodes (in either direction). */
  index: number;
  count: number;
  /** True when the edge runs against the canonical direction (source name after target name). */
  flip: boolean;
  /** Characters in the longest label of the group, so every edge of it spaces its label for the widest one. */
  chars: number;
}

type SlotEdge = { source: string; target: string; label?: unknown };

const labelChars = (e: SlotEdge) => (typeof e.label === 'string' || typeof e.label === 'number' ? String(e.label).length : 0);

/** One slot per edge, grouped by the unordered pair of nodes it joins, in input order. */
export function assignParallelSlots(edges: ReadonlyArray<SlotEdge>): ParallelSlot[] {
  const pairKey = (e: SlotEdge) => (e.source <= e.target ? `${e.source}\u0000${e.target}` : `${e.target}\u0000${e.source}`);
  const counts = new Map<string, number>();
  const chars = new Map<string, number>();
  for (const e of edges) {
    counts.set(pairKey(e), (counts.get(pairKey(e)) ?? 0) + 1);
    chars.set(pairKey(e), Math.max(chars.get(pairKey(e)) ?? 0, labelChars(e)));
  }
  const seen = new Map<string, number>();
  return edges.map(e => {
    const key = pairKey(e);
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    return { index, count: counts.get(key)!, flip: e.source > e.target, chars: chars.get(key)! };
  });
}

/**
 * Where to put a label: the middle of the line, moved sideways so edges sharing a pair of nodes (including the
 * opposite direction) do not stack their labels. The sideways direction is the same for both directions of a pair,
 * so they end up on opposite sides. `size` is the label box plus the gap wanted between neighbours.
 */
export function labelPosition(from: Point, to: Point, slot: Pick<ParallelSlot, 'index' | 'count' | 'flip'>, size: { width: number; height: number }): Point {
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0 || slot.count <= 1) return mid;
  // Two boxes moved apart along the line's normal stop overlapping once they clear in x or in y, whichever comes first.
  const nx = Math.abs(dy) / length;
  const ny = Math.abs(dx) / length;
  const spacing = Math.min(nx ? size.width / nx : Infinity, ny ? size.height / ny : Infinity);
  const side = (slot.index - (slot.count - 1) / 2) * spacing * (slot.flip ? -1 : 1);
  return { x: mid.x + (-dy / length) * side, y: mid.y + (dx / length) * side };
}
