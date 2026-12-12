import { describe, expect, test } from 'vitest';
import {
  convertValue,
  defaultValue,
  editorTypeOf,
  isStorable,
  newListItem,
  parseNumber,
  removeAt,
  replaceAt,
  sanitizeList,
} from './value-conversion';

const MOOD = ['Calm', 'Angry'];

describe('editorTypeOf', () => {
  test('maps JS values to editor types', () => {
    expect(editorTypeOf(5)).toBe('number');
    expect(editorTypeOf('a')).toBe('text');
    expect(editorTypeOf(true)).toBe('boolean');
    expect(editorTypeOf([1])).toBe('list');
  });

  test('a string is a state only when it names a member of the declared state', () => {
    expect(editorTypeOf('Calm', MOOD)).toBe('state');
    expect(editorTypeOf('Hungry', MOOD)).toBe('text');
    expect(editorTypeOf('Calm')).toBe('text');
  });

  test('records and missing values have no editor type', () => {
    expect(editorTypeOf(undefined)).toBeUndefined();
    expect(editorTypeOf(null)).toBeUndefined();
    expect(editorTypeOf({ name: 'x', staticProperties: {} })).toBeUndefined();
  });
});

describe('defaultValue', () => {
  test('is the empty value of each type', () => {
    expect(defaultValue('text')).toBe('');
    expect(defaultValue('number')).toBe(0);
    expect(defaultValue('boolean')).toBe(false);
    expect(defaultValue('list')).toEqual([]);
  });

  test('state defaults to the first member, or empty without one', () => {
    expect(defaultValue('state', MOOD)).toBe('Calm');
    expect(defaultValue('state')).toBe('');
  });
});

describe('parseNumber', () => {
  test('accepts integers, decimals and surrounding space', () => {
    expect(parseNumber('42')).toBe(42);
    expect(parseNumber(' -3.5 ')).toBe(-3.5);
    expect(parseNumber('0')).toBe(0);
  });

  test('rejects empty and non-numeric text', () => {
    expect(parseNumber('')).toBeUndefined();
    expect(parseNumber('  ')).toBeUndefined();
    expect(parseNumber('abc')).toBeUndefined();
    expect(parseNumber('Infinity')).toBeUndefined();
  });
});

describe('convertValue', () => {
  test('keeps the value when the type does not change', () => {
    expect(convertValue(7, 'number')).toBe(7);
    expect(convertValue('x', 'text')).toBe('x');
    expect(convertValue([1, 2], 'list')).toEqual([1, 2]);
    expect(convertValue('Angry', 'state', MOOD)).toBe('Angry');
  });

  test('number to text, bool and list', () => {
    expect(convertValue(12, 'text')).toBe('12');
    expect(convertValue(0, 'boolean')).toBe(false);
    expect(convertValue(3, 'boolean')).toBe(true);
    expect(convertValue(5, 'list')).toEqual([5]);
  });

  test('text to number, bool and list', () => {
    expect(convertValue('8', 'number')).toBe(8);
    expect(convertValue('abc', 'number')).toBe(0);
    expect(convertValue('true', 'boolean')).toBe(true);
    expect(convertValue(' TRUE ', 'boolean')).toBe(true);
    expect(convertValue('yes', 'boolean')).toBe(false);
    expect(convertValue('a', 'list')).toEqual(['a']);
  });

  test('bool to number and text', () => {
    expect(convertValue(true, 'number')).toBe(1);
    expect(convertValue(false, 'number')).toBe(0);
    expect(convertValue(true, 'text')).toBe('true');
    expect(convertValue(false, 'text')).toBe('false');
  });

  test('list to a scalar uses the first item, looking through nested lists', () => {
    expect(convertValue([4, 5], 'text')).toBe('4');
    expect(convertValue(['7', 'x'], 'number')).toBe(7);
    expect(convertValue([[true]], 'boolean')).toBe(true);
    expect(convertValue([], 'number')).toBe(0);
    expect(convertValue([], 'text')).toBe('');
  });

  test('to state keeps a text that already names a member, else uses the first member', () => {
    expect(convertValue('Angry', 'state', MOOD)).toBe('Angry');
    expect(convertValue('Hungry', 'state', MOOD)).toBe('Calm');
    expect(convertValue(3, 'state', MOOD)).toBe('Calm');
    expect(convertValue(['Angry'], 'state', MOOD)).toBe('Angry');
  });

  test('from state to text keeps the member name', () => {
    expect(convertValue('Calm', 'text', MOOD)).toBe('Calm');
  });

  test('a missing value converts to the empty value of the target type', () => {
    expect(convertValue(undefined, 'text')).toBe('');
    expect(convertValue(undefined, 'number')).toBe(0);
    expect(convertValue(undefined, 'boolean')).toBe(false);
    expect(convertValue(undefined, 'list')).toEqual([]);
    expect(convertValue(undefined, 'state', MOOD)).toBe('Calm');
  });

  test('a record converts to the empty value, never to the record', () => {
    const record = { name: 'x', staticProperties: {} };
    expect(convertValue(record, 'text')).toBe('');
    expect(convertValue(record, 'list')).toEqual([]);
  });
});

describe('isStorable', () => {
  test('accepts scalars and lists of scalars', () => {
    expect(isStorable(1)).toBe(true);
    expect(isStorable('a')).toBe(true);
    expect(isStorable(false)).toBe(true);
    expect(isStorable([1, ['a', true]])).toBe(true);
  });

  test('rejects null, undefined, records and non-finite numbers', () => {
    expect(isStorable(null)).toBe(false);
    expect(isStorable(undefined)).toBe(false);
    expect(isStorable({ a: 1 })).toBe(false);
    expect(isStorable(NaN)).toBe(false);
    expect(isStorable([1, undefined])).toBe(false);
  });
});

describe('sanitizeList', () => {
  test('passes a storable list through unchanged', () => {
    expect(sanitizeList([1, 'a', [true]])).toEqual([1, 'a', [true]]);
  });

  test('replaces an unevaluated item with empty text', () => {
    expect(sanitizeList([1, undefined, 3])).toEqual([1, '', 3]);
  });

  test('refuses a list that holds a record, at any depth', () => {
    const record = { name: 'x', staticProperties: {} };
    expect(sanitizeList([1, record])).toBeUndefined();
    expect(sanitizeList([[record]])).toBeUndefined();
  });
});

describe('list helpers', () => {
  test('newListItem repeats the type of the last item', () => {
    expect(newListItem([1, 2])).toBe(0);
    expect(newListItem(['a'])).toBe('');
    expect(newListItem([true])).toBe(false);
    expect(newListItem([[1]])).toEqual([]);
  });

  test('newListItem on an empty list is empty text, or the first state member', () => {
    expect(newListItem([])).toBe('');
    expect(newListItem([], MOOD)).toBe('Calm');
    expect(newListItem(['Angry'], MOOD)).toBe('Calm');
  });

  test('replaceAt and removeAt do not mutate', () => {
    const items = [1, 2, 3];
    expect(replaceAt(items, 1, 9)).toEqual([1, 9, 3]);
    expect(removeAt(items, 0)).toEqual([2, 3]);
    expect(items).toEqual([1, 2, 3]);
  });
});
