import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { mergeWorldFiles } from "../../src/world-files.js";
import { locationOutline } from "../../src/evaluation/dnd-dsl-outline.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;
beforeAll(() => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

describe("the locations outline of a world", () => {
    test("nests the sublocations as written and gives the line of each", async () => {
        const model = (await parse(`world "W"
location "Dungeon"
    sublocations
        location "Gate"
        location "Hall"
            sublocations
                location "Vault"
            end
    end
location "Town"
`, { validation: false })).parseResult.value;
        const outline = locationOutline(model, line => ({ file: "w.dnd", line }));
        expect(outline).toEqual([
            {
                name: "Dungeon", file: "w.dnd", line: 2,
                children: [
                    { name: "Gate", file: "w.dnd", line: 4, children: [] },
                    { name: "Hall", file: "w.dnd", line: 5, children: [{ name: "Vault", file: "w.dnd", line: 7, children: [] }] },
                ],
            },
            { name: "Town", file: "w.dnd", line: 10, children: [] },
        ]);
    });

    test("names the file a location of a world written in several files is in", async () => {
        const result = mergeWorldFiles(services, "W", [
            { file: "a.dnd", text: `world "W"\nlocation "Town"\n` },
            { file: "b.dnd", text: `// notes\nworld "W"\n\nlocation "Cave"\n` },
        ]);
        if (!result.ok) throw new Error("not merged");
        const model = (await parse(result.merged.text, { validation: false })).parseResult.value;
        expect(locationOutline(model, result.merged.fileAt).map(n => [n.name, n.file, n.line])).toEqual([
            ["Town", "a.dnd", 2],
            ["Cave", "b.dnd", 4],
        ]);
    });

    test("is empty for a world without locations", async () => {
        const model = (await parse(`world "W"\nnpc "Ann"\n`, { validation: false })).parseResult.value;
        expect(locationOutline(model, line => ({ file: "w.dnd", line }))).toEqual([]);
    });
});
