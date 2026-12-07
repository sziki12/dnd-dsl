import { describe, expect, test } from 'vitest';
import { joinPath } from './folder-path';

describe('joinPath', () => {
  test('uses backslashes for a Windows path and slashes otherwise', () => {
    expect(joinPath('C:\\Users\\Me', 'Saves')).toBe('C:\\Users\\Me\\Saves');
    expect(joinPath('/home/me', 'saves')).toBe('/home/me/saves');
  });

  test('does not double the separator at the top of a drive or of the file system', () => {
    expect(joinPath('C:\\', 'Users')).toBe('C:\\Users');
    expect(joinPath('/', 'home')).toBe('/home');
  });

  test('keeps a name with spaces whole', () => {
    expect(joinPath('C:\\Documents', 'dnd-dsl save')).toBe('C:\\Documents\\dnd-dsl save');
  });
});
