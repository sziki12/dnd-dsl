import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

// Fresh services per case: an objective is not in its document's local scope, so its name is
// resolved through the global index, where an earlier case's document would shadow this one.
async function open(source: string, validation = true) {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    const document = await parseHelper<Model>(created.DndDsl)(source, { validation });
    return { services: created.DndDsl, document };
}

async function errorsFor(source: string): Promise<string[]> {
    const { document } = await open(source);
    return [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
}

const WORLD = `
    world "T"
    quest "Rising Dead"
        let Reward = 5
        on completed
            print this . Status
        objective "Find it"
            on failed
                print parent . Status
                print this . Status
`;

describe("reading Status", () => {
    test("`print quest \"X\" . Status` links", async () => {
        expect(await errorsFor(`${WORLD}
            event "Peek"
                print quest "Rising Dead" . Status
        `)).toEqual([]);
    });

    test("it compares against a string", async () => {
        expect(await errorsFor(`${WORLD}
            event "Check"
                when quest "Rising Dead" . Status == "Started" do
                    print 1
                end
        `)).toEqual([]);
    });

    test("it compares against a state value with `is`", async () => {
        expect(await errorsFor(`${WORLD}
            event "Check"
                when quest "Rising Dead" . Status is QuestStatus::Started do
                    print 1
                end
        `)).toEqual([]);
    });

    test("`this` and `parent` reach it from the quest's and objective's own blocks (see WORLD)", async () => {
        expect(await errorsFor(WORLD)).toEqual([]);
    });

    test("a typo is still a linking error", async () => {
        const errors = await errorsFor(`${WORLD}
            event "Peek"
                print quest "Rising Dead" . Statuz
        `);
        expect(errors.some(e => e.includes("Statuz"))).toBe(true);
    });
});

describe("writing Status with `set`", () => {
    test("a quest status as a string or a state value", async () => {
        expect(await errorsFor(`${WORLD}
            event "Force"
                set quest "Rising Dead" . Status = "Started"
                set quest "Rising Dead" . Status = QuestStatus::Failed
        `)).toEqual([]);
    });

    test("an objective, through a loop over the quest's objectives", async () => {
        expect(await errorsFor(`${WORLD}
            event "Force"
                for o in quest "Rising Dead" . objectives do
                    set o . Status = "Completed"
                end
        `)).toEqual([]);
    });

    test("a literal that is not a status of that kind is an error", async () => {
        const errors = await errorsFor(`${WORLD}
            event "Force"
                set quest "Rising Dead" . Status = "Bogus"
        `);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain("'Bogus' is not a quest status");
        expect(errors[0]).toContain("Unavailable, Available, Started, Completed, Failed");
    });

    test("an objective status is not a quest status", async () => {
        const errors = await errorsFor(`${WORLD}
            event "Force"
                set quest "Rising Dead" . Status = ObjectiveStatus::Incomplete
        `);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain("'Incomplete' is not a quest status");
    });

    test("a value only known at run time is not rejected here", async () => {
        expect(await errorsFor(`${WORLD}
            function pick param s
            set quest "Rising Dead" . Status = s
        `)).toEqual([]);
    });
});

describe("a loop variable's members", () => {
    test("a world that reads or sets one can still be serialized and served", async () => {
        const { services, document } = await open(`${WORLD}
            location "Town"
                let Gold = 0
            event "Force"
                for o in quest "Rising Dead" . objectives do
                    set o . Status = "Completed"
                end
                for l in world . locations do
                    print l . Gold
                end
        `);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1)).toEqual([]);
        expect(() => services.serializer.JsonSerializer.serialize(document.parseResult.value)).not.toThrow();
    });
});

describe("the name is reserved", () => {
    test("declaring Status on a quest or an objective is an error", async () => {
        const errors = await errorsFor(`
            world "T"
            quest "Q"
                let Status = 1
                objective "O"
                    let Status = 2
        `);
        expect(errors.filter(e => e.includes("built into every quest and objective"))).toHaveLength(2);
    });

    test("anywhere else it is an ordinary name", async () => {
        expect(await errorsFor(`
            world "T"
            location "Town"
                let Status = 1
            npc "Aria"
                let Status = "calm"
            quest "Q"
                objective "O"
        `)).toEqual([]);
    });
});

describe("in the editor", () => {
    test("completion after `quest \"X\" .` offers Status next to the declared variables", async () => {
        const marked = `${WORLD}
            event "Peek"
                print quest "Rising Dead" . <|>`;
        const offset = marked.indexOf("<|>");
        const { services, document } = await open(marked.replace("<|>", ""), false);
        const list = await services.lsp.CompletionProvider!.getCompletion(document, {
            textDocument: { uri: document.textDocument.uri },
            position: document.textDocument.positionAt(offset),
        });
        const labels = (list?.items ?? []).map(i => i.label);
        expect(labels).toEqual(expect.arrayContaining(["Reward", "Status"]));
    });

    test("hover and the outline cope with a declaration that has no source text", async () => {
        const source = `${WORLD}
            event "Peek"
                print quest "Rising Dead" . Status
        `;
        const { services, document } = await open(source, false);
        const uri = document.textDocument.uri;

        const hoverAt = document.textDocument.positionAt(source.lastIndexOf("Status") + 2);
        await services.lsp.HoverProvider!.getHoverContent(document, { textDocument: { uri }, position: hoverAt });
        const symbols = await services.lsp.DocumentSymbolProvider!.getSymbols(document, { textDocument: { uri } });
        expect(symbols.length).toBeGreaterThan(0);
    });
});
