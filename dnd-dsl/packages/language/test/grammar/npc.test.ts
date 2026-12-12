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

describe('Npc grammar', () => {

    test('parses an npc with description and variables', async () => {
        const document = await parse(`
            world "Test"
            npc "Gundren"
                description "A dwarf merchant"
                let trust = 0
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        const npc = document.parseResult.value.World.npcs[0];
        expect(npc.name).toBe('Gundren');
        expect(npc.description).toBe('A dwarf merchant');
        expect(npc.variables[0].target).toBe('trust');
    });

    test('duplicate npc name is a diagnostic', async () => {
        const document = await parse(`
            world "Test"
            npc "Gundren"
            npc "Gundren"
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.some(d => d.message.includes('Duplicate Npc name'))).toBe(true);
    });

});
