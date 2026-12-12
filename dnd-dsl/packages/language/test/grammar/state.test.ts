import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { StateValueRef, Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

describe('State grammar', () => {

    test('parses a state and its values', async () => {
        const document = await parse(`
            world "Test"
            state Disposition { Hostile, Neutral, Friendly }
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        const e = document.parseResult.value.World.states[0];
        expect(e.name).toBe('Disposition');
        expect(e.values.map(v => v.name)).toEqual(['Hostile', 'Neutral', 'Friendly']);
    });

    test('tolerates a trailing comma', async () => {
        const document = await parse(`
            world "Test"
            state Alarm { Green, Red, }
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(document.parseResult.value.World.states[0].values.map(v => v.name)).toEqual(['Green', 'Red']);
    });

    test('duplicate value name in one state is a diagnostic', async () => {
        const document = await parse(`
            world "Test"
            state Alarm { Green, Green }
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.some(d => d.message.includes('Duplicate state value name'))).toBe(true);
    });

    test('duplicate state name is a diagnostic', async () => {
        const document = await parse(`
            world "Test"
            state Alarm { A }
            state Alarm { B }
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.some(d => d.message.includes('Duplicate State name'))).toBe(true);
    });

});

describe('StateValueRef (StateName::Value)', () => {

    const FIXTURE = (init: string) => `
        world "Test"
        state Disposition { Hostile, Neutral, Friendly }
        state Alarm { Green, Red }
        npc "Aria"
            let mood: Disposition = ${init}
    `;

    function moodValue(model: Model): StateValueRef {
        return unwrapExpression(model.World.npcs[0].variables[0].value) as unknown as StateValueRef;
    }

    test('parses and links StateName::Value', async () => {
        const document = await parse(FIXTURE('Disposition::Hostile'), { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1)).toHaveLength(0);

        const ref = moodValue(document.parseResult.value);
        expect(ref.$type).toBe('StateValueRef');
        expect(ref.stateName).toBe('Disposition');
        expect(ref.value.ref?.name).toBe('Hostile');
    });

    test('a value not in the named state is a linking error', async () => {
        const document = await parse(FIXTURE('Disposition::Nope'), { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.length).toBeGreaterThan(0);
    });

    test('a value from another state whose name happens to exist there still cannot cross over', async () => {
        // `Green` is a value of Alarm, not Disposition - the scope for `Disposition::`
        // is Disposition's own values only.
        const document = await parse(FIXTURE('Disposition::Green'), { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.length).toBeGreaterThan(0);
    });

    test('the wrong state on the value is a validation error', async () => {
        const document = await parse(FIXTURE('Alarm::Green'), { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.some(d => d.message.includes('used where Disposition is expected'))).toBe(true);
    });

});
