import { describe, expect, test } from 'vitest';
import { planRefresh } from './world-file-refresh';

const open = (name: string, text: string, dirty = false) => ({ name, text, dirty });

describe('planRefresh', () => {
  test('takes up a file that is new on disk', () => {
    expect(planRefresh([open('a.dnd', 'A')], [{ name: 'a.dnd', text: 'A' }, { name: 'b.dnd', text: 'B' }]))
      .toEqual({ add: [{ name: 'b.dnd', text: 'B' }], update: [] });
  });

  test('re-reads a clean file whose text changed, and leaves one that is the same', () => {
    expect(planRefresh([open('a.dnd', 'old'), open('b.dnd', 'same')], [{ name: 'a.dnd', text: 'new' }, { name: 'b.dnd', text: 'same' }]))
      .toEqual({ add: [], update: [{ name: 'a.dnd', text: 'new' }] });
  });

  test('keeps a file with unsaved edits, even when the disk text differs', () => {
    expect(planRefresh([open('a.dnd', 'mine', true)], [{ name: 'a.dnd', text: 'theirs' }])).toEqual({ add: [], update: [] });
  });

  test('ignores a file that is open here but no longer on disk', () => {
    expect(planRefresh([open('gone.dnd', 'x')], [])).toEqual({ add: [], update: [] });
  });
});
