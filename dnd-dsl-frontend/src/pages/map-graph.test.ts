import { describe, expect, test } from 'vitest';
import type { SerializedLocation } from '@dnd-language/evaluation/dnd-dsl-serialized-types.js';
import { indexLocations, locationKey } from '../common/location-identity';
import { buildLocationGraph, buildWorldGraph, graphKey, type Resolver } from './map-graph';

type Spec = { exits?: [name: string, target: string, tags?: string[]][]; subs?: SerializedLocation[]; entry?: string };

/** A location whose exits and entry name their target by the names that lead to it, joined by `/` (`Dungeon 1/Entrance`). */
function loc(name: string, spec: Spec = {}): SerializedLocation {
  return {
    $type: 'Location',
    name,
    exits: (spec.exits ?? []).map(([exitName, target, tags]) => ({
      $type: 'LocationExit',
      name: exitName,
      exit: { $ref: target },
      identifiers: (tags ?? []).map(tag => ({ $type: 'Identifier', tag })),
    })),
    sublocations: spec.subs ?? [],
    variables: [],
    onBlocks: [],
    ...(spec.entry ? { entry: { $type: 'LocationEntry', entry: { $ref: spec.entry } } } : {}),
  } as unknown as SerializedLocation;
}

/** Resolves a reference by its written path (`A/B`), or by the bare name when only one location has it. */
function resolverFor(...roots: SerializedLocation[]): Resolver {
  const byPath = new Map<string, SerializedLocation>();
  const byName = new Map<string, SerializedLocation[]>();
  const add = (l: SerializedLocation, parents: string[]) => {
    const path = [...parents, l.name];
    byPath.set(path.join('/'), l);
    byName.set(l.name, [...(byName.get(l.name) ?? []), l]);
    l.sublocations.forEach(sub => add(sub, path));
  };
  roots.forEach(root => add(root, []));
  return ((ref: { $ref: string } | undefined) => {
    if (!ref) return undefined;
    const same = byName.get(ref.$ref) ?? [];
    return byPath.get(ref.$ref) ?? (same.length === 1 ? same[0] : undefined);
  }) as unknown as Resolver;
}

const key = (...path: string[]) => locationKey(path);
const ids = (items: { id: string }[]) => items.map(i => i.id);
const kinds = (graph: ReturnType<typeof buildWorldGraph>) => Object.fromEntries(graph.nodes.map(n => [n.id, n.data.kind]));
const world = (...roots: SerializedLocation[]) => ({ roots, resolve: resolverFor(...roots), index: indexLocations(roots) });

describe('buildLocationGraph', () => {
  const hall = loc('Hall', { exits: [['Out', 'Street'], ['Up', 'Tower']] });
  const tower = loc('Tower', { exits: [['Down', 'Hall'], ['Roof', 'Sky']] });
  const keep = loc('Keep', { subs: [hall, tower], entry: 'Hall', exits: [['Gate', 'Street']] });
  const street = loc('Street');
  const sky = loc('Sky');
  const { resolve, index } = world(keep, street, sky);
  const build = () => buildLocationGraph(keep, resolve, index);
  const [HALL, TOWER] = [key('Keep', 'Hall'), key('Keep', 'Tower')];

  test('the location is the root and its sublocations are its children', () => {
    const { nodes } = build();
    expect(nodes.find(n => n.id === 'Keep')).toMatchObject({ type: 'mapNode', data: { location: 'Keep', path: ['Keep'], type: 'group', kind: 'root' } });
    expect(nodes.find(n => n.id === HALL)).toMatchObject({ parentId: 'Keep', data: { location: 'Hall', path: ['Keep', 'Hall'], kind: 'entry', isEntry: true } });
    expect(nodes.find(n => n.id === TOWER)).toMatchObject({ parentId: 'Keep', data: { kind: 'sub', isEntry: false } });
  });

  test('every place an exit leads to outside the location is an external node, once', () => {
    const { nodes } = build();
    expect(ids(nodes)).toEqual(['Keep', 'Street', HALL, TOWER, 'Sky']);
    expect(nodes.filter(n => n.data.kind === 'external').map(n => n.id)).toEqual(['Street', 'Sky']);
    expect(nodes.find(n => n.id === 'Street')?.parentId).toBeUndefined();
  });

  test('edges: the root exits first, then each child with its link and its exits', () => {
    const { edges } = build();
    expect(ids(edges)).toEqual([
      'Keep->Street-Gate',
      `Keep->${HALL}-sublocation`,
      `${HALL}->Street-Out`,
      `${HALL}->${TOWER}-Up`,
      `Keep->${TOWER}-sublocation`,
      `${TOWER}->${HALL}-Down`,
      `${TOWER}->Sky-Roof`,
    ]);
    expect(edges.find(e => e.id === `Keep->${HALL}-sublocation`)).toMatchObject({ source: 'Keep', target: HALL, type: 'floating', data: { kind: 'sublocation' } });
    expect(edges.find(e => e.id === `${HALL}->Street-Out`)).toMatchObject({ source: HALL, target: 'Street', label: 'Out', type: 'floating', data: { kind: 'exit', arrow: true } });
  });

  test('exits that join the same two nodes get their own label slots', () => {
    const { edges } = build();
    const up = edges.find(e => e.id === `${HALL}->${TOWER}-Up`)!.data!.slot as { index: number; count: number };
    const down = edges.find(e => e.id === `${TOWER}->${HALL}-Down`)!.data!.slot as { index: number; count: number };
    expect([up.count, down.count]).toEqual([2, 2]);
    expect([up.index, down.index].sort()).toEqual([0, 1]);
  });

  test('an exit that does not resolve points at a node called Unknown, which has no page', () => {
    const lost = loc('Lost', { exits: [['Away', 'Nowhere']] });
    const { resolve: resolveLost, index: indexLost } = world(lost);
    const { nodes, edges } = buildLocationGraph(lost, resolveLost, indexLost);
    expect(nodes.map(n => n.id)).toEqual(['Lost', 'Unknown']);
    expect(edges.map(e => e.id)).toEqual(['Lost->Unknown-Away']);
    expect(nodes[1].data).not.toHaveProperty('path');
  });

  test('an exit to a sublocation does not add an external node', () => {
    const inner = loc('Inner');
    const outer = loc('Outer', { subs: [inner], exits: [['In', 'Inner']] });
    const { resolve: r, index: i } = world(outer);
    expect(ids(buildLocationGraph(outer, r, i).nodes)).toEqual(['Outer', key('Outer', 'Inner')]);
  });

  test('tags travel with the exit', () => {
    const a = loc('A', { exits: [['Door', 'B', ['Hidden']]] });
    const { resolve: r, index: i } = world(a, loc('B'));
    expect(buildLocationGraph(a, r, i).edges[0].data?.tags).toEqual([{ tag: 'Hidden' }]);
  });

  test('a location the world does not hold is drawn as a top-level one with its sublocations', () => {
    const stray = loc('Stray', { subs: [loc('Shed')] });
    const { nodes } = buildLocationGraph(stray, resolverFor(stray), indexLocations([]));
    expect(ids(nodes)).toEqual(['Stray', key('Stray', 'Shed')]);
  });

  describe('two sublocations of one name', () => {
    const entrance1 = loc('Entrance', { exits: [['Deeper', 'Dungeon 1/Hall']] });
    const hall1 = loc('Hall', { exits: [['Back', 'Dungeon 1/Entrance'], ['Across', 'Dungeon 2/Entrance']] });
    const dungeon1 = loc('Dungeon 1', { subs: [entrance1, hall1], entry: 'Dungeon 1/Entrance' });
    const entrance2 = loc('Entrance', { exits: [['Out', 'Dungeon 1/Entrance']] });
    const dungeon2 = loc('Dungeon 2', { subs: [entrance2], entry: 'Dungeon 2/Entrance' });
    const twins = world(dungeon1, dungeon2);
    const [E1, E2, H1] = [key('Dungeon 1', 'Entrance'), key('Dungeon 2', 'Entrance'), key('Dungeon 1', 'Hall')];

    test('each is its own node, under its own parent', () => {
      const first = buildLocationGraph(dungeon1, twins.resolve, twins.index);
      const second = buildLocationGraph(dungeon2, twins.resolve, twins.index);
      expect(ids(first.nodes.filter(n => n.parentId !== undefined))).toEqual([E1, H1]);
      expect(ids(second.nodes.filter(n => n.parentId !== undefined))).toEqual([E2]);
      expect(first.nodes.find(n => n.id === E1)).toMatchObject({ parentId: 'Dungeon 1', data: { location: 'Entrance', path: ['Dungeon 1', 'Entrance'] } });
      expect(second.nodes.find(n => n.id === E2)).toMatchObject({ parentId: 'Dungeon 2', data: { location: 'Entrance', path: ['Dungeon 2', 'Entrance'] } });
    });

    test('an exit to the twin in another parent lands on that twin, as an external node', () => {
      const { nodes, edges } = buildLocationGraph(dungeon1, twins.resolve, twins.index);
      expect(nodes.find(n => n.id === E2)).toMatchObject({ data: { kind: 'external', path: ['Dungeon 2', 'Entrance'] } });
      expect(edges.find(e => e.id === `${H1}->${E2}-Across`)).toMatchObject({ source: H1, target: E2 });
      expect(edges.find(e => e.id === `${H1}->${E1}-Back`)).toMatchObject({ source: H1, target: E1 });
    });

    test('the entry is the twin the entry names, not the first of that name', () => {
      const second = buildLocationGraph(dungeon2, twins.resolve, twins.index);
      expect(second.nodes.find(n => n.id === E2)).toMatchObject({ data: { kind: 'entry', isEntry: true } });
      const first = buildLocationGraph(dungeon1, twins.resolve, twins.index);
      expect(first.nodes.find(n => n.id === E1)).toMatchObject({ data: { kind: 'entry', isEntry: true } });
      expect(first.nodes.find(n => n.id === H1)).toMatchObject({ data: { kind: 'sub', isEntry: false } });
    });

    test('a twin at the top level and in a parent are different nodes', () => {
      const top = loc('Entrance');
      const dungeon = loc('Dungeon', { subs: [loc('Entrance')], exits: [['Out', 'Entrance']] });
      const { resolve: r, index: i } = world(top, dungeon);
      const { nodes } = buildLocationGraph(dungeon, r, i);
      expect(ids(nodes)).toEqual(['Dungeon', 'Entrance', key('Dungeon', 'Entrance')]);
    });
  });

  test('a sublocation whose bare name is its alone remembers the id its position was saved under', () => {
    const { nodes } = build();
    expect(nodes.find(n => n.id === HALL)?.data.legacyId).toBe('Hall');
    expect(nodes.find(n => n.id === 'Keep')?.data).not.toHaveProperty('legacyId');
    expect(nodes.find(n => n.id === 'Sky')?.data).not.toHaveProperty('legacyId');
  });

  test('a name two locations share has no old id to fall back to', () => {
    const a = loc('A', { subs: [loc('Twin')] });
    const b = loc('B', { subs: [loc('Twin')] });
    const { resolve: r, index: i } = world(a, b);
    expect(buildLocationGraph(a, r, i).nodes.find(n => n.id === key('A', 'Twin'))?.data).not.toHaveProperty('legacyId');
  });
});

describe('buildWorldGraph', () => {
  const cellar = loc('Cellar', { exits: [['Out', 'Market']] });
  const attic = loc('Attic');
  const house = loc('House', { subs: [cellar, attic], entry: 'Attic', exits: [['Door', 'Market']] });
  const market = loc('Market', { exits: [['Home', 'House'], ['Cellar door', 'Cellar']] });
  const wall = loc('Wall');
  const gate = loc('Gate', { exits: [['Walk', 'Market']] });
  const town = loc('Town', { subs: [house, market, gate, wall] });
  const woods = loc('Woods', { exits: [['Path', 'Market']] });
  const { roots, resolve } = world(town, woods);
  const [HOUSE, MARKET, GATE, WALL, CELLAR, ATTIC] = [
    key('Town', 'House'), key('Town', 'Market'), key('Town', 'Gate'), key('Town', 'Wall'),
    key('Town', 'House', 'Cellar'), key('Town', 'House', 'Attic'),
  ];

  test('only the top-level locations are shown while nothing is open', () => {
    const graph = buildWorldGraph(roots, [], resolve);
    expect(ids(graph.nodes)).toEqual(['Town', 'Woods']);
    expect(kinds(graph)).toEqual({ Town: 'root', Woods: 'root' });
    expect(graph.nodes.find(n => n.id === 'Town')?.data).toMatchObject({ childCount: 4, expanded: false });
    expect(graph.nodes.find(n => n.id === 'Woods')?.data).toMatchObject({ childCount: 0, expanded: false });
  });

  test('no node has a parent: the world map positions are all absolute', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    expect(graph.nodes.every(n => n.parentId === undefined)).toBe(true);
  });

  test('opening a group adds its children and a contains edge to each', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    expect(ids(graph.nodes)).toEqual(['Town', HOUSE, MARKET, GATE, WALL, 'Woods']);
    expect(graph.nodes.find(n => n.id === 'Town')?.data).toMatchObject({ expanded: true });
    expect(ids(graph.edges.filter(e => e.data?.kind === 'sublocation'))).toEqual([
      `Town->${HOUSE}-sublocation`, `Town->${MARKET}-sublocation`, `Town->${GATE}-sublocation`, `Town->${WALL}-sublocation`,
    ]);
  });

  test('a node knows its page: the names that lead to it', () => {
    const graph = buildWorldGraph(roots, ['Town', HOUSE], resolve);
    expect(graph.nodes.find(n => n.id === CELLAR)?.data).toMatchObject({ location: 'Cellar', path: ['Town', 'House', 'Cellar'] });
    expect(graph.nodes.find(n => n.id === 'Woods')?.data).toMatchObject({ location: 'Woods', path: ['Woods'] });
  });

  test('a child of a group that is closed stays hidden even if it was opened itself', () => {
    const graph = buildWorldGraph(roots, [HOUSE], resolve);
    expect(ids(graph.nodes)).toEqual(['Town', 'Woods']);
  });

  test('three levels deep, and the entry child is the entry', () => {
    const graph = buildWorldGraph(roots, ['Town', HOUSE], resolve);
    expect(ids(graph.nodes)).toEqual(['Town', HOUSE, CELLAR, ATTIC, MARKET, GATE, WALL, 'Woods']);
    expect(kinds(graph)).toMatchObject({ Town: 'root', [HOUSE]: 'sub', [CELLAR]: 'sub', [ATTIC]: 'entry' });
  });

  test('ids do not change when a group is opened or closed', () => {
    const closed = buildWorldGraph(roots, [], resolve);
    const open = buildWorldGraph(roots, ['Town'], resolve);
    for (const id of ids(closed.nodes)) expect(ids(open.nodes)).toContain(id);
    expect(ids(buildWorldGraph(roots, [], resolve).nodes)).toEqual(ids(closed.nodes));
  });

  test('an exit from a deep child to another group is drawn between the two shown places', () => {
    const graph = buildWorldGraph(roots, [], resolve);
    const exits = graph.edges.filter(e => e.data?.kind === 'exit');
    expect(exits.map(e => [e.source, e.target])).toEqual([['Woods', 'Town']]);
  });

  test('an exit inside one shown node disappears', () => {
    const graph = buildWorldGraph(roots, [], resolve);
    expect(graph.edges.some(e => e.source === e.target)).toBe(false);
    expect(graph.edges.find(e => e.id.startsWith('Town->Town'))).toBeUndefined();
  });

  test('a single exit keeps its own name', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    const walk = graph.edges.find(e => e.id === `${GATE}->${MARKET}-Walk`);
    expect(walk).toMatchObject({ label: 'Walk', source: GATE, target: MARKET });
    expect(walk?.data?.bundled).toBeUndefined();
  });

  test('several exits between the same two nodes become one edge, and split when an end opens', () => {
    const closed = buildWorldGraph(roots, ['Town'], resolve);
    const bundle = closed.edges.find(e => e.source === HOUSE && e.target === MARKET);
    expect(bundle).toMatchObject({ id: `${HOUSE}->${MARKET}-rollup`, label: '2 exits', data: { bundled: 2, tags: [], kind: 'exit' } });

    const open = buildWorldGraph(roots, ['Town', HOUSE], resolve);
    expect(open.edges.find(e => e.id === `${HOUSE}->${MARKET}-rollup`)).toBeUndefined();
    expect(open.edges.find(e => e.id === `${HOUSE}->${MARKET}-Door`)).toMatchObject({ label: 'Door' });
    expect(open.edges.find(e => e.id === `${CELLAR}->${MARKET}-Out`)).toMatchObject({ label: 'Out' });
  });

  test('the opposite direction is a separate edge', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    const between = graph.edges.filter(e => e.data?.kind === 'exit' && ((e.source === HOUSE && e.target === MARKET) || (e.source === MARKET && e.target === HOUSE)));
    expect(between.map(e => e.id).sort()).toEqual([`${HOUSE}->${MARKET}-rollup`, `${MARKET}->${HOUSE}-rollup`].sort());
  });

  test('an exit into a child of a closed group goes to the group', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    expect(graph.edges.find(e => e.id === `${MARKET}->${HOUSE}-rollup`)).toMatchObject({ label: '2 exits', data: { bundled: 2 } });
    const split = buildWorldGraph(roots, ['Town', HOUSE], resolve);
    expect(split.edges.find(e => e.id === `${MARKET}->${HOUSE}-Home`)).toMatchObject({ label: 'Home' });
    expect(split.edges.find(e => e.id === `${MARKET}->${CELLAR}-Cellar door`)).toMatchObject({ label: 'Cellar door' });
  });

  test('an exit whose target does not resolve is skipped', () => {
    const a = loc('A', { exits: [['Away', 'Nowhere'], ['Next', 'B']] });
    const b = loc('B');
    const graph = buildWorldGraph([a, b], [], resolverFor(a, b));
    expect(ids(graph.edges)).toEqual(['A->B-Next']);
  });

  test('parallel exits get label slots', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    const slots = graph.edges.filter(e => e.data?.kind === 'exit' && e.data.slot).map(e => e.data!.slot as { count: number });
    expect(slots.length).toBeGreaterThan(0);
    const homeAndRollup = graph.edges.filter(e => e.id === `${MARKET}->${HOUSE}-rollup` || e.id === `${HOUSE}->${MARKET}-rollup`).map(e => (e.data!.slot as { count: number }).count);
    expect(homeAndRollup).toEqual([2, 2]);
  });

  test('a location the caller hides takes its sublocations and exits with it', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve, id => id !== MARKET);
    expect(ids(graph.nodes)).toEqual(['Town', HOUSE, GATE, WALL, 'Woods']);
    expect(graph.edges.some(e => e.source === MARKET || e.target === MARKET)).toBe(false);
  });

  test('siblings that share a name (an error in the world) are shown once', () => {
    const twin = [loc('Twin'), loc('Twin')];
    expect(ids(buildWorldGraph(twin, [], resolverFor(...twin)).nodes)).toEqual(['Twin']);
  });

  test('an empty world is an empty graph', () => {
    expect(buildWorldGraph([], [], resolverFor())).toEqual({ nodes: [], edges: [] });
  });

  describe('two sublocations of one name', () => {
    const entrance1 = loc('Entrance', { exits: [['Next door', 'Dungeon 2/Entrance']] });
    const entrance2 = loc('Entrance', { exits: [['Next door', 'Dungeon 1/Entrance']] });
    const dungeon1 = loc('Dungeon 1', { subs: [entrance1, loc('Hall')], entry: 'Dungeon 1/Entrance' });
    const dungeon2 = loc('Dungeon 2', { subs: [entrance2], entry: 'Dungeon 2/Entrance' });
    const twins = world(dungeon1, dungeon2);
    const [E1, E2] = [key('Dungeon 1', 'Entrance'), key('Dungeon 2', 'Entrance')];

    test('both are shown, each under its own group', () => {
      const graph = buildWorldGraph(twins.roots, ['Dungeon 1', 'Dungeon 2'], twins.resolve);
      expect(ids(graph.nodes)).toEqual(['Dungeon 1', E1, key('Dungeon 1', 'Hall'), 'Dungeon 2', E2]);
      expect(ids(graph.edges.filter(e => e.data?.kind === 'sublocation'))).toEqual([
        `Dungeon 1->${E1}-sublocation`, `Dungeon 1->${key('Dungeon 1', 'Hall')}-sublocation`, `Dungeon 2->${E2}-sublocation`,
      ]);
    });

    test('each is the entry of its own parent', () => {
      const graph = buildWorldGraph(twins.roots, ['Dungeon 1', 'Dungeon 2'], twins.resolve);
      expect(kinds(graph)).toMatchObject({ [E1]: 'entry', [E2]: 'entry', [key('Dungeon 1', 'Hall')]: 'sub' });
    });

    test('an exit lands on the twin it names', () => {
      const graph = buildWorldGraph(twins.roots, ['Dungeon 1', 'Dungeon 2'], twins.resolve);
      const exits = graph.edges.filter(e => e.data?.kind === 'exit');
      expect(exits.map(e => [e.source, e.target])).toEqual([[E1, E2], [E2, E1]]);
    });

    test('a closed group draws an exit to its twin between the groups, and opening one splits it out', () => {
      const closed = buildWorldGraph(twins.roots, [], twins.resolve);
      expect(closed.edges.filter(e => e.data?.kind === 'exit').map(e => [e.source, e.target])).toEqual([['Dungeon 1', 'Dungeon 2'], ['Dungeon 2', 'Dungeon 1']]);
      const oneOpen = buildWorldGraph(twins.roots, ['Dungeon 1'], twins.resolve);
      expect(oneOpen.edges.filter(e => e.data?.kind === 'exit').map(e => [e.source, e.target])).toEqual([[E1, 'Dungeon 2'], ['Dungeon 2', E1]]);
    });

    test('a group is opened by its own key, not by the name it shares', () => {
      const graph = buildWorldGraph(
        [loc('P', { subs: [loc('Twin', { subs: [loc('Leaf 1')] })] }), loc('Q', { subs: [loc('Twin', { subs: [loc('Leaf 2')] })] })],
        ['P', 'Q', key('Q', 'Twin')],
        resolverFor(),
      );
      expect(ids(graph.nodes)).toEqual(['P', key('P', 'Twin'), 'Q', key('Q', 'Twin'), key('Q', 'Twin', 'Leaf 2')]);
    });
  });

  describe('groups saved by an older version, which held bare names', () => {
    test('a bare name that only one nested location has opens that location', () => {
      const graph = buildWorldGraph(roots, ['Town', 'House'], resolve);
      expect(ids(graph.nodes)).toEqual(['Town', HOUSE, CELLAR, ATTIC, MARKET, GATE, WALL, 'Woods']);
      expect(graph.nodes.find(n => n.id === HOUSE)?.data).toMatchObject({ expanded: true });
    });

    test('a bare name that several locations have opens none of them', () => {
      const graph = buildWorldGraph(
        [loc('P', { subs: [loc('Twin', { subs: [loc('Leaf')] })] }), loc('Q', { subs: [loc('Twin', { subs: [loc('Leaf')] })] })],
        ['P', 'Q', 'Twin'],
        resolverFor(),
      );
      expect(ids(graph.nodes)).toEqual(['P', key('P', 'Twin'), 'Q', key('Q', 'Twin')]);
      expect(graph.nodes.every(n => n.data.expanded !== true || n.data.childCount === 1)).toBe(true);
      expect(graph.nodes.find(n => n.id === key('P', 'Twin'))?.data.expanded).toBe(false);
    });
  });

  test('nodes remember the id their position was saved under, while that name is theirs alone', () => {
    const graph = buildWorldGraph(roots, ['Town'], resolve);
    expect(graph.nodes.find(n => n.id === HOUSE)?.data.legacyId).toBe('House');
    expect(graph.nodes.find(n => n.id === 'Town')?.data).not.toHaveProperty('legacyId');
  });
});

describe('graphKey', () => {
  const a = loc('A', { exits: [['Go', 'B']] });
  const b = loc('B');
  const resolve = resolverFor(a, b);

  test('the same world gives the same key', () => {
    expect(graphKey(buildWorldGraph([a, b], [], resolve))).toBe(graphKey(buildWorldGraph([a, b], [], resolve)));
  });

  test('a node, an edge or a label that changes changes the key', () => {
    const base = graphKey(buildWorldGraph([a, b], [], resolve));
    expect(graphKey(buildWorldGraph([a, b, loc('C')], [], resolve))).not.toBe(base);
    const renamed = loc('A', { exits: [['Walk', 'B']] });
    expect(graphKey(buildWorldGraph([renamed, b], [], resolverFor(renamed, b)))).not.toBe(base);
    const tagged = loc('A', { exits: [['Go', 'B', ['Hidden']]] });
    expect(graphKey(buildWorldGraph([tagged, b], [], resolverFor(tagged, b)))).not.toBe(base);
  });

  test('where a node is does not matter', () => {
    const graph = buildWorldGraph([a, b], [], resolve);
    const moved = { ...graph, nodes: graph.nodes.map(n => ({ ...n, position: { x: 99, y: 99 } })) };
    expect(graphKey(moved)).toBe(graphKey(graph));
  });
});

describe('exits into another world', () => {
  const PORTAL = 'portal:Under:Dungeon›Gate';
  const withDoor = (location: SerializedLocation, name = 'Door') => {
    location.exits.push({ $type: 'LocationExit', name, foreignWorld: 'Under', foreignPath: ['Dungeon', 'Gate'], identifiers: [] } as never);
    return location;
  };

  test('the location page draws the place in the other world as one node, joined by the exit', () => {
    const town = withDoor(loc('Town', { exits: [['Road', 'Farm']] }));
    const farm = loc('Farm');
    const { resolve, index } = world(town, farm);
    const { nodes, edges } = buildLocationGraph(town, resolve, index);

    const portal = nodes.find(n => n.id === PORTAL)!;
    expect(portal.data).toMatchObject({ kind: 'external', world: 'Under', foreignPath: ['Dungeon', 'Gate'], location: 'Under › Dungeon › Gate' });
    expect(edges.find(e => e.target === PORTAL)).toMatchObject({ source: key('Town'), label: 'Door' });
    expect(edges.some(e => e.target === key('Farm'))).toBe(true);
  });

  test('two exits to the same place share its node', () => {
    const keep = loc('Keep', { subs: [withDoor(loc('Hall'), 'Hatch')] });
    withDoor(keep);
    const { resolve, index } = world(keep);
    const { nodes, edges } = buildLocationGraph(keep, resolve, index);
    expect(nodes.filter(n => n.id === PORTAL)).toHaveLength(1);
    expect(edges.filter(e => e.target === PORTAL).map(e => e.label).sort()).toEqual(['Door', 'Hatch']);
  });

  test('the world page draws it from the nearest place that is shown, and does not bundle it with local exits', () => {
    const keep = loc('Keep', { subs: [withDoor(loc('Hall'))], exits: [['Gate', 'Street']] });
    const street = loc('Street');
    const { roots, resolve } = world(keep, street);

    const closed = buildWorldGraph(roots, [], resolve);
    expect(closed.edges.find(e => e.target === PORTAL)).toMatchObject({ source: key('Keep'), label: 'Door' });
    expect(closed.nodes.find(n => n.id === PORTAL)?.data).toMatchObject({ world: 'Under' });
    expect(closed.edges.find(e => e.target === key('Street'))?.label).toBe('Gate');

    const open = buildWorldGraph(roots, [key('Keep')], resolve);
    expect(open.edges.find(e => e.target === PORTAL)?.source).toBe(key('Keep', 'Hall'));
  });

  test('a graph without such exits is unchanged', () => {
    const a = loc('A', { exits: [['To B', 'B']] });
    const b = loc('B');
    const { roots, resolve } = world(a, b);
    expect(buildWorldGraph(roots, [], resolve).nodes.some(n => String(n.id).startsWith('portal:'))).toBe(false);
  });
});
