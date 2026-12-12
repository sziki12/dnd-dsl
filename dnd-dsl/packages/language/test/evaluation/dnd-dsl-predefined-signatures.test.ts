import { describe, expect, test } from "vitest";
import {
    PREDEFINED_SIGNATURES,
    getPredefinedSignature,
    predefinedArity,
} from "../../src/evaluation/dnd-dsl-predefined-signatures.js";
import { PREDEFINED_FUNCTIONS } from "../../src/evaluation/dnd-dsl-predefined-functions.js";

describe('PREDEFINED_SIGNATURES', () => {

    test('names are unique', () => {
        const names = PREDEFINED_SIGNATURES.map(s => s.name);
        expect(new Set(names).size).toBe(names.length);
    });

    test('every predefined function has a signature and vice versa', () => {
        const names = PREDEFINED_SIGNATURES.map(s => s.name).sort();
        expect(names).toEqual(Object.keys(PREDEFINED_FUNCTIONS).sort());
    });

    test('a write-back function takes the list as its first parameter', () => {
        for (const sig of PREDEFINED_SIGNATURES.filter(s => s.writesBack)) {
            expect(sig.params[0], sig.name).toBe('list');
        }
    });

    test('only list-returning functions write back', () => {
        const readOnly = ['length', 'isEmpty', 'contains', 'indexOf', 'at', 'first', 'last', 'sum', 'min', 'max', 'join', 'slice', 'pickRandom', 'random'];
        for (const name of readOnly) {
            expect(getPredefinedSignature(name)?.writesBack, name).toBeFalsy();
        }
        expect(getPredefinedSignature('append')?.writesBack).toBe(true);
    });

    test('lookup by name, undefined when unknown', () => {
        expect(getPredefinedSignature('append')?.params).toEqual(['list', 'item']);
        expect(getPredefinedSignature('nope')).toBeUndefined();
    });

    test('arity treats a trailing ? as optional', () => {
        expect(predefinedArity(getPredefinedSignature('append')!)).toEqual({ min: 2, max: 2 });
        expect(predefinedArity(getPredefinedSignature('join')!)).toEqual({ min: 1, max: 2 });
        expect(predefinedArity(getPredefinedSignature('slice')!)).toEqual({ min: 2, max: 3 });
    });

});
