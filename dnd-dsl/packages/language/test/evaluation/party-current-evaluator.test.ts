import { beforeEach, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { currentPartyOf, evaluateSerializedExpression } from "../../src/evaluation/dnd-dsl-value-evaluator.js";
import { renderSourceWithState } from "../../src/evaluation/dnd-dsl-state-source.js";
import { CURRENT_PARTY_VARIABLE, currentPartyPath, isHiddenVariable, resolveCurrentPartyName } from "../../src/evaluation/dnd-dsl-party.js";
import { encodeStatePath } from "../../src/evaluation/dnd-dsl-state-path.js";
import type { SerializedModel } from "../../src/evaluation/dnd-dsl-serialized-types.js";

const SOURCE = `world "W"
let Population = 5
party "Heroes"
    let Gold = 100
party "Rogues"
    let Gold = 50
location "Town"
    let computed WhoPays = party . current
    let computed Purse = party . Gold
    let computed Both = party . Gold + party "Heroes" . Gold
`;

let model: Model;
let served: SerializedModel;

beforeEach(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    model = (await parseHelper<Model>(services.DndDsl)(SOURCE, { validation: true })).parseResult.value;
    served = JSON.parse(services.DndDsl.serializer.JsonSerializer.serialize(model, { refText: true }));
});

const computed = (name: string) =>
    evaluateSerializedExpression(served, served.World.locations[0].variables.find(v => v.target === name)!.value);

/** What an overlay write does to the served state: the leaf's value becomes the bare primitive. */
const setPointer = (value: unknown) => {
    served.World.variables.find(v => v.target === CURRENT_PARTY_VARIABLE)!.value = value as never;
};

describe('a bare party in the served state', () => {

    test('is the first party until something sets it', () => {
        expect(currentPartyOf(served)?.name).toBe('Heroes');
        expect(computed('WhoPays')).toBe('Heroes');
        expect(computed('Purse')).toBe(100);
    });

    test('follows the pointer', () => {
        setPointer('Rogues');
        expect(computed('WhoPays')).toBe('Rogues');
        expect(computed('Purse')).toBe(50);
        expect(computed('Both')).toBe(150);
    });

    test('falls back to the first party when the stored name is gone', () => {
        setPointer('Deleted');
        expect(currentPartyOf(served)?.name).toBe('Heroes');
        expect(computed('Purse')).toBe(100);
    });

    test('has no current party in a world without parties', () => {
        const none = { World: { parties: [], variables: [] } } as unknown as SerializedModel;
        expect(currentPartyOf(none)).toBeUndefined();
    });
});

describe('the helpers', () => {
    test('resolveCurrentPartyName keeps a known name and falls back to the first', () => {
        expect(resolveCurrentPartyName(['A', 'B'], 'B')).toBe('B');
        expect(resolveCurrentPartyName(['A', 'B'], 'C')).toBe('A');
        expect(resolveCurrentPartyName(['A', 'B'], 7)).toBe('A');
        expect(resolveCurrentPartyName([], 'A')).toBeUndefined();
    });

    test('system variables are told apart by their $', () => {
        expect(isHiddenVariable(CURRENT_PARTY_VARIABLE)).toBe(true);
        expect(isHiddenVariable('Population')).toBe(false);
        expect(isHiddenVariable(undefined)).toBe(false);
    });
});

describe('the merged-text view', () => {
    test('shows the current party as a comment under the last world-level let', () => {
        const { text, changes } = renderSourceWithState(model, SOURCE, {});
        const lines = text.split('\n');
        expect(lines[1]).toBe('let Population = 5');
        expect(lines[2]).toBe('// current party = "Heroes"');
        expect(changes.filter(c => c.kind === 'inserted')).toHaveLength(1);
    });

    test('shows the stored party, or the first when the stored one is gone', () => {
        const key = encodeStatePath(currentPartyPath());
        expect(renderSourceWithState(model, SOURCE, { [key]: 'Rogues' }).text).toContain('// current party = "Rogues"');
        expect(renderSourceWithState(model, SOURCE, { [key]: 'Deleted' }).text).toContain('// current party = "Heroes"');
    });

    test('does not report the pointer as a stale overlay entry or as a changed value', () => {
        const key = encodeStatePath(currentPartyPath());
        const view = renderSourceWithState(model, SOURCE, { [key]: 'Rogues' });
        expect(view.stale).toEqual([]);
        expect(view.changes.some(c => c.kind === 'changed')).toBe(false);
    });

    test('shows nothing in a world without parties', async () => {
        const source = 'world "W"\nnpc "Ann"';
        const bare = (await parseHelper<Model>(createDndDslServices(EmptyFileSystem).DndDsl)(source, { validation: true })).parseResult.value;
        expect(renderSourceWithState(bare, source, {}).text).toBe(source);
    });
});
