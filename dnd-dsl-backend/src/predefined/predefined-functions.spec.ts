import { predefinedFunctions, predefinedFunctionsAsMap } from './predefined-functions';
import { PREDEFINED_SIGNATURES } from '@dnd-language/evaluation/dnd-dsl-predefined-signatures.js';

describe('predefined functions', () => {
  it('has an implementation for every signature, in the same order', () => {
    expect(predefinedFunctions.map(f => f.name)).toEqual(PREDEFINED_SIGNATURES.map(s => s.name));
    for (const fn of predefinedFunctions) {
      expect(typeof fn.code).toBe('function');
      expect(predefinedFunctionsAsMap[fn.name]).toBe(fn.code);
    }
  });

  it('carries the write-back flag through from the signature', () => {
    const byName = Object.fromEntries(predefinedFunctions.map(f => [f.name, f]));
    expect(byName.append.writesBack).toBe(true);
    expect(byName.length.writesBack).toBeFalsy();
  });

  it('keeps random working', () => {
    const value = predefinedFunctionsAsMap.random(1, 3);
    expect([1, 2, 3]).toContain(value);
  });

  it('list functions return new arrays and leave their input alone', () => {
    const list = Object.freeze(['a', 'b']);
    expect(predefinedFunctionsAsMap.append(list, 'c')).toEqual(['a', 'b', 'c']);
    expect(predefinedFunctionsAsMap.remove(list, 'a')).toEqual(['b']);
    expect(list).toEqual(['a', 'b']);
  });
});
