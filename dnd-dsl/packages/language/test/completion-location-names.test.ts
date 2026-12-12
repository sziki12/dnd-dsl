import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../src/generated/ast.js";
import { createDndDslServices } from "../src/dnd-dsl-module.js";

type Item = { label: string; detail?: string };

/** A fresh workspace per test: `IndexManager.allElements` is workspace-wide, so copies of a fixture from other tests would pile up. */
function editor() {
    const services = createDndDslServices(EmptyFileSystem).DndDsl;
    const parse = parseHelper<Model>(services);
    return {
        parse: (source: string) => parse(source, { validation: false }),
        async at(text: string): Promise<Item[]> {
            const offset = text.indexOf("<|>");
            const document = await parse(text.replace("<|>", ""), { validation: false });
            const td = document.textDocument;
            const list = await services.lsp.CompletionProvider!.getCompletion(document, {
                textDocument: { uri: td.uri },
                position: td.positionAt(offset),
            });
            return (list?.items ?? []).map(i => ({ label: i.label, detail: i.detail }));
        },
    };
}

const details = (items: Item[], label: string) => items.filter(i => i.label === label).map(i => i.detail).sort();
const labels = (items: Item[]) => items.map(i => i.label).sort();

// Two dungeons that each have an Entrance and a Hall; only the second Hall has a Loft, and Cellar is only in the first.
const WORLD = `
world "T"
location "Dungeon 1"
    sublocations
        location "Entrance"
        location "Hall"
        location "Cellar"
    end
location "Dungeon 2"
    sublocations
        location "Entrance"
        location "Hall"
            sublocations
                location "Loft"
            end
    end
location "Tavern"
`;

describe("a name two locations share, in a list of names", () => {
    test("each entry says which parent it is under; a name used once and a top-level location say nothing extra", async () => {
        const items = await editor().at(`${WORLD}\nfunction f return location "<|>`);
        expect(details(items, "Entrance")).toEqual(["Location in Dungeon 1", "Location in Dungeon 2"]);
        expect(details(items, "Hall")).toEqual(["Location in Dungeon 1", "Location in Dungeon 2"]);
        expect(details(items, "Cellar")).toEqual(["Location"]);
        expect(details(items, "Dungeon 1")).toEqual(["Location"]);
    });

    test("the same world open twice does not make a name look shared", async () => {
        const { parse, at } = editor();
        await parse(WORLD);
        const items = await at(`${WORLD}\nfunction f return location "<|>`);
        expect(details(items, "Cellar")).toEqual(["Location"]);
        expect(details(items, "Entrance")).toEqual(["Location in Dungeon 1", "Location in Dungeon 2"]);
    });

    test("an exit target offers the same entries", async () => {
        const items = await editor().at(`${WORLD}\nlocation "Gate"\n    exit "Go" to "<|>"`);
        expect(details(items, "Entrance")).toEqual(["Location in Dungeon 1", "Location in Dungeon 2"]);
        expect(details(items, "Tavern")).toEqual(["Location"]);
    });
});

describe("an exit target after a name and an arrow", () => {
    test("offers only the children of that name", async () => {
        const items = await editor().at(`${WORLD}\nlocation "Gate"\n    exit "Go" to "Dungeon 2" -> "<|>"`);
        expect(labels(items)).toEqual(["Entrance", "Hall"]);
    });

    test("goes on down a longer path", async () => {
        const items = await editor().at(`${WORLD}\nlocation "Gate"\n    exit "Go" to "Dungeon 2" -> "Hall" -> "<|>"`);
        expect(labels(items)).toEqual(["Loft"]);
    });

    test("a half-typed name is filtered", async () => {
        const items = await editor().at(`${WORLD}\nlocation "Gate"\n    exit "Go" to "Dungeon 2" -> "Ha<|>"`);
        expect(labels(items)).toEqual(["Hall"]);
    });

    test("a first name is the nearest one to the exit, as the linker would pick it", async () => {
        const inDungeon2 = `
world "T"
location "Dungeon 1"
    sublocations
        location "Entrance"
        location "Hall"
    end
location "Dungeon 2"
    sublocations
        location "Entrance"
            exit "Go" to "Hall" -> "<|>"
        location "Hall"
            sublocations
                location "Loft"
            end
    end`;
        expect(labels(await editor().at(inDungeon2))).toEqual(["Loft"]);

        const inDungeon1 = `
world "T"
location "Dungeon 1"
    sublocations
        location "Entrance"
            exit "Go" to "Hall" -> "<|>"
        location "Hall"
    end
location "Dungeon 2"
    sublocations
        location "Hall"
            sublocations
                location "Loft"
            end
    end`;
        expect(labels(await editor().at(inDungeon1))).toEqual([]);
    });

    test("a path that starts from a name nothing has offers nothing", async () => {
        const items = await editor().at(`${WORLD}\nlocation "Gate"\n    exit "Go" to "Nowhere" -> "<|>"`);
        expect(items).toEqual([]);
    });
});

describe("a step chain that starts at a top-level location", () => {
    test("is not taken from a sublocation of the same name", async () => {
        const items = await editor().at(`
world "T"
location "Dungeon"
    sublocations
        location "Gate"
            sublocations
                location "Deep"
            end
    end
location "Gate"
    sublocations
        location "Courtyard"
    end
function f return location "Gate" -> "<|>`);
        expect(labels(items)).toEqual(["Courtyard"]);
    });
});
