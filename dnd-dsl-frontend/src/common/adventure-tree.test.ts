import { describe, expect, test } from 'vitest';
import { firstFile, fileKey, splitKey } from './adventure-tree';
import { planRefresh } from './world-file-refresh';

describe('file keys', () => {
  test('hold the world and the name, and come apart again', () => {
    expect(fileKey('Under', 'a map.dnd')).toBe('Under/a map.dnd');
    expect(splitKey(fileKey('Under', 'a map.dnd'))).toEqual({ world: 'Under', name: 'a map.dnd' });
  });
});

describe('firstFile', () => {
  const files = [
    { world: 'B', name: 'z.dnd' }, { world: 'B', name: 'a.dnd' }, { world: 'A', name: 'm.dnd' },
  ];

  test('is the first file by name of the open world', () => {
    expect(firstFile(files, 'B')).toEqual({ world: 'B', name: 'a.dnd' });
  });

  test('is the first of the first world when the open world has none', () => {
    expect(firstFile(files, 'C')).toEqual({ world: 'A', name: 'm.dnd' });
    expect(firstFile([], 'A')).toBeUndefined();
  });
});

describe('refreshing the files of several worlds at once', () => {
  test('keeps worlds apart even when their files share a name, and keeps edits in any of them', () => {
    const open = [
      { name: fileKey('A', 'world.dnd'), dirty: true, text: 'mine' },
      { name: fileKey('B', 'world.dnd'), dirty: false, text: 'old' },
    ];
    const disk = [
      { name: fileKey('A', 'world.dnd'), text: 'theirs' },
      { name: fileKey('B', 'world.dnd'), text: 'new' },
      { name: fileKey('C', 'world.dnd'), text: 'fresh' },
    ];
    expect(planRefresh(open, disk)).toEqual({
      add: [{ name: 'C/world.dnd', text: 'fresh' }],
      update: [{ name: 'B/world.dnd', text: 'new' }],
    });
  });
});
