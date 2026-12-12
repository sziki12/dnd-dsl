import { describe, expect, test } from "vitest";
import { AstUtils, EmptyFileSystem, URI } from "langium";
import { parseHelper } from "langium/test";
import type { Location, Model, RefChain } from "../../src/generated/ast.js";
import { isLocation, isLocationExit, isLocationRefItem, isPrintStatement, isRefChain, isVariableDeclaration } from "../../src/generated/ast.js";
import { chainHead, unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

async function open(source: string) {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    return parseHelper<Model>(created.DndDsl)(source, { validation: true });
}

async function errorsFor(source: string): Promise<string[]> {
    const document = await open(source);
    return [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
}

/** A location written as its parents then itself, so a failing comparison never prints an AST. */
const pathOf = (location: Location | undefined): string | undefined => {
    if (!location) return undefined;
    const names: string[] = [];
    for (let current: unknown = location; isLocation(current); current = current.$container) names.unshift(current.name);
    return names.join(" > ");
};

// Two dungeons that each have an Entrance and a Hall; Cellar is only in the first.
const WORLD = `
    world "T"

    location "Dungeon 1"
        entry "Entrance"
        exit "Cross over" to "Dungeon 2" -> "Entrance"
        let Here = location "Entrance"
        sublocations
            location "Entrance"
                exit "Inside" to "Hall"
            location "Hall"
            location "Cellar"
        end

    location "Dungeon 2"
        entry "Entrance"
        let Here = location "Entrance"
        sublocations
            location "Entrance"
                exit "Inside" to "Hall"
                exit "Back" to "Dungeon 1" -> "Entrance" ["Hidden": true]
            location "Hall"
                sublocations
                    location "Loft"
                end
        end

    location "Tavern"
        exit "Down" to "Cellar"
`;

describe("an exit target that names its parents", () => {
    test("the world is valid, and every exit links to the child it names", async () => {
        const document = await open(WORLD);
        expect(document.parseResult.parserErrors).toEqual([]);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message)).toEqual([]);

        const exits = AstUtils.streamAllContents(document.parseResult.value).filter(isLocationExit).toArray();
        expect(exits.map(e => `${pathOf(e.$container)} :: ${e.name} -> ${pathOf(e.exit!.ref)}`)).toEqual([
            "Dungeon 1 :: Cross over -> Dungeon 2 > Entrance",
            "Dungeon 1 > Entrance :: Inside -> Dungeon 1 > Hall",
            "Dungeon 2 > Entrance :: Inside -> Dungeon 2 > Hall",
            "Dungeon 2 > Entrance :: Back -> Dungeon 1 > Entrance",
            "Tavern :: Down -> Dungeon 1 > Cellar",
        ]);
    });

    test("the names in front are kept in `via`, and the tags after the target still parse", async () => {
        const document = await open(WORLD);
        const exits = AstUtils.streamAllContents(document.parseResult.value).filter(isLocationExit).toArray();
        expect(exits.map(e => e.via.map(v => v.$refText))).toEqual([["Dungeon 2"], [], [], ["Dungeon 1"], []]);
        expect(exits[3].identifiers.map(i => i.tag)).toEqual(["Hidden"]);
    });

    test("a path of several names links, each name a child of the one before", async () => {
        expect(await errorsFor(`${WORLD}
            location "Gate"
                exit "Up" to "Dungeon 2" -> "Hall" -> "Loft"
        `)).toEqual([]);
    });

    test("a name that is not a child of the one before is refused, with the children listed", async () => {
        expect(await errorsFor(`${WORLD}
            location "Gate"
                exit "a" to "Dungeon 2" -> "Cellar"
                exit "b" to "Dungeon 1" -> "Entrance" -> "Nope"
                exit "c" to "Nope" -> "Entrance"
        `)).toEqual([
            '"Cellar" is not a sublocation of location "Dungeon 2". Available: Entrance, Hall.',
            '"Nope" is not a sublocation of location "Entrance". It has none.',
            expect.stringContaining("Nope"),
        ]);
    });
});

describe("a bare name two locations share", () => {
    test("inside a parent it is that parent's own child, in an exit, an entry and a value", async () => {
        const document = await open(WORLD);
        const model = document.parseResult.value;
        const exits = AstUtils.streamAllContents(model).filter(isLocationExit).toArray();
        expect(pathOf(exits[1].exit!.ref)).toBe("Dungeon 1 > Hall");
        expect(pathOf(exits[2].exit!.ref)).toBe("Dungeon 2 > Hall");

        const [dungeon1, dungeon2] = model.World.locations;
        expect(pathOf(dungeon1.entry?.entry.ref)).toBe("Dungeon 1 > Entrance");
        expect(pathOf(dungeon2.entry?.entry.ref)).toBe("Dungeon 2 > Entrance");

        const here = (location: Location) => {
            const value = unwrapExpression(location.variables.find(v => v.target === "Here" || v.name === "Here")!.value);
            const head = chainHead(value as RefChain);
            return isLocationRefItem(head) ? pathOf(head.val.val.ref) : undefined;
        };
        expect(here(dungeon1)).toBe("Dungeon 1 > Entrance");
        expect(here(dungeon2)).toBe("Dungeon 2 > Entrance");
    });

    test("from outside both it is an error that names them and the way to write each", async () => {
        const errors = await errorsFor(`${WORLD}
            location "Gate"
                exit "a" to "Entrance"
            event "E"
                print location "Hall"
                print location "Entrance"
        `);
        expect(errors).toEqual([
            '"Entrance" is the name of more than one location: location "Dungeon 1" -> "Entrance", location "Dungeon 2" -> "Entrance". Write one of those to say which.',
            '"Hall" is the name of more than one location: location "Dungeon 1" -> "Hall", location "Dungeon 2" -> "Hall". Write one of those to say which.',
            '"Entrance" is the name of more than one location: location "Dungeon 1" -> "Entrance", location "Dungeon 2" -> "Entrance". Write one of those to say which.',
        ]);
    });

    test("a path removes the doubt, in every spelling", async () => {
        const document = await open(`${WORLD}
            event "E"
                print location "Dungeon 2" -> "Entrance"
                print location "Dungeon 1" . sublocations "Entrance"
                print location "Dungeon 2" -> "Hall" -> "Loft"
        `);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1)).toEqual([]);
        const event = document.parseResult.value.World.events[0];
        const heads = event.codeBlock!.code.filter(isPrintStatement)
            .map(p => unwrapExpression(p.value) as RefChain)
            .filter(isRefChain)
            .map(chain => chainHead(chain))
            .map(head => (isLocationRefItem(head) ? pathOf(head.val.val.ref) : undefined));
        expect(heads).toEqual(["Dungeon 2 > Entrance", "Dungeon 1 > Entrance", "Dungeon 2 > Hall > Loft"]);
    });

    test("a name only one location has works from anywhere, as before", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print location "Cellar"
                print location "Loft"
        `)).toEqual([]);
    });

    test("a top-level location of that name is what a bare name means outside, and the child inside its parent", async () => {
        const document = await open(`
            world "T"
            location "Entrance"
            location "Dungeon"
                entry "Entrance"
                sublocations
                    location "Entrance"
                        exit "Out" to "Entrance"
                end
            location "Tavern"
                exit "Over" to "Entrance"
        `);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1)).toEqual([]);
        const exits = AstUtils.streamAllContents(document.parseResult.value).filter(isLocationExit).toArray();
        expect(exits.map(e => pathOf(e.exit!.ref))).toEqual(["Dungeon > Entrance", "Entrance"]);
    });
});

describe("a script and a world open twice", () => {
    async function buildScript(scriptSource: string, copies: number): Promise<string[]> {
        const created = createDndDslServices(EmptyFileSystem);
        const workspace = created.shared.workspace;
        await registerBuiltinDocument(created.shared);
        const documents = [];
        for (let i = 0; i < copies; i++) {
            documents.push(workspace.LangiumDocumentFactory.fromString(WORLD, URI.parse(`memory://s/world-${i}.dnd`)));
        }
        const script = workspace.LangiumDocumentFactory.fromString(scriptSource, URI.parse("memory://s/script.dnd"));
        for (const document of [...documents, script]) workspace.LangiumDocuments.addDocument(document);
        await workspace.DocumentBuilder.build([...documents, script], { validation: true });
        return (script.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);
    }

    test("two open copies of the same world are not a doubt: the location is the same", async () => {
        expect(await buildScript('reference world "T"\nprint location "Cellar"\nprint location "Dungeon 2" -> "Entrance"', 2)).toEqual([]);
    });

    test("a script outside every location needs the path for a shared name", async () => {
        expect(await buildScript('reference world "T"\nprint location "Entrance"\nprint location "Dungeon 2" -> "Entrance"', 2)).toEqual([
            '"Entrance" is the name of more than one location: location "Dungeon 1" -> "Entrance", location "Dungeon 2" -> "Entrance". Write one of those to say which.',
        ]);
    });
});

describe("variables on same-named sublocations", () => {
    test("each is declared on its own location", async () => {
        const document = await open(WORLD);
        const here = AstUtils.streamAllContents(document.parseResult.value).filter(isVariableDeclaration).filter(v => (v.target ?? v.name) === "Here").toArray();
        expect(here.map(v => pathOf(v.$container as Location))).toEqual(["Dungeon 1", "Dungeon 2"]);
    });
});
