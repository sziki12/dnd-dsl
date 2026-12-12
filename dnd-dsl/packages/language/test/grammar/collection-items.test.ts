import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

// Fresh services per case: an objective is not in its document's local scope, so its name is
// resolved through the global index, where an earlier case's document would shadow this one.
async function errorsFor(source: string): Promise<string[]> {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    const document = await parseHelper<Model>(created.DndDsl)(source, { validation: true });
    return [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
}

const WORLD = `
    world "T"

    npc "Aria"
        let Mood = "calm"

    location "Town"
        let Gear = [object let W = 4 end, object let W = 9 end]
        sublocations
            location "Gate"
                let Guards = 2
            location "Market"
                let Stalls = 5
        end

    quest "Q"
        objective "O"
        objective "P"
            let Notes = [1, 2]
`;

describe("picking an item of a collection", () => {
    test("by position and by name, from a head, `world`, or a loop variable", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print quest "Q" . objectives[0]
                print quest "Q" . objectives["P"] . Status
                print location "Town" . sublocations["Market"] . Stalls
                print world . npcs["Aria"] . Mood
                print world . quests["Q"] . objectives[1] . Status
                for q in world . quests do
                    print q . objectives[0] . Status
                end
        `)).toEqual([]);
    });

    test("a field of the item, and an index into one of its variables", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print quest "Q" . objectives[0] . name
                print world . quests[0] . objectives[1] . name
                print quest "Q" . objectives["P"] . Notes[1]
        `)).toEqual([]);
    });

    test("a member of a record picked from a list", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print location "Town" . Gear[1] . W
        `)).toEqual([]);
    });

    test("a `for` over a collection reached through an item", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                for o in world . quests["Q"] . objectives do
                    print o . Status
                end
        `)).toEqual([]);
    });

    test("`set` and write-back through an item", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                set quest "Q" . objectives["P"] . Status = "Completed"
                set quest "Q" . objectives["P"] . Notes[0] = 9
                call predefined append with quest "Q" . objectives["P"] . Notes, 3
        `)).toEqual([]);
    });
});

describe("a name that is certainly wrong", () => {
    test("is an error when the head is a fixed entity", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                print quest "Q" . objectives["Nope"]
                print location "Town" . sublocations["Nope"]
                print world . npcs["Nope"]
        `);
        const wrong = errors.filter(e => e.includes('No item named "Nope"'));
        expect(wrong).toHaveLength(3);
        expect(wrong[0]).toContain("Available: O, P");
    });

    test("is left to run time when the head is not known before the script runs", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                for q in world . quests do
                    print q . objectives["Nope"] . Status
                end
        `)).toEqual([]);
    });
});

describe("what is not allowed", () => {
    test("a name on a collection of unnamed things, or a whole-number-only list", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                print quest "Q" . variables["x"]
        `);
        expect(errors.some(e => e.includes("has no names to index by"))).toBe(true);
    });

    test("in the value of a variable on an entity, which the served-state evaluators read", async () => {
        const errors = await errorsFor(`${WORLD}
            location "Other"
                let FirstStatus = quest "Q" . objectives[0] . Status
        `);
        expect(errors.some(e => e.includes("not in a variable's value"))).toBe(true);
    });

    test("but a local variable in a function or event is code, so it is allowed", async () => {
        expect(await errorsFor(`${WORLD}
            function f
                let s = quest "Q" . objectives[0] . Status
                return s
        `)).toEqual([]);
    });

    test("a field in a variable's value, also after this/parent inside an object, is refused once", async () => {
        const errors = await errorsFor(`${WORLD}
            party "Crew"
                let Label = npc "Aria" . name
                let Lantern = object
                    let Oil = 3
                    let computed Tag = this . Oil + parent . name
                end
        `);
        expect(errors.filter(e => e.includes("'.name' works in functions"))).toHaveLength(2);
    });

    test("a field in code, or a this/parent variable in a computed value, is allowed", async () => {
        expect(await errorsFor(`${WORLD}
            party "Crew"
                let Gold = 5
                let Lantern = object
                    let computed Tag = this . W + parent . Gold
                    let W = 1
                end
            function f
                return npc "Aria" . name
        `)).toEqual([]);
    });

    test("`on change` of an item's variable", async () => {
        const errors = await errorsFor(`${WORLD}
            location "Other"
                on change quest "Q" . objectives[0] . Status do
                    print 1
                end
        `);
        expect(errors.some(e => e.includes("'on change' watches a whole variable"))).toBe(true);
    });

    test("`set` of an item's field, or of the item itself", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                set quest "Q" . objectives[0] . name = "x"
        `);
        expect(errors.some(e => e.includes("'set' through an indexed item needs the form"))).toBe(true);
    });

    test("a `for` over one item", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                for x in quest "Q" . objectives[0] do
                    print x
                end
        `);
        expect(errors.some(e => e.includes("not one item of it"))).toBe(true);
    });

    test("a single-value field after an index", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                for x in world . quests["Q"] . name do
                    print x
                end
        `);
        expect(errors.some(e => e.includes("is a single value, not a list"))).toBe(true);
    });
});
