import { describe, expect, test } from 'vitest';
import {
  canonicalKeys,
  indexLocations,
  KEY_SEPARATOR,
  locationKey,
  locationRoute,
  parseLocationRoute,
  readWithLegacy,
  withLegacyKeys,
  type LocationLike,
} from './location-identity';

const loc = (name: string, ...sublocations: LocationLike[]): LocationLike => ({ name, sublocations });

// Two dungeons that each have an Entrance, a Hall only the first has, and a Barrel whose name is used once.
const world = [
  loc('Dungeon 1', loc('Entrance', loc('Torch Room')), loc('Hall')),
  loc('Dungeon 2', loc('Entrance')),
  loc('Cellar', loc('Barrel')),
  loc('Hall'),
];

describe('locationKey', () => {
  test('a top-level name is its own key', () => {
    expect(locationKey(['High Castle'])).toBe('High Castle');
    expect(locationKey(['Fort - North (old)'])).toBe('Fort - North (old)');
  });

  test('a sublocation is its names joined from the top', () => {
    expect(locationKey(['Dungeon 1', 'Entrance'])).toBe(`Dungeon 1${KEY_SEPARATOR}Entrance`);
    expect(locationKey(['Dungeon 1', 'Entrance', 'Torch Room'])).toBe(`Dungeon 1${KEY_SEPARATOR}Entrance${KEY_SEPARATOR}Torch Room`);
  });

  test('two different paths never share a key, whatever the names hold', () => {
    const awkward = ['A', 'B', `A${KEY_SEPARATOR}B`, '%', '%3E', `A%3EB`, `A%${KEY_SEPARATOR}B`, '', ' ', '/', '..'];
    const seen = new Map<string, string>();
    const paths: string[][] = [];
    for (const a of awkward) {
      paths.push([a]);
      for (const b of awkward) {
        paths.push([a, b]);
        for (const c of awkward) paths.push([a, b, c]);
      }
    }
    for (const path of paths) {
      const key = locationKey(path);
      const other = seen.get(key);
      expect(other === undefined || other === JSON.stringify(path), `${JSON.stringify(path)} and ${other} are both ${key}`).toBe(true);
      seen.set(key, JSON.stringify(path));
    }
  });

  test('a key is a usable folder name: no slash, backslash or other character a folder refuses is added', () => {
    expect(locationKey(['Dungeon 1', 'Entrance'])).not.toMatch(/[\\/:*?"<>|]/);
  });
});

describe('locationRoute and parseLocationRoute', () => {
  test('one segment per name, each encoded', () => {
    expect(locationRoute(['Dungeon 1', 'Entrance'])).toBe('/location/Dungeon%201/Entrance');
    expect(locationRoute(['High Castle'])).toBe('/location/High%20Castle');
  });

  test('a path comes back as it went in, including awkward names', () => {
    for (const path of [['A'], ['A', 'B'], ['Dungeon 1', 'Entrance', 'Torch Room'], ['a/b', 'c'], ['100%', 'x y'], ['What?', '#1'], ['›']]) {
      expect(parseLocationRoute(locationRoute(path))).toEqual(path);
    }
  });

  test('a slash inside a name stays inside the name', () => {
    expect(locationRoute(['a/b'])).toBe('/location/a%2Fb');
    expect(parseLocationRoute('/location/a%2Fb')).toEqual(['a/b']);
  });

  test('an address with a single name (the form before sublocations could share names) is one name', () => {
    expect(parseLocationRoute('/location/Entrance')).toEqual(['Entrance']);
  });

  test('another page, or no name, is not a location address', () => {
    expect(parseLocationRoute('/map')).toBeUndefined();
    expect(parseLocationRoute('/quests/Q')).toBeUndefined();
    expect(parseLocationRoute('/location/')).toBeUndefined();
    expect(parseLocationRoute('/location')).toBeUndefined();
  });

  test('a stray slash or a broken escape does not throw', () => {
    expect(parseLocationRoute('/location/A//B/')).toEqual(['A', 'B']);
    expect(parseLocationRoute('/location/100%')).toEqual(['100%']);
  });
});

describe('indexLocations', () => {
  const index = indexLocations(world);
  const keyOf = (...path: string[]) => index.byKey(locationKey(path))?.key;

  test('lists every location, parents before children, siblings in order', () => {
    expect(index.entries.map(e => e.path.join(' > '))).toEqual([
      'Dungeon 1',
      'Dungeon 1 > Entrance',
      'Dungeon 1 > Entrance > Torch Room',
      'Dungeon 1 > Hall',
      'Dungeon 2',
      'Dungeon 2 > Entrance',
      'Cellar',
      'Cellar > Barrel',
      'Hall',
    ]);
  });

  test('two sublocations of one name are two entries with their own keys', () => {
    expect(keyOf('Dungeon 1', 'Entrance')).toBeDefined();
    expect(keyOf('Dungeon 2', 'Entrance')).toBeDefined();
    expect(keyOf('Dungeon 1', 'Entrance')).not.toBe(keyOf('Dungeon 2', 'Entrance'));
  });

  test('an entry knows its place in the tree', () => {
    const hall = index.byKey(locationKey(['Dungeon 1', 'Hall']))!;
    expect(hall.parent?.key).toBe('Dungeon 1');
    expect(index.byKey('Dungeon 1')!.children.map(c => c.key)).toEqual([locationKey(['Dungeon 1', 'Entrance']), locationKey(['Dungeon 1', 'Hall'])]);
    expect(index.byKey('Cellar')!.parent).toBeUndefined();
  });

  test('a node is found by the object itself, not by its name', () => {
    const [dungeon1, dungeon2] = world;
    expect(index.entryOf(dungeon1.sublocations[0])?.key).toBe(locationKey(['Dungeon 1', 'Entrance']));
    expect(index.entryOf(dungeon2.sublocations[0])?.key).toBe(locationKey(['Dungeon 2', 'Entrance']));
    expect(index.entryOf({ name: 'Entrance', sublocations: [] })).toBeUndefined();
    expect(index.entryOf(undefined)).toBeUndefined();
  });

  test('a name is unique only while one location of the whole world has it', () => {
    expect(index.isUnique('Barrel')).toBe(true);
    expect(index.isUnique('Cellar')).toBe(true);
    expect(index.isUnique('Entrance')).toBe(false);
    expect(index.isUnique('Hall')).toBe(false);
    expect(index.isUnique('Nowhere')).toBe(false);
  });

  test('the old key of a nested location is its bare name while that name is its alone', () => {
    expect(index.byKey(locationKey(['Cellar', 'Barrel']))!.legacyKey).toBe('Barrel');
    expect(index.byKey(locationKey(['Dungeon 1', 'Entrance', 'Torch Room']))!.legacyKey).toBe('Torch Room');
    expect(index.byKey(locationKey(['Dungeon 1', 'Entrance']))!.legacyKey).toBeUndefined();
    expect(index.byKey(locationKey(['Dungeon 1', 'Hall']))!.legacyKey).toBeUndefined();
  });

  test('a top-level location needs no old key, unless its name is escaped in the key', () => {
    expect(index.byKey('Cellar')!.legacyKey).toBeUndefined();
    const escaped = indexLocations([loc('100% safe')]);
    expect(escaped.entries[0].key).toBe('100%25 safe');
    expect(escaped.entries[0].legacyKey).toBe('100% safe');
  });

  test('siblings of the same name (an error in the world) are shown once', () => {
    const twin = indexLocations([loc('Twin'), loc('Twin')]);
    expect(twin.entries.map(e => e.key)).toEqual(['Twin']);
  });

  test('an empty world is an empty index', () => {
    const empty = indexLocations([]);
    expect(empty.entries).toEqual([]);
    expect(empty.resolve(['A'])).toEqual({ kind: 'missing' });
  });
});

describe('resolve', () => {
  const index = indexLocations(world);
  const found = (names: string[]) => {
    const match = index.resolve(names);
    return match.kind === 'found' ? match.entry.path.join(' > ') : match.kind;
  };

  test('follows the path from a top-level location', () => {
    expect(found(['Dungeon 1'])).toBe('Dungeon 1');
    expect(found(['Dungeon 1', 'Entrance'])).toBe('Dungeon 1 > Entrance');
    expect(found(['Dungeon 2', 'Entrance'])).toBe('Dungeon 2 > Entrance');
    expect(found(['Dungeon 1', 'Entrance', 'Torch Room'])).toBe('Dungeon 1 > Entrance > Torch Room');
  });

  test('a path through the wrong parent is nothing', () => {
    expect(found(['Dungeon 2', 'Hall'])).toBe('missing');
    expect(found(['Dungeon 2', 'Entrance', 'Torch Room'])).toBe('missing');
    expect(found(['Nowhere', 'Entrance'])).toBe('missing');
    expect(found([])).toBe('missing');
  });

  test('a single name that only one sublocation has still finds it', () => {
    expect(found(['Barrel'])).toBe('Cellar > Barrel');
    expect(found(['Torch Room'])).toBe('Dungeon 1 > Entrance > Torch Room');
  });

  test('a single name several sublocations have is ambiguous, and lists them', () => {
    const match = index.resolve(['Entrance']);
    expect(match.kind).toBe('ambiguous');
    expect(match.kind === 'ambiguous' && match.candidates.map(c => c.path.join(' > '))).toEqual(['Dungeon 1 > Entrance', 'Dungeon 2 > Entrance']);
  });

  test('a top-level location wins over a sublocation of the same name', () => {
    expect(found(['Hall'])).toBe('Hall');
  });

  test('a longer path never falls back to the old single-name form', () => {
    expect(found(['Cellar', 'Nope'])).toBe('missing');
    expect(found(['Barrel', 'Nope'])).toBe('missing');
    expect(found(['Hall', 'Entrance'])).toBe('missing');
  });
});

describe('canonicalKeys', () => {
  const index = indexLocations(world);
  const barrel = locationKey(['Cellar', 'Barrel']);

  test('a current key stays, an old bare name becomes the key of the one location that had it', () => {
    expect(canonicalKeys(index, ['Dungeon 1', barrel])).toEqual(['Dungeon 1', barrel]);
    expect(canonicalKeys(index, ['Barrel'])).toEqual([barrel]);
  });

  test('an old name several locations share, or none has, is left as it was', () => {
    expect(canonicalKeys(index, ['Entrance', 'Gone'])).toEqual(['Entrance', 'Gone']);
  });

  test('a saved key that is also the old key of another location stays the key it is', () => {
    // The top-level "P>N" (the separator in its name) was filed as "P>N"; the sublocation N of P is now keyed the same.
    const clash = indexLocations([loc('P', loc('N')), loc(`P${KEY_SEPARATOR}N`)]);
    expect(clash.byKey(locationKey(['P', 'N']))).toBeDefined();
    expect(canonicalKeys(clash, [locationKey(['P', 'N'])])).toEqual([locationKey(['P', 'N'])]);
  });

  test('the old and the current spelling of one key come out once', () => {
    expect(canonicalKeys(index, ['Barrel', barrel])).toEqual([barrel]);
  });
});

describe('readWithLegacy', () => {
  const store = (data: Record<string, Record<string, number>>) => {
    const calls: string[] = [];
    return { calls, read: async (key: string) => { calls.push(key); return data[key] ?? {}; } };
  };

  test('what is saved under the key is used, and the old key is not asked', async () => {
    const { read, calls } = store({ new: { a: 1 }, old: { a: 2 } });
    expect(await readWithLegacy(read, 'new', 'old')).toEqual({ value: { a: 1 }, fromLegacy: false });
    expect(calls).toEqual(['new']);
  });

  test('with nothing under the key, what was saved under the old one is used and marked', async () => {
    const { read } = store({ old: { a: 2 } });
    expect(await readWithLegacy(read, 'new', 'old')).toEqual({ value: { a: 2 }, fromLegacy: true });
  });

  test('nothing under either is empty and not marked', async () => {
    const { read } = store({});
    expect(await readWithLegacy(read, 'new', 'old')).toEqual({ value: {}, fromLegacy: false });
  });

  test('a location with no old key asks once', async () => {
    const { read, calls } = store({ old: { a: 2 } });
    expect(await readWithLegacy(read, 'new', undefined)).toEqual({ value: {}, fromLegacy: false });
    expect(calls).toEqual(['new']);
  });
});

describe('withLegacyKeys', () => {
  const nodes = [{ id: 'A' }, { id: `A${KEY_SEPARATOR}B`, legacyId: 'B' }, { id: `A${KEY_SEPARATOR}C`, legacyId: 'C' }, { id: 'D', legacyId: 'D2' }];

  test('a node with nothing under its id gets what was saved under its old one', () => {
    const result = withLegacyKeys({ A: 1, B: 2 }, nodes);
    expect(result[`A${KEY_SEPARATOR}B`]).toBe(2);
    expect(result.A).toBe(1);
  });

  test('what is saved under the current id wins', () => {
    expect(withLegacyKeys({ B: 2, [`A${KEY_SEPARATOR}B`]: 9 }, nodes)[`A${KEY_SEPARATOR}B`]).toBe(9);
  });

  test('a node without an old position gets none, and the input is not changed', () => {
    const input = { B: 2 };
    const result = withLegacyKeys(input, nodes);
    expect(Object.keys(result)).not.toContain(`A${KEY_SEPARATOR}C`);
    expect(Object.keys(result)).not.toContain('D');
    expect(input).toEqual({ B: 2 });
  });
});
