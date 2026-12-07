import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";
import type { SerializedModel, SerializedRefChain } from "../../src/evaluation/dnd-dsl-serialized-types.js";
import {
    buildVariablesRecord,
    evaluateSerializedExpression,
    resolveSerializedRefChain,
    type ObjectBuilder,
} from "../../src/evaluation/dnd-dsl-value-evaluator.js";

let dndDslServices: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    dndDslServices = services.DndDsl;
    parse = parseHelper<Model>(dndDslServices);
});

async function parseModel(input: string): Promise<Model> {
    const document = await parse(input, { validation: true });
    const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
    if (errors.length > 0) throw new Error('Unexpected validation errors: ' + errors.map(e => e.message).join(', '));
    return document.parseResult.value;
}

/** Serializes a parsed Model to the same JSON shape WorldStateService serves as
 *  worldState (Reference<T> fields become {$ref} strings, $type tags survive). */
function toWorldState(model: Model): SerializedModel {
    return JSON.parse(dndDslServices.serializer.JsonSerializer.serialize(model));
}

/** Digs out the (Expression-wrapper-unwrapped) RefChain a function's single
 *  `return <chain>` statement holds, from an already-serialized worldState. */
function getReturnChain(worldState: any, functionName: string): SerializedRefChain {
    const fn = worldState.World.functions.find((f: any) => f.name === functionName);
    const stmt = fn.codeBlock.code[0]; // ReturnStatement
    return unwrapExpression(stmt.returnValue) as unknown as SerializedRefChain;
}

const FIXTURE = `
    world "Test"

    location "High Castle"
        let Resources = object
            let Gold = 2000
        end

    function readGold
    return location "High Castle" . Resources . Gold

    function readResources
    return location "High Castle" . Resources

    function readLocation
    return location "High Castle"
`;

describe('evaluateSerializedExpression / resolveSerializedRefChain', () => {

    test('nested-object leaf read', async () => {
        const worldState = toWorldState(await parseModel(FIXTURE));
        const chain = getReturnChain(worldState, 'readGold');

        const target = resolveSerializedRefChain(worldState, chain);
        expect(target.kind).toBe('variable');
        expect((target as any).node.target).toBe('Gold');

        expect(evaluateSerializedExpression(worldState, chain)).toBe(2000);
    });

    test('whole-object read (chain ends at an object-valued variable)', async () => {
        const worldState = toWorldState(await parseModel(FIXTURE));
        const chain = getReturnChain(worldState, 'readResources');

        const target = resolveSerializedRefChain(worldState, chain);
        expect(target.kind).toBe('variable');
        expect((target as any).node.target).toBe('Resources');

        expect(evaluateSerializedExpression(worldState, chain)).toEqual({ Gold: 2000 });
    });

    test('bare location read (chain has no rest segments)', async () => {
        const worldState = toWorldState(await parseModel(FIXTURE));
        const chain = getReturnChain(worldState, 'readLocation');

        const target = resolveSerializedRefChain(worldState, chain);
        expect(target.kind).toBe('location');
        expect((target as any).node.name).toBe('High Castle');

        expect(evaluateSerializedExpression(worldState, chain)).toEqual({ Resources: { Gold: 2000 } });
    });

    test('overlay-override read: a raw (non-$type-tagged) scalar short-circuits instead of evaluating to undefined', async () => {
        const worldState: any = toWorldState(await parseModel(FIXTURE));
        const chain = getReturnChain(worldState, 'readGold');

        // Mirror exactly what WorldStateService.spliceOverlayValue does on an
        // ASSIGN_VARIABLE: overwrite the leaf VariableDeclaration.value with a bare value.
        // The precedence chain (Bool→Comparison→Int→Multiplicative) wraps a bare literal
        // in several nested Expression passthrough nodes, not just one - unwrapExpression
        // loops to the fixed point, same as statePathToNode already relies on.
        const resourcesDecl = worldState.World.locations[0].variables[0];
        const objectDecl: any = unwrapExpression(resourcesDecl.value as any);
        const goldDecl = objectDecl.variables[0];
        expect(goldDecl.target).toBe('Gold');
        goldDecl.value = 9999;

        expect(evaluateSerializedExpression(worldState, chain)).toBe(9999);
    });

    test('buildVariablesRecord matches the shape LangiumInterpreterService.evaluateExpression produces for ObjectDeclaration', async () => {
        const worldState: any = toWorldState(await parseModel(FIXTURE));
        const resourcesDecl = worldState.World.locations[0].variables[0];
        const objectDecl: any = unwrapExpression(resourcesDecl.value as any);
        expect(buildVariablesRecord(worldState, objectDecl.variables)).toEqual({ Gold: 2000 });
    });

});

describe('is / is not and relaxed equality', () => {

    async function returnValue(src: string): Promise<any> {
        const worldState: any = toWorldState(await parseModel(`world "T" function f return ${src}`));
        const stmt = worldState.World.functions[0].codeBlock.code[0];
        return evaluateSerializedExpression(worldState, stmt.returnValue);
    }

    test('is compares string operands', async () => {
        expect(await returnValue(`"Hostile" is "Hostile"`)).toBe(true);
        expect(await returnValue(`"Hostile" is "Neutral"`)).toBe(false);
    });

    test('is not negates', async () => {
        expect(await returnValue(`"Hostile" is not "Neutral"`)).toBe(true);
        expect(await returnValue(`"Hostile" is not "Hostile"`)).toBe(false);
    });

    test('== on string operands now returns a boolean instead of undefined', async () => {
        expect(await returnValue(`"x" == "x"`)).toBe(true);
        expect(await returnValue(`"x" != "y"`)).toBe(true);
    });

    test('ordering operators still require numbers', async () => {
        expect(await returnValue(`"a" < "b"`)).toBeUndefined();
        expect(await returnValue(`1 < 2`)).toBe(true);
    });

});

describe('StateValueRef evaluation', () => {

    async function returnValue(src: string): Promise<any> {
        const worldState: any = toWorldState(await parseModel(`
            world "T"
            state D { A, B, C }
            function f return ${src}
        `));
        const stmt = worldState.World.functions[0].codeBlock.code[0];
        return evaluateSerializedExpression(worldState, stmt.returnValue);
    }

    test('a state reference evaluates to its value name', async () => {
        expect(await returnValue('D::B')).toBe('B');
    });

    test('is / is not on state references', async () => {
        expect(await returnValue('D::A is D::A')).toBe(true);
        expect(await returnValue('D::A is D::B')).toBe(false);
        expect(await returnValue('D::A is not D::B')).toBe(true);
    });

    test('a state-typed entity variable reads through as its value name', async () => {
        const worldState: any = toWorldState(await parseModel(`
            world "T"
            state Disposition { Hostile, Neutral, Friendly }
            npc "N"
                let hp = 10
                let mood: Disposition = Disposition::Neutral
            function readNpc
            return npc "N"
        `));
        const chain = getReturnChain(worldState, 'readNpc');
        expect(evaluateSerializedExpression(worldState, chain)).toEqual({ hp: 10, mood: 'Neutral' });
    });

});

describe('RefChain from quest / npc heads', () => {

    test('quest "Q" . progress evaluates to the quest variable value', async () => {
        const worldState: any = toWorldState(await parseModel(`
            world "T"
            quest "Q"
                let progress = 3
                objective "O"
            function readProgress
            return quest "Q" . progress
        `));
        const chain = getReturnChain(worldState, 'readProgress');
        expect(resolveSerializedRefChain(worldState, chain).kind).toBe('variable');
        expect(evaluateSerializedExpression(worldState, chain)).toBe(3);
    });

    test('bare npc "N" chain resolves to the variables record', async () => {
        const worldState: any = toWorldState(await parseModel(`
            world "T"
            npc "N"
                let hp = 10
                let mood = "Calm"
            function readNpc
            return npc "N"
        `));
        const chain = getReturnChain(worldState, 'readNpc');
        expect(resolveSerializedRefChain(worldState, chain).kind).toBe('entity');
        expect(evaluateSerializedExpression(worldState, chain)).toEqual({ hp: 10, mood: 'Calm' });
    });

});

describe('evaluateSerializedExpression - lists and raw overlay values', () => {

    test('a ListLiteral node evaluates to an array of its evaluated elements', async () => {
        const model = await parseModel(`world "T"\nlet inv = ["a", 1 + 2, [true]]`);
        const state = toWorldState(model);
        const value = (state.World.variables[0] as any).value;
        expect(evaluateSerializedExpression(state, value)).toEqual(['a', 3, [true]]);
    });

    test('a raw array an overlay write stored evaluates to a copy of itself, not undefined', async () => {
        const state = toWorldState(await parseModel(`world "T"`));
        const stored = ['torch', ['nested']];
        const value = evaluateSerializedExpression(state, stored);
        expect(value).toEqual(['torch', ['nested']]);
        expect(value).not.toBe(stored);
    });

    test('a raw record (no $type) is returned as a copy as well', async () => {
        const state = toWorldState(await parseModel(`world "T"`));
        const stored = { gold: 5 };
        const value = evaluateSerializedExpression(state, stored);
        expect(value).toEqual({ gold: 5 });
        expect(value).not.toBe(stored);
    });

    test('an overlay-written list replaces a declared one when the model is rebuilt', async () => {
        const model = await parseModel(`world "T"\nnpc "A"\n  let inventory = ["torch"]`);
        const state = toWorldState(model);
        const decl = (state.World.npcs[0].variables[0] as any);
        decl.value = ['torch', 'rope'];
        expect(buildVariablesRecord(state, state.World.npcs[0].variables as any)).toEqual({ inventory: ['torch', 'rope'] });
    });

});

describe('evaluateSerializedExpression - options', () => {

    const int = (val: number) => ({ $type: 'IntVal', val });
    const badSort = {
        $type: 'FunctionCall', predefined: true, predefinedTarget: 'sort',
        params: [{ $type: 'ListLiteral', elements: [int(1), { $type: 'StringVal', val: 'a' }] }],
    };

    /** Records every call as [name, member names] and builds a plain record. */
    function recordingBuilder(calls: unknown[]): ObjectBuilder {
        return (variables, name, evaluate) => {
            calls.push([name, variables.map(v => v.target)]);
            return Object.fromEntries(variables.map(v => [v.target, evaluate(v.value)]));
        };
    }

    test('lenient blanks only the failing node, strict throws', () => {
        const list = { $type: 'ListLiteral', elements: [badSort, int(2)] };
        expect(() => evaluateSerializedExpression(undefined, list)).toThrow(/sort/);
        expect(evaluateSerializedExpression(undefined, list, { lenient: true })).toEqual([undefined, 2]);
    });

    test('lenient blanks an unresolvable chain', async () => {
        const state = toWorldState(await parseModel(FIXTURE));
        const chain = getReturnChain(state, 'readGold');
        (state.World.locations as any[]).length = 0;
        expect(() => evaluateSerializedExpression(state, chain)).toThrow();
        expect(evaluateSerializedExpression(state, chain, { lenient: true })).toBeUndefined();
    });

    test('without a model literals evaluate and references are undefined', async () => {
        const state = toWorldState(await parseModel(FIXTURE));
        expect(evaluateSerializedExpression(undefined, { $type: 'IntExpression', operator: '+', left: int(1), right: int(2) })).toBe(3);
        expect(evaluateSerializedExpression(undefined, getReturnChain(state, 'readGold'))).toBeUndefined();
    });

    test('objectOf gets the variable name and declarations of an object reached through a chain', async () => {
        const state = toWorldState(await parseModel(FIXTURE));
        const calls: unknown[] = [];
        const value = evaluateSerializedExpression(state, getReturnChain(state, 'readResources'), { objectOf: recordingBuilder(calls) });
        expect(value).toEqual({ Gold: 2000 });
        expect(calls).toEqual([['Resources', ['Gold']]]);
    });

    test('objectOf builds a location and the objects inside it', async () => {
        const state = toWorldState(await parseModel(FIXTURE));
        const calls: unknown[] = [];
        evaluateSerializedExpression(state, getReturnChain(state, 'readLocation'), { objectOf: recordingBuilder(calls), variableName: 'Here' });
        expect(calls).toEqual([['Here', ['Resources']], ['Here', ['Gold']]]);
    });

    test('objectOf is also called for a raw record and the records inside a raw list', () => {
        const calls: unknown[] = [];
        const value = evaluateSerializedExpression(undefined, [{ Gold: 5, Bag: { Coins: 2 } }, 3], { objectOf: recordingBuilder(calls), variableName: 'Backup' });
        expect(value).toEqual([{ Gold: 5, Bag: { Coins: 2 } }, 3]);
        expect(calls).toEqual([['Backup', ['Gold', 'Bag']], ['Backup', ['Coins']]]);
    });

    test('a raw false or 0 stays itself', () => {
        expect(evaluateSerializedExpression(undefined, false)).toBe(false);
        expect(evaluateSerializedExpression(undefined, 0)).toBe(0);
    });

});
