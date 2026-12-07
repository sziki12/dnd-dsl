import { describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

// The editor holds the files of every world of an adventure in one workspace; a name has to mean its own world's.

const WORLD = (name: string, extra = "") => `world "${name}"
state Mood { Calm, Angry }
location "Town"
    exit "Gate" to "Cave"
location "Cave"
npc "Ann"
    let Temper: Mood = Mood::Calm
quest "Hunt"
    objective "Find"
party "Heroes"
    let Gold = 1
function f
    print location "Town"
    print npc "Ann" . Temper
    print party . Gold
${extra}`;

async function workspace(sources: string[]) {
    const { shared, DndDsl } = createDndDslServices(EmptyFileSystem);
    const documents = sources.map((text, i) => {
        const document = shared.workspace.LangiumDocumentFactory.fromString(text, URI.parse(`memory://adventure/${i}.dnd`));
        shared.workspace.LangiumDocuments.addDocument(document);
        return document;
    });
    await registerBuiltinDocument(shared);
    await shared.workspace.DocumentBuilder.build(documents, { validation: true });
    const errors = documents.map(document => [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ]);
    return { documents, errors, services: DndDsl };
}

async function labelsAt(sources: string[], at: number): Promise<string[]> {
    const { documents, services } = await workspace(sources.map((s, i) => (i === at ? s.replace("<|>", "") : s)));
    const source = sources[at];
    const offset = source.indexOf("<|>");
    const document = documents[at];
    const list = await services.lsp.CompletionProvider!.getCompletion(document, {
        textDocument: { uri: document.textDocument.uri },
        position: document.textDocument.positionAt(offset),
    });
    return (list?.items ?? []).map(item => item.label);
}

describe("two worlds in one workspace", () => {
    test("each links its own names, with no ambiguity between worlds", async () => {
        const { documents, errors } = await workspace([WORLD("Here"), WORLD("There")]);
        expect(errors).toEqual([[], []]);

        const link = (index: number) => {
            const f = (documents[index].parseResult.value as any).World.functions[0];
            return f.codeBlock.code[0].value.exp.exp.exp.exp.first.val.val.ref;
        };
        const worldOf = (node: any) => {
            let at = node;
            while (at && at.$type !== "World") at = at.$container;
            return at.name;
        };
        expect(worldOf(link(0))).toBe("Here");
        expect(worldOf(link(1))).toBe("There");
    });

    test("a name that only the other world has is not found", async () => {
        const { errors } = await workspace([
            WORLD("Here"),
            WORLD("There", `location "Only there"\nfunction g\n    print location "Only there"\n`),
        ]);
        expect(errors[1]).toEqual([]);

        const { errors: apart } = await workspace([
            WORLD("Here", `function g\n    print location "Only there"\n`),
            WORLD("There", `location "Only there"\n`),
        ]);
        expect(apart[0].some(m => m.includes("Only there"))).toBe(true);
    });

    test("an exit does not lead into the other world", async () => {
        const { errors } = await workspace([
            `world "Here"\nlocation "Town"\n    exit "Gate" to "Cave"\n`,
            `world "There"\nlocation "Cave"\n`,
        ]);
        expect(errors[0].some(m => m.includes("'Cave'"))).toBe(true);
    });

    test("peers of one world still link across their files", async () => {
        const { errors } = await workspace([
            `world "Here"\nlocation "Town"\n    exit "Gate" to "Cave"\n`,
            `world "Here"\nlocation "Cave"\n    exit "Back" to "Town"\n`,
            `world "There"\nlocation "Cave"\n`,
        ]);
        expect(errors).toEqual([[], [], []]);
    });

    test("a script links to its own world only", async () => {
        const { errors } = await workspace([
            WORLD("Here"),
            WORLD("There", `location "Only there"\n`),
            `reference world "Here"\nprint location "Only there"\n`,
        ]);
        expect(errors[2].some(m => m.includes("Only there"))).toBe(true);
    });

    test("the current party is the world's own parties", async () => {
        const { errors } = await workspace([
            `world "Here"\nparty "Heroes"\n    let Gold = 1\nfunction f\n    print party . Gold\n`,
            `world "There"\nparty "Rogues"\n    let Loot = 1\nfunction f\n    print party . Loot\n`,
        ]);
        expect(errors).toEqual([[], []]);
        const { errors: crossed } = await workspace([
            `world "Here"\nparty "Heroes"\n    let Gold = 1\nfunction f\n    print party . Loot\n`,
            `world "There"\nparty "Rogues"\n    let Loot = 1\n`,
        ]);
        expect(crossed[0].some(m => m.includes("'Loot'"))).toBe(true);
    });

    test("name completion offers the own world's names", async () => {
        const here = `world "Here"\nlocation "Town"\nfunction f\n    print location "<|>\n`;
        const there = `world "There"\nlocation "Elsewhere"\n`;
        const labels = await labelsAt([here, there], 0);
        expect(labels).toContain("Town");
        expect(labels).not.toContain("Elsewhere");
    });
});
