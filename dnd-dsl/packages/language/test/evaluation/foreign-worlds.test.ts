import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";
import { checkForeignReferences, foreignWorldNames, type ForeignWorlds } from "../../src/evaluation/dnd-dsl-foreign.js";
import type { SerializedModel } from "../../src/evaluation/dnd-dsl-serialized-types.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;
beforeAll(async () => {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    services = created.DndDsl;
    parse = parseHelper<Model>(services);
});

const OTHER = `world "Under"
npc "Ann"
    let Gold = 7
    let Stats = object
        let Level = 2
    end
quest "Hunt"
    objective "Find"
location "Dungeon"
    sublocations
        location "Gate"
    end
location "Hall"
`;

const errorsOf = (document: { diagnostics?: { severity?: number; message: string }[] }) =>
    (document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);

async function served(source: string): Promise<SerializedModel> {
    const document = await parse(source, { validation: false });
    return JSON.parse(services.serializer.JsonSerializer.serialize(document.parseResult.value, { refText: true }));
}

const worlds = (known: Record<string, SerializedModel>): ForeignWorlds => ({
    read: world => known[world] ? { served: known[world] } : { problem: `There is no world "${world}" in this adventure.` },
});

describe("reading another world", () => {
    test("parses in code, and its members link without a declaration to find", async () => {
        const document = await parse(`
            world "Here"
            function f
                print world "Under" . npc "Ann" . Gold
                print world "Under" . npc "Ann" . Stats . Level
                print world "Under" . quest "Hunt" . Status
                print world "Under" -> "Hall"
            quest "Q"
                enabled on world "Under" . quest "Hunt" . Status is QuestStatus::Started
                objective "O"
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test("the bare `world` is still this world", async () => {
        const document = await parse(`world "Here"\nlet Population = 5\nfunction f\n    print world . Population\n`, { validation: true });
        expect(errorsOf(document)).toEqual([]);
    });

    test("cannot be written or watched", async () => {
        const set = await parse(`world "Here"\nfunction f\n    set world "Under" . npc "Ann" . Gold = 1\n`, { validation: true });
        expect(errorsOf(set).some(m => m.includes("can only be read"))).toBe(true);
        const watch = await parse(`world "Here"\nlocation "Town"\n    on change world "Under" . npc "Ann" . Gold do\n        print 1\n    end\n`, { validation: true });
        expect(errorsOf(watch).some(m => m.includes("can only be read"))).toBe(true);
    });

    test("cannot be in the value of a variable, which the pages read from the served state", async () => {
        const computed = await parse(`world "Here"\nlocation "Town"\n    let computed Rich = world "Under" . npc "Ann" . Gold > 5\n`, { validation: true });
        expect(errorsOf(computed).some(m => m.includes("not in the value of a variable"))).toBe(true);
        const plain = await parse(`world "Here"\nlet Copy = world "Under" . npc "Ann" . Gold\n`, { validation: true });
        expect(errorsOf(plain).some(m => m.includes("not in the value of a variable"))).toBe(true);
        const local = await parse(`world "Here"\nfunction f\n    let gold = world "Under" . npc "Ann" . Gold\n    print gold\n`, { validation: true });
        expect(errorsOf(local)).toEqual([]);
    });

    test("naming this very world is an error", async () => {
        const document = await parse(`world "Here"\nfunction f\n    print world "Here" . npc "Ann" . Gold\n`, { validation: true });
        expect(errorsOf(document).some(m => m.includes("That is this world"))).toBe(true);
    });
});

describe("an exit into another world", () => {
    test("keeps the world and the path of names, and has no local target", async () => {
        const document = await parse(`world "Here"\nlocation "Town"\n    exit "Door" to world "Under" -> "Dungeon" -> "Gate" ["Hidden": true]\n    exit "Road" to "Farm"\nlocation "Farm"\n`, { validation: true });
        expect(errorsOf(document)).toEqual([]);
        const [door, road] = document.parseResult.value.World.locations[0].exits;
        expect(door.foreignWorld).toBe("Under");
        expect(door.foreignPath).toEqual(["Dungeon", "Gate"]);
        expect(door.exit).toBeUndefined();
        expect(door.identifiers).toHaveLength(1);
        expect(road.exit?.ref?.name).toBe("Farm");
        expect(road.foreignWorld).toBeUndefined();
    });
});

describe("checking the names against the other world", () => {
    const check = async (source: string, known: Record<string, SerializedModel>) => {
        const model = (await parse(source, { validation: false })).parseResult.value;
        return checkForeignReferences(model, worlds(known)).map(p => p.message);
    };

    test("finds the other worlds a world mentions", async () => {
        const model = (await parse(`world "Here"\nfunction f\n    print world "Under" . npc "Ann" . Gold\n    print world "Over" . npc "Bob" . Gold\n    print world "Under" . npc "Ann" . Stats\nlocation "Town"\n    exit "Door" to world "Deep" -> "Hall"\n`, { validation: false })).parseResult.value;
        expect(foreignWorldNames(model).sort()).toEqual(["Deep", "Over", "Under"]);
    });

    test("accepts names that are there", async () => {
        const under = await served(OTHER);
        expect(await check(`world "Here"
function f
    print world "Under" . npc "Ann" . Gold
    print world "Under" . npc "Ann" . Stats . Level
    print world "Under" . quest "Hunt" . Status
    print world "Under" -> "Hall"
location "Town"
    exit "Door" to world "Under" -> "Dungeon" -> "Gate"
    exit "Back" to world "Under" -> "Hall"
`, { Under: under })).toEqual([]);
    });

    test("says what is missing: the world, the entity, the variable, a nested variable, the location", async () => {
        const under = await served(OTHER);
        const messages = await check(`world "Here"
function f
    print world "Nowhere" . npc "Ann" . Gold
    print world "Under" . npc "Bob" . Gold
    print world "Under" . npc "Ann" . Silver
    print world "Under" . npc "Ann" . Stats . Mana
location "Town"
    exit "Door" to world "Under" -> "Dungeon" -> "Missing"
    exit "Gone" to world "Nowhere" -> "Hall"
`, { Under: under });
        expect(messages).toEqual([
            `There is no world "Nowhere" in this adventure.`,
            `World "Under" has no npc "Bob".`,
            `The npc "Ann" of world "Under" has no variable Silver.`,
            `The npc "Ann" of world "Under" has no variable Stats . Mana.`,
            `World "Under" has no location "Dungeon" -> "Missing".`,
            `There is no world "Nowhere" in this adventure.`,
        ]);
    });

    test("an exit that names this world is refused; a read of it is left to the validator", async () => {
        const messages = await check(`world "Here"\nlocation "Town"\n    exit "Loop" to world "Here" -> "Town"\nfunction f\n    print world "Here" . npc "Ann" . Gold\n`, {});
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain("That is this world");
    });
});
