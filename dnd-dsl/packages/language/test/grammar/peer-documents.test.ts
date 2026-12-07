import { describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

// A world may be written in several files that all say `world "W"`. The server glues them into one document before it
// runs the world; the editor checks each file alone, so it has to find the other files' names through the global index.

const FILE_A = `world "W"
state Mood { Calm, Angry }
let Population = 5
location "Town"
    exit "Gate" to "Cave"
    let Alarm = 0
npc "Ann"
    let Temper: Mood = Mood::Calm
quest "Hunt"
    objective "Find"
faction "Guards"
party "Heroes"
    let Gold = 1
function f
    print 1
`;

const cave = [`location "Cave"`, `    exit "Back" to "Town"`];
const body = (...lines: string[]) => `world "W"\n${[...cave, ...lines].join("\n")}\n`;

/** What each file reports when the files are built together, as the editor has them open. */
async function build(...sources: string[]) {
    const { shared } = createDndDslServices(EmptyFileSystem);
    const workspace = shared.workspace;
    const documents = sources.map((text, i) => {
        const document = workspace.LangiumDocumentFactory.fromString(text, URI.parse(`memory://world/${i}.dnd`));
        workspace.LangiumDocuments.addDocument(document);
        return document;
    });
    await registerBuiltinDocument(shared);
    await workspace.DocumentBuilder.build(documents, { validation: true });
    return documents.map(document => [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ]);
}

describe("the files of one world, checked side by side", () => {

    test("exits link to locations in the other file, in both directions", async () => {
        expect(await build(FILE_A, body())).toEqual([[], []]);
    });

    test("typed heads, calls, triggers, state values and handlers link to the other file's names", async () => {
        const errors = await build(FILE_A, body(
            `event "Wake"`,
            `    print 1`,
            `function g`,
            `    call f`,
            `    trigger "Wake"`,
            `    print location "Town" . Alarm`,
            `    print npc "Ann" . Temper`,
            `    print quest "Hunt" . Status`,
            `    print faction "Guards"`,
            `    print party "Heroes" . Gold`,
            `    set npc "Ann" . Temper = Mood::Angry`,
            `on change location "Town" . Alarm do`,
            `    print 1`,
            `end`,
            `quest "Q2"`,
            `    enabled on quest "Hunt" . Status is QuestStatus::Started`,
            `    objective "Other"`,
        ));
        expect(errors).toEqual([[], []]);
    });

    test("`world . Variable` finds a variable declared in the other file", async () => {
        expect(await build(FILE_A, body(`function g`, `    print world . Population`))).toEqual([[], []]);
        expect((await build(FILE_A, body(`function g`, `    print world . Missing`)))[1].some(m => m.includes("'Missing'"))).toBe(true);
    });

    test("a bare world-level variable is not global, with or without other files", async () => {
        const [, other] = await build(FILE_A, body(`function g`, `    print Population`));
        expect(other.some(m => m.includes("'Population'"))).toBe(true);
        const [single] = await build(`world "W"\nlet Population = 5\nfunction g\n    print Population\n`);
        expect(single.some(m => m.includes("'Population'"))).toBe(true);
    });

    test("a bare `party` is fine when another file declares the party, and still an error when no file does", async () => {
        expect(await build(FILE_A, body(`function g`, `    print party . Gold`))).toEqual([[], []]);
        const [errors] = await build(`world "W"\nnpc "Ann"\nfunction g\n    print party . current\n`);
        expect(errors.some(m => m.includes("There is no party"))).toBe(true);
    });

    test("`world . collection[\"name\"]` checks the name against every file", async () => {
        expect(await build(FILE_A, body(`function g`, `    print world . npcs["Ann"]`))).toEqual([[], []]);
        const [, errors] = await build(FILE_A, body(`function g`, `    print world . npcs["Nobody"]`));
        expect(errors.some(m => m.includes("No item named \"Nobody\""))).toBe(true);
    });

    test("a script is not part of a world: it finds the world's variables through the world's files", async () => {
        const [, , script] = await build(FILE_A, body(), `reference world "W"\nprint world . Population\n`);
        expect(script).toEqual([]);
    });
});
