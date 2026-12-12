import { describe, expect, test, vi } from "vitest";
import {
    applyArithmetic,
    applyComparison,
    applyLogical,
    applyMinus,
    applyNot,
    negatableBool,
    signedInt,
} from "../../src/evaluation/dnd-dsl-expression-operations.js";

describe('applyNot / applyMinus', () => {
    test('not turns the truth value around', () => {
        expect(applyNot(true)).toBe(false);
        expect(applyNot(false)).toBe(true);
        expect(applyNot(undefined)).toBe(true);
        expect(applyNot(0)).toBe(true);
        expect(applyNot("x")).toBe(false);
    });

    test('minus negates a number and gives nothing for anything else', () => {
        expect(applyMinus(5)).toBe(-5);
        expect(applyMinus(-2)).toBe(2);
        expect(applyMinus("5")).toBeUndefined();
        expect(applyMinus(undefined)).toBeUndefined();
        expect(applyMinus([1])).toBeUndefined();
    });
});

describe('applyArithmetic', () => {
    test('numeric operators', () => {
        expect(applyArithmetic('+', 2, 3)).toBe(5);
        expect(applyArithmetic('-', 2, 3)).toBe(-1);
        expect(applyArithmetic('*', 4, 3)).toBe(12);
        expect(applyArithmetic('/', 12, 3)).toBe(4);
    });

    test('divide by zero is undefined', () => {
        expect(applyArithmetic('/', 1, 0)).toBeUndefined();
    });

    test('+ joins text, other operators on text are undefined', () => {
        expect(applyArithmetic('+', 'a', 'b')).toBe('ab');
        expect(applyArithmetic('*', 2, 'x')).toBeUndefined();
    });
});

describe('applyComparison', () => {
    test('equality works on any operand type', () => {
        expect(applyComparison('==', 'Hostile', 'Hostile')).toBe(true);
        expect(applyComparison('!=', 'Hostile', 'Neutral')).toBe(true);
        expect(applyComparison('==', 3, 3)).toBe(true);
    });

    test('is / is not', () => {
        expect(applyComparison('is', 'A', 'A')).toBe(true);
        expect(applyComparison('is', 'A', 'B')).toBe(false);
        expect(applyComparison('is', 'A', 'B', true)).toBe(true);
        expect(applyComparison('is', 'A', 'A', true)).toBe(false);
    });

    test('ordering requires two numbers', () => {
        expect(applyComparison('<', 1, 2)).toBe(true);
        expect(applyComparison('>=', 2, 2)).toBe(true);
        expect(applyComparison('<', 'a', 'b')).toBeUndefined();
    });
});

describe('applyLogical', () => {
    test('and / or return strict booleans', () => {
        expect(applyLogical('and', 1, () => 2)).toBe(true);
        expect(applyLogical('and', 0, () => 2)).toBe(false);
        expect(applyLogical('or', 0, () => '')).toBe(false);
        expect(applyLogical('or', 0, () => 'x')).toBe(true);
    });

    test('short-circuits the right operand', () => {
        const right = vi.fn(() => true);
        applyLogical('and', false, right);
        expect(right).not.toHaveBeenCalled();
        applyLogical('or', true, right);
        expect(right).not.toHaveBeenCalled();
        applyLogical('and', true, right);
        expect(right).toHaveBeenCalledOnce();
    });
});

describe('primitive unwrapping', () => {
    test('signedInt', () => {
        expect(signedInt({ val: 5 })).toBe(5);
        expect(signedInt({ isNegative: true, val: 5 })).toBe(-5);
    });
    test('negatableBool', () => {
        expect(negatableBool({ val: true })).toBe(true);
        expect(negatableBool({ isNegated: true, val: true })).toBe(false);
    });
});

describe('applyComparison on lists', () => {
    test('== != is compare lists item by item', () => {
        expect(applyComparison('==', [1, 2], [1, 2])).toBe(true);
        expect(applyComparison('==', [1, [2]], [1, [2]])).toBe(true);
        expect(applyComparison('==', [1, 2], [2, 1])).toBe(false);
        expect(applyComparison('!=', [1, 2], [1, 2])).toBe(false);
        expect(applyComparison('is', ['a'], ['a'])).toBe(true);
        expect(applyComparison('is', ['a'], ['a'], true)).toBe(false);
    });

    test('a list is never equal to a non-list', () => {
        expect(applyComparison('==', [1], 1)).toBe(false);
    });
});
