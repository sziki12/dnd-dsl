import { describe, expect, test } from 'vitest';
import { statePathText } from './state-path-text';

const text = (...segments: object[]) => statePathText(JSON.stringify(segments));
const loc = (name: string) => ({ kind: 'location', name });

describe('statePathText', () => {
  test('a variable of a top-level location', () => {
    expect(text(loc('High Castle'), { kind: 'variable', target: 'DangerLevel' })).toBe('location "High Castle" . DangerLevel');
  });

  test('a sublocation is its parents joined with an arrow', () => {
    expect(text(loc('Dungeon 1'), loc('Entrance'), { kind: 'variable', target: 'Torches' })).toBe('location "Dungeon 1" -> "Entrance" . Torches');
    expect(text(loc('A'), loc('B'), loc('C'))).toBe('location "A" -> "B" -> "C"');
  });

  test('a nested variable keeps its dots', () => {
    expect(text(loc('Keep'), { kind: 'variable', target: 'Resources' }, { kind: 'variable', target: 'Gold' })).toBe('location "Keep" . Resources . Gold');
  });

  test('an objective names its quest, an old path without one does not', () => {
    expect(text({ kind: 'objective', questName: 'Rising Dead', name: 'Report back' }, { kind: 'variable', target: 'Status' }))
      .toBe('quest "Rising Dead" -> "Report back" . Status');
    expect(text({ kind: 'objective', name: 'Report back' })).toBe('objective "Report back"');
  });

  test('other heads', () => {
    expect(text({ kind: 'quest', name: 'Q' }, { kind: 'variable', target: 'Status' })).toBe('quest "Q" . Status');
    expect(text({ kind: 'world' }, { kind: 'variable', target: 'Day' })).toBe('world . Day');
    expect(text({ kind: 'npc', name: 'Ann' })).toBe('npc "Ann"');
  });

  test('text that is not a path comes back as it was', () => {
    expect(statePathText('not json')).toBe('not json');
  });
});
