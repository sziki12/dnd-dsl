import { describe, expect, test } from 'vitest';
import { factOwner, factsOf, membersOfFaction, targetRoute } from './relation-facts';
import type { SerializedModel } from '@dnd-language/evaluation/dnd-dsl-serialized-types.js';

const fact = (target: string, variables: unknown[] = [], kind = 'FactionRefItem') => ({
  $type: 'Relation',
  predicate: { $ref: 'memory://builtin/status.dnd#/World/relationTypes@0', $refText: 'Member of' },
  target: { $type: kind, val: { val: { $ref: `#/World/factions@0`, $refText: target } } },
  variables,
});

const world = {
  World: {
    factions: [{ name: 'Guards' }, { name: 'Thieves' }],
    npcs: [
      { name: 'Ann', relations: [fact('Guards', [{ target: 'Standing' }]), fact('Thieves')] },
      { name: 'Bob', relations: [fact('Guards')] },
      { name: 'Cid' },
    ],
  },
} as unknown as SerializedModel;

const ann = (world.World as any).npcs[0];

describe('factsOf', () => {
  test('lists the facts of a host in source order, with the relation segment and its variables', () => {
    const facts = factsOf(world, ann);
    expect(facts.map(f => f.segment)).toEqual([
      { kind: 'relation', predicate: 'Member of', targetKind: 'faction', targetName: 'Guards' },
      { kind: 'relation', predicate: 'Member of', targetKind: 'faction', targetName: 'Thieves' },
    ]);
    expect(facts[0].variables.map(v => v.target)).toEqual(['Standing']);
    expect(facts[1].variables).toEqual([]);
  });

  test('a host with no facts, or no host, gives nothing', () => {
    expect(factsOf(world, (world.World as any).npcs[2])).toEqual([]);
    expect(factsOf(world, undefined)).toEqual([]);
    expect(factsOf(undefined, undefined)).toEqual([]);
  });

  test('a fact whose target cannot be read is left out instead of breaking the page', () => {
    const broken = { relations: [{ predicate: { $refText: 'Member of' }, target: { $type: 'Unknown' }, variables: [] }] };
    expect(factsOf(world, broken)).toEqual([]);
  });
});

describe('factOwner', () => {
  test('is the host path followed by the fact segment, the owner a fact variable is edited under', () => {
    const [first] = factsOf(world, ann);
    expect(factOwner([{ kind: 'npc', name: 'Ann' }], first.segment)).toEqual([
      { kind: 'npc', name: 'Ann' },
      { kind: 'relation', predicate: 'Member of', targetKind: 'faction', targetName: 'Guards' },
    ]);
  });
});

describe('targetRoute and membersOfFaction', () => {
  test('a faction target opens the factions page, an npc target the npcs page', () => {
    const [first] = factsOf(world, ann);
    expect(targetRoute(first.segment)).toBe('/factions');
    expect(targetRoute({ ...first.segment, targetKind: 'npc' })).toBe('/npcs');
  });

  test('members are the npcs with a Member of fact to the faction', () => {
    expect(membersOfFaction(world, 'Guards')).toEqual(['Ann', 'Bob']);
    expect(membersOfFaction(world, 'Thieves')).toEqual(['Ann']);
    expect(membersOfFaction(world, 'Nobody')).toEqual([]);
    expect(membersOfFaction(undefined, 'Guards')).toEqual([]);
  });
});
