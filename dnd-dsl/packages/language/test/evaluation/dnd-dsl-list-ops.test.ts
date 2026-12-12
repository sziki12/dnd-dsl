import { describe, expect, test } from "vitest";
import * as ops from "../../src/evaluation/dnd-dsl-predefined-functions.js";

function deepFreeze<T>(value: T): T {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

describe('valuesEqual', () => {
    test('lists compare item by item, deeply', () => {
        expect(ops.valuesEqual([1, 2], [1, 2])).toBe(true);
        expect(ops.valuesEqual([1, [2, 3]], [1, [2, 3]])).toBe(true);
        expect(ops.valuesEqual([1, 2], [2, 1])).toBe(false);
        expect(ops.valuesEqual([1], [1, 2])).toBe(false);
    });

    test('everything that is not a pair of lists compares by identity', () => {
        expect(ops.valuesEqual(1, 1)).toBe(true);
        expect(ops.valuesEqual('a', 'a')).toBe(true);
        expect(ops.valuesEqual([1], 1)).toBe(false);
        expect(ops.valuesEqual({ a: 1 }, { a: 1 })).toBe(false);
    });
});

describe('read-only list functions', () => {
    const list = deepFreeze(['a', 'b', 'c', 'b']);

    test('length / isEmpty', () => {
        expect(ops.length(list)).toBe(4);
        expect(ops.isEmpty(list)).toBe(false);
        expect(ops.isEmpty([])).toBe(true);
    });

    test('contains / indexOf use deep equality', () => {
        expect(ops.contains(list, 'c')).toBe(true);
        expect(ops.contains(list, 'z')).toBe(false);
        expect(ops.contains([[1, 2]], [1, 2])).toBe(true);
        expect(ops.indexOf(list, 'b')).toBe(1);
        expect(ops.indexOf(list, 'z')).toBe(-1);
    });

    test('at / first / last return undefined when out of range or empty', () => {
        expect(ops.at(list, 2)).toBe('c');
        expect(ops.at(list, 9)).toBeUndefined();
        expect(ops.at(list, -1)).toBeUndefined();
        expect(ops.first(list)).toBe('a');
        expect(ops.last(list)).toBe('b');
        expect(ops.first([])).toBeUndefined();
        expect(ops.last([])).toBeUndefined();
    });

    test('sum / min / max', () => {
        expect(ops.sum([1, 2, 3])).toBe(6);
        expect(ops.sum([])).toBe(0);
        expect(ops.min([3, 1, 2])).toBe(1);
        expect(ops.max([3, 1, 2])).toBe(3);
        expect(ops.min([])).toBeUndefined();
        expect(ops.max([])).toBeUndefined();
        expect(() => ops.sum([1, 'x'])).toThrow('non-number');
    });

    test('join stringifies non-strings and defaults the separator', () => {
        expect(ops.join(['a', 'b'])).toBe('a, b');
        expect(ops.join([1, 2, 3], '-')).toBe('1-2-3');
        expect(ops.join([[1], 'x'], '|')).toBe('[1]|x');
    });

    test('slice returns a new list', () => {
        expect(ops.slice(list, 1, 3)).toEqual(['b', 'c']);
        expect(ops.slice(list, 2)).toEqual(['c', 'b']);
    });

    test('pickRandom returns an item of the list, undefined for an empty one', () => {
        expect(list).toContain(ops.pickRandom(list));
        expect(ops.pickRandom([])).toBeUndefined();
    });

    test('a non-list first argument is a readable error naming the function', () => {
        expect(() => ops.length('x')).toThrow('length: first argument must be a list');
        expect(() => ops.append(undefined, 1)).toThrow('append: first argument must be a list');
    });

    test('an index must be a whole number', () => {
        expect(() => ops.at(list, 1.5)).toThrow('index must be a whole number');
        expect(() => ops.at(list, 'x')).toThrow('index must be a whole number');
    });
});

describe('list-returning functions are pure', () => {
    test('append / prepend / insertAt', () => {
        const list = deepFreeze([1, 2, 3]);
        expect(ops.append(list, 4)).toEqual([1, 2, 3, 4]);
        expect(ops.prepend(list, 0)).toEqual([0, 1, 2, 3]);
        expect(ops.insertAt(list, 1, 9)).toEqual([1, 9, 2, 3]);
        expect(ops.insertAt(list, 99, 9)).toEqual([1, 2, 3, 9]);
        expect(ops.insertAt(list, -5, 9)).toEqual([9, 1, 2, 3]);
        expect(list).toEqual([1, 2, 3]);
    });

    test('removeAt / remove leave an unchanged copy when nothing matches', () => {
        const list = deepFreeze(['a', 'b', 'a']);
        expect(ops.removeAt(list, 1)).toEqual(['a', 'a']);
        expect(ops.removeAt(list, 9)).toEqual(['a', 'b', 'a']);
        expect(ops.removeAt(list, 9)).not.toBe(list);
        expect(ops.remove(list, 'a')).toEqual(['b', 'a']);
        expect(ops.remove(list, 'z')).toEqual(['a', 'b', 'a']);
    });

    test('concat / reverse / unique', () => {
        const list = deepFreeze([1, 2, 2, 3]);
        expect(ops.concat(list, [4, 5])).toEqual([1, 2, 2, 3, 4, 5]);
        expect(() => ops.concat(list, 4)).toThrow('second argument must be a list');
        expect(ops.reverse(list)).toEqual([3, 2, 2, 1]);
        expect(ops.unique(list)).toEqual([1, 2, 3]);
        expect(ops.unique(deepFreeze([[1], [1], [2]]))).toEqual([[1], [2]]);
    });

    test('sort orders only-numbers or only-strings and rejects a mix', () => {
        expect(ops.sort(deepFreeze([10, 2, 33]))).toEqual([2, 10, 33]);
        expect(ops.sort(deepFreeze(['b', 'a', 'c']))).toEqual(['a', 'b', 'c']);
        expect(ops.sort([])).toEqual([]);
        expect(() => ops.sort([1, 'a'])).toThrow('only numbers or only strings');
    });

    test('shuffle keeps the same items in a new list', () => {
        const list = deepFreeze([1, 2, 3, 4, 5]);
        const shuffled = ops.shuffle(list);
        expect(shuffled).not.toBe(list);
        expect([...shuffled].sort()).toEqual([1, 2, 3, 4, 5]);
    });
});

describe('LIST_FUNCTIONS', () => {
    test('exposes every exported list function by name', () => {
        for (const name of ['length', 'append', 'sort', 'shuffle', 'pickRandom']) {
            expect(typeof ops.PREDEFINED_FUNCTIONS[name]).toBe('function');
        }
    });
});
