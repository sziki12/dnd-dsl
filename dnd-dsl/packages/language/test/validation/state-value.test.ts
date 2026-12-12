import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

const FIXTURE = (init: string) => `
    world "Test"
    state Disposition { Hostile, Neutral, Friendly }
    npc "Aria"
        let mood: Disposition = ${init}
`;

describe('state-typed variable value check', () => {

    test('a value not in the state is a warning', async () => {
        const document = await parse(FIXTURE('"Nope"'), { validation: true });
        const warnings = (document.diagnostics ?? []).filter(d => d.severity === 2);
        expect(warnings.some(d => d.message.includes('not a value of state Disposition'))).toBe(true);
    });

    test('a value in the state produces no diagnostic', async () => {
        const document = await parse(FIXTURE('"Hostile"'), { validation: true });
        const diags = (document.diagnostics ?? []).filter(d => d.severity === 1 || d.severity === 2);
        expect(diags).toHaveLength(0);
    });

    test('an undefined state name is a linking error', async () => {
        const document = await parse(`
            world "Test"
            npc "Aria"
                let mood: Missing = "x"
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.length).toBeGreaterThan(0);
    });

    test('a well-formed StateName::Value initializer produces no diagnostic', async () => {
        const document = await parse(FIXTURE('Disposition::Neutral'), { validation: true });
        const diags = (document.diagnostics ?? []).filter(d => d.severity === 1 || d.severity === 2);
        expect(diags).toHaveLength(0);
    });

    test('comparing values of two different states is an error', async () => {
        const document = await parse(`
            world "Test"
            state Disposition { Hostile, Neutral }
            state Alarm { Green, Red }
            function f return Disposition::Hostile is Alarm::Green
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.some(d => d.message.includes('Cannot compare state Disposition with state Alarm'))).toBe(true);
    });

});
