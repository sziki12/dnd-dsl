import { describe, expect, test } from 'vitest';
import { collectEntityNames, enclosingQuestAt, entityAt, entityRoute, stringAt, type NamedWorld } from './entity-at-cursor';

const world: NamedWorld = {
  World: {
    locations: [
      { name: 'High Castle', sublocations: [{ name: 'Dungeon', sublocations: [{ name: 'Cell' }] }] },
      { name: 'Cozy Village' },
      { name: 'Shared' },
    ],
    npcs: [{ name: 'First NPC' }, { name: 'Shared' }],
    factions: [{ name: 'Guards' }],
    quests: [
      { name: 'Rising Dead', objectives: [{ name: 'Gather Bones' }, { name: 'Deliver' }, { name: 'Report back' }] },
      { name: 'Lonely' },
      { name: 'Old Debts', objectives: [{ name: 'Report back' }] },
    ],
    events: [{ name: 'The Beginning' }],
  },
};
const names = collectEntityNames(world);

/** The column of the first character of `needle` plus one, so the caret is inside the string. */
const inside = (line: string, needle: string) => line.indexOf(needle) + 2;

describe('collectEntityNames', () => {
  test('collects nested sublocations and each quest objective with its quest', () => {
    expect([...names.location].sort()).toEqual(['Cell', 'Cozy Village', 'Dungeon', 'High Castle', 'Shared']);
    expect(names.objective.get('Gather Bones')).toEqual(['Rising Dead']);
    expect([...names.event]).toEqual(['The Beginning']);
  });

  test('an objective name two quests use lists both quests, in order', () => {
    expect(names.objective.get('Report back')).toEqual(['Rising Dead', 'Old Debts']);
  });

  test('an empty or missing world gives empty sets', () => {
    expect(collectEntityNames(undefined).location.size).toBe(0);
    expect(collectEntityNames({}).objective.size).toBe(0);
  });
});

describe('stringAt', () => {
  const line = '\texit "Front Door" to "High Castle" [locked]';

  test('finds the string the caret is inside', () => {
    expect(stringAt(line, inside(line, 'High Castle'))?.value).toBe('High Castle');
    expect(stringAt(line, inside(line, 'Front Door'))?.value).toBe('Front Door');
  });

  test('accepts the caret on either quote', () => {
    expect(stringAt('x "a"', 3)?.value).toBe('a');
    expect(stringAt('x "a"', 6)?.value).toBe('a');
  });

  test('nothing outside a string', () => {
    expect(stringAt(line, 2)).toBeUndefined();
    expect(stringAt('no strings here', 5)).toBeUndefined();
  });

  test('single quotes and escaped quotes', () => {
    expect(stringAt("let a = 'Bob'", 12)?.value).toBe('Bob');
    expect(stringAt('print "say \\"hi\\""', 10)?.value).toBe('say "hi"');
  });
});

describe('entityAt', () => {
  const at = (line: string, needle: string) => entityAt(line, inside(line, needle), names);

  test('a declaration names its own kind', () => {
    expect(at('location "High Castle"', 'High Castle')).toEqual({ kind: 'location', name: 'High Castle' });
    expect(at('npc "First NPC"', 'First NPC')).toEqual({ kind: 'npc', name: 'First NPC' });
    expect(at('	"Member of" faction "Guards"', 'Guards')).toEqual({ kind: 'faction', name: 'Guards' });
    expect(at('faction "Guards"', 'Guards')).toEqual({ kind: 'faction', name: 'Guards' });
    expect(at('quest "Rising Dead"', 'Rising Dead')).toEqual({ kind: 'quest', name: 'Rising Dead' });
    expect(at('event "The Beginning"', 'The Beginning')).toEqual({ kind: 'event', name: 'The Beginning' });
  });

  test('an exit target and an entry are locations', () => {
    expect(at('\texit "Back" to "Cozy Village"', 'Cozy Village')).toEqual({ kind: 'location', name: 'Cozy Village' });
    expect(at('\tentry "Dungeon"', 'Dungeon')).toEqual({ kind: 'location', name: 'Dungeon' });
  });

  test('trigger and on trigger name an event', () => {
    expect(at('    trigger "The Beginning"', 'The Beginning')).toEqual({ kind: 'event', name: 'The Beginning' });
    expect(at('on trigger "The Beginning" do', 'The Beginning')).toEqual({ kind: 'event', name: 'The Beginning' });
  });

  test('status words look through to the entity word before them', () => {
    expect(at('enabled on quest completed "Rising Dead"', 'Rising Dead')).toEqual({ kind: 'quest', name: 'Rising Dead' });
    expect(at('requirement objective completed "Deliver"', 'Deliver')).toEqual({
      kind: 'objective', name: 'Deliver', questName: 'Rising Dead',
    });
  });

  test('an objective carries its quest', () => {
    expect(at('accept objective "Gather Bones"', 'Gather Bones')).toEqual({
      kind: 'objective', name: 'Gather Bones', questName: 'Rising Dead',
    });
  });

  test('chain steps take their kind from the head or the collection word', () => {
    expect(at('location "High Castle" -> "Dungeon"', 'Dungeon')).toEqual({ kind: 'location', name: 'Dungeon', path: ['High Castle', 'Dungeon'] });
    expect(at('quest "Rising Dead" -> "Deliver"', 'Deliver')).toEqual({
      kind: 'objective', name: 'Deliver', questName: 'Rising Dead',
    });
    expect(at('location "High Castle" . sublocations "Cell"', 'Cell')).toEqual({ kind: 'location', name: 'Cell', path: ['High Castle', 'Cell'] });
    expect(at('quest "Rising Dead" . objectives "Deliver"', 'Deliver')).toMatchObject({ kind: 'objective' });
  });

  describe('a location that is written with the names that lead to it', () => {
    test('the head of a chain, and a name on its own, carry no path', () => {
      expect(at('location "High Castle" -> "Dungeon"', 'High Castle')).toEqual({ kind: 'location', name: 'High Castle' });
      expect(at('\texit "Back" to "Cozy Village"', 'Cozy Village')).toEqual({ kind: 'location', name: 'Cozy Village' });
    });

    test('every step down carries all the names before it', () => {
      expect(at('print location "High Castle" -> "Dungeon" -> "Cell"', 'Cell')).toEqual({
        kind: 'location', name: 'Cell', path: ['High Castle', 'Dungeon', 'Cell'],
      });
      expect(at('print location "High Castle" -> "Dungeon" -> "Cell"', 'Dungeon')).toEqual({
        kind: 'location', name: 'Dungeon', path: ['High Castle', 'Dungeon'],
      });
      expect(at('print location "High Castle" . sublocations "Dungeon" -> "Cell"', 'Cell')).toMatchObject({
        path: ['High Castle', 'Dungeon', 'Cell'],
      });
    });

    test('after `to` a name that other kinds share is still the location it is written as', () => {
      expect(at('\texit "In" to "High Castle" -> "Shared"', 'Shared')).toEqual({
        kind: 'location', name: 'Shared', path: ['High Castle', 'Shared'],
      });
    });

    test('a word inside an earlier string is not a keyword', () => {
      const custom = collectEntityNames({
        World: { quests: [{ name: 'Escape to Freedom', objectives: [{ name: 'Run' }] }], locations: [{ name: 'Run' }] },
      });
      const line = 'quest "Escape to Freedom" -> "Run"';
      expect(entityAt(line, inside(line, 'Run'), custom)).toEqual({ kind: 'objective', name: 'Run', questName: 'Escape to Freedom' });
      const exit = 'exit "Back to the location" to "Run"';
      expect(entityAt(exit, inside(exit, 'Run'), custom)).toEqual({ kind: 'location', name: 'Run' });
    });

    test('an exit target takes the names written after `to`', () => {
      expect(at('\texit "In" to "High Castle" -> "Dungeon"', 'Dungeon')).toEqual({
        kind: 'location', name: 'Dungeon', path: ['High Castle', 'Dungeon'],
      });
      expect(at('\texit "In" to "High Castle" -> "Dungeon" -> "Cell"', 'Cell')).toMatchObject({ path: ['High Castle', 'Dungeon', 'Cell'] });
    });

    test('names with a quote or a backslash in them are read back as written', () => {
      expect(at('print location "A \\"B\\"" -> "Dungeon"', 'Dungeon')).toMatchObject({ path: ['A "B"', 'Dungeon'] });
    });

    test('single-quoted names carry their path like double-quoted ones', () => {
      expect(at("print location 'High Castle' -> 'Dungeon'", 'Dungeon')).toMatchObject({ path: ['High Castle', 'Dungeon'] });
      expect(at(`print location 'High Castle' . sublocations "Dungeon" -> 'Cell'`, 'Cell')).toMatchObject({ path: ['High Castle', 'Dungeon', 'Cell'] });
      expect(at("\texit 'In' to 'High Castle' -> 'Dungeon'", 'Dungeon')).toMatchObject({ path: ['High Castle', 'Dungeon'] });
    });

    test('a quest chain is not taken for a location chain', () => {
      expect(at('quest "Rising Dead" -> "Deliver"', 'Deliver')).not.toHaveProperty('path');
    });
  });

  describe('an objective name that two quests use', () => {
    const shared = (quest: string) => ({ kind: 'objective', name: 'Report back', questName: quest });

    test('the quest written in front says which', () => {
      expect(at('quest "Old Debts" -> "Report back"', 'Report back')).toEqual(shared('Old Debts'));
      expect(at('quest "Rising Dead" . objectives "Report back"', 'Report back')).toEqual(shared('Rising Dead'));
      expect(at('complete objective from quest "Old Debts" -> "Report back"', 'Report back')).toEqual(shared('Old Debts'));
      expect(at('requirement objective completed quest "Old Debts" -> "Report back"', 'Report back')).toEqual(shared('Old Debts'));
    });

    test('a single-quoted quest in front says which', () => {
      expect(at("quest 'Old Debts' -> 'Report back'", 'Report back')).toEqual(shared('Old Debts'));
    });

    test('the quest in front wins over the quest the caret is in', () => {
      const line = 'fail objective from quest "Rising Dead" -> "Report back"';
      expect(entityAt(line, inside(line, 'Report back'), names, 'Old Debts')).toEqual(shared('Rising Dead'));
    });

    test('a bare name is the objective of the quest the caret is in', () => {
      const line = 'objective "Report back"';
      expect(entityAt(line, inside(line, 'Report back'), names, 'Old Debts')).toEqual(shared('Old Debts'));
      expect(entityAt(line, inside(line, 'Report back'), names, 'Rising Dead')).toEqual(shared('Rising Dead'));
    });

    test('a bare name with no quest around it, or in a quest without one, gives nothing', () => {
      const line = 'print objective "Report back"';
      expect(at(line, 'Report back')).toBeUndefined();
      expect(entityAt(line, inside(line, 'Report back'), names, 'Lonely')).toBeUndefined();
    });

    test('a quest in front that has no such objective gives nothing', () => {
      expect(at('quest "Lonely" -> "Report back"', 'Report back')).toBeUndefined();
      expect(at('quest "Nope" -> "Report back"', 'Report back')).toBeUndefined();
    });

    test('a name only one quest uses needs no help', () => {
      const line = 'print objective "Gather Bones"';
      expect(entityAt(line, inside(line, 'Gather Bones'), names, 'Old Debts')).toMatchObject({ questName: 'Rising Dead' });
    });
  });

  test('a keyword for another kind, or an unknown name, gives nothing', () => {
    expect(at('quest "High Castle"', 'High Castle')).toBeUndefined();
    expect(at('location "Nowhere"', 'Nowhere')).toBeUndefined();
  });

  test('without a keyword the name must belong to one kind', () => {
    expect(at('let target = "Lonely"', 'Lonely')).toEqual({ kind: 'quest', name: 'Lonely' });
    expect(at('let target = "Shared"', 'Shared')).toBeUndefined();
    expect(at('let target = "nobody"', 'nobody')).toBeUndefined();
  });

  test('a description that repeats a name is not an entity', () => {
    expect(at('description "Lonely"', 'Lonely')).toBeUndefined();
  });

  test('a caret outside any string gives nothing', () => {
    expect(entityAt('location "High Castle"', 3, names)).toBeUndefined();
  });
});

describe('enclosingQuestAt', () => {
  const lines = [
    'world "T"',
    'quest "Rising Dead"',
    '    objective "A"',
    '    objective "B"',
    'quest "Old \\"Debts\\""',
    '    objective "C"',
    '    enabled on quest completed "Rising Dead"',
  ];
  const at = (lineNumber: number) => enclosingQuestAt(n => lines[n - 1], lineNumber);

  test('is the nearest quest declaration at or above the line', () => {
    expect(at(2)).toBe('Rising Dead');
    expect(at(4)).toBe('Rising Dead');
    expect(at(6)).toBe('Old "Debts"');
  });

  test('a quest named inside an expression is not a declaration', () => {
    expect(at(7)).toBe('Old "Debts"');
  });

  test('nothing above the first quest', () => {
    expect(at(1)).toBeUndefined();
  });
});

describe('entityRoute', () => {
  test('each kind has its page', () => {
    expect(entityRoute({ kind: 'location', name: 'High Castle' })).toBe('/location/High%20Castle');
    expect(entityRoute({ kind: 'quest', name: 'Rising Dead' })).toBe('/quests/Rising%20Dead');
    expect(entityRoute({ kind: 'event', name: 'The Beginning' })).toBe('/events/The%20Beginning');
    expect(entityRoute({ kind: 'npc', name: 'First NPC' })).toBe('/npcs');
    expect(entityRoute({ kind: 'faction', name: 'Guards' })).toBe('/factions');
  });

  test('an objective opens its quest page', () => {
    expect(entityRoute({ kind: 'objective', name: 'Deliver', questName: 'Rising Dead' })).toBe('/quests/Rising%20Dead');
  });

  test('names with slashes or hashes are encoded', () => {
    expect(entityRoute({ kind: 'location', name: 'A/B #1' })).toBe('/location/A%2FB%20%231');
  });

  test('a location written with its path opens the page of that path', () => {
    expect(entityRoute({ kind: 'location', name: 'Entrance', path: ['Dungeon 1', 'Entrance'] })).toBe('/location/Dungeon%201/Entrance');
    expect(entityRoute({ kind: 'location', name: 'Entrance', path: ['A/B', 'Entrance'] })).toBe('/location/A%2FB/Entrance');
  });
});
