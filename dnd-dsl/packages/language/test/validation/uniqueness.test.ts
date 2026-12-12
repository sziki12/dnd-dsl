import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

async function errorsFor(input: string): Promise<string[]> {
    const document: LangiumDocument<Model> = await parse(input, { validation: true });
    return (document.diagnostics ?? [])
        .filter(d => d.severity === 1)
        .map(d => d.message);
}

describe('Duplicate name validation', () => {

    test('flags two top-level locations with the same name', async () => {
        const errors = await errorsFor(`
            world "Test"
            location "Village Square"
            location "Village Square"
        `);
        const dupes = errors.filter(e => e.includes('Duplicate Location name "Village Square"'));
        expect(dupes).toHaveLength(2);
        expect(dupes[0]).toContain('among the top-level locations');
    });

    test('flags two sublocations of one parent with the same name', async () => {
        const errors = await errorsFor(`
            world "Test"
            location "Outer Ring"
                sublocations
                    location "Back Alley"
                    location "Back Alley"
                end
        `);
        const dupes = errors.filter(e => e.includes('Duplicate Location name "Back Alley"'));
        expect(dupes).toHaveLength(2);
        expect(dupes[0]).toContain('within a location');
    });

    test('allows a name under different parents, and a sublocation named like a top-level location', async () => {
        const errors = await errorsFor(`
            world "Test"
            location "Village Square"
            location "Dungeon 1"
                sublocations
                    location "Entrance"
                    location "Village Square"
                end
            location "Dungeon 2"
                sublocations
                    location "Entrance"
                end
        `);
        expect(errors).toHaveLength(0);
    });

    test('allows uniquely-named locations, including nested ones', async () => {
        const errors = await errorsFor(`
            world "Test"
            location "Village Square"
            location "Outer Ring"
                sublocations
                    location "Back Alley"
                end
        `);
        expect(errors).toHaveLength(0);
    });

    test('refuses a location named for the world map, at any depth', async () => {
        const errors = await errorsFor(`
            world "Test"
            location "$world"
            location "Outer Ring"
                sublocations
                    location "$world"
                end
        `);
        expect(errors.filter(e => e.includes('reserved for the world map'))).toHaveLength(2);
    });

    test('flags duplicate quest names', async () => {
        const errors = await errorsFor(`
            world "Test"
            quest "Rising Dead"
                objective "Find the tomb"
            quest "Rising Dead"
                objective "Seal the tomb"
        `);
        expect(errors.filter(e => e.includes('Duplicate Quest name "Rising Dead"'))).toHaveLength(2);
    });

    test('flags duplicate objective names within one quest, once per objective', async () => {
        const errors = await errorsFor(`
            world "Test"
            quest "Rising Dead"
                objective "Find it"
                objective "Find it"
            quest "Buried Secrets"
                objective "Seal it"
        `);
        expect(errors.filter(e => e.includes('Duplicate Objective name "Find it"'))).toHaveLength(2);
    });

    test('allows the same objective name in different quests', async () => {
        const errors = await errorsFor(`
            world "Test"
            quest "Rising Dead"
                objective "Find it"
            quest "Buried Secrets"
                objective "Find it"
        `);
        expect(errors).toHaveLength(0);
    });

    test('a clash inside one quest is reported for that quest only, not for another quest that reuses the name', async () => {
        const errors = await errorsFor(`
            world "Test"
            quest "Rising Dead"
                objective "Find it"
                objective "Find it"
            quest "Buried Secrets"
                objective "Find it"
        `);
        const dupes = errors.filter(e => e.includes('Duplicate Objective name "Find it"'));
        expect(dupes).toHaveLength(2);
        expect(dupes[0]).toContain('within a quest');
    });

    test('allows distinct objective names, and an objective named like a quest', async () => {
        const errors = await errorsFor(`
            world "Test"
            quest "Rising Dead"
                objective "Find it"
            quest "Buried Secrets"
                objective "Rising Dead"
        `);
        expect(errors).toHaveLength(0);
    });

    test('flags duplicate event and function names', async () => {
        const errors = await errorsFor(`
            world "Test"
            event "Ambush"
            event "Ambush"
            function calc
            return 1
            function calc
            return 2
        `);
        expect(errors.filter(e => e.includes('Duplicate Event name "Ambush"'))).toHaveLength(2);
        expect(errors.filter(e => e.includes('Duplicate Function name "calc"'))).toHaveLength(2);
    });

});
