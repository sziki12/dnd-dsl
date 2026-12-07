import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { createDndDslServices } from "../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../src/builtin-documents.js";

// The relation type that starts a fact (`"Member of" faction "Guards"`) inside an npc or faction. The only built-in type
// is `"Member of" from npc to faction`, so an npc may start one and a faction may not.

let services: ReturnType<typeof createDndDslServices>;
let count = 0;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(services.shared);
});

type Offered = { label: string; from: number; to: number; newText?: string };

/** The items at the end of `text`, with the edit range as characters before the cursor. */
async function complete(text: string): Promise<Offered[]> {
    const document = services.shared.workspace.LangiumDocumentFactory.fromString(text, URI.parse(`memory://facts/${count++}.dnd`));
    services.shared.workspace.LangiumDocuments.addDocument(document);
    await services.shared.workspace.DocumentBuilder.build([document], { validation: false });
    const td = document.textDocument;
    const list = await services.DndDsl.lsp.CompletionProvider!.getCompletion(document, {
        textDocument: { uri: document.uri.toString() },
        position: td.positionAt(text.length),
    });
    return (list?.items ?? []).map(item => {
        const edit = item.textEdit as { range: { start: { line: number; character: number }; end: { line: number; character: number } }; newText: string } | undefined;
        return {
            label: item.label,
            from: edit ? td.offsetAt(edit.range.start) - text.length : 0,
            to: edit ? td.offsetAt(edit.range.end) - text.length : 0,
            newText: edit?.newText,
        };
    });
}

const IN_NPC = 'world "T"\n\nfaction "Guards"\nnpc "First NPC"\n    ';
const IN_FACTION = 'world "T"\n\nnpc "First NPC"\nfaction "Guards"\n    ';

describe("the relation type of a fact", () => {
    test("on an empty line in an npc, it is offered with both quotes", async () => {
        const item = (await complete(IN_NPC)).find(i => i.label === "Member of");
        expect(item).toMatchObject({ from: 0, to: 0, newText: '"Member of"' });
    });

    test("a bare partial in an npc is replaced by the quoted type", async () => {
        const item = (await complete(IN_NPC + "Mem")).find(i => i.label === "Member of");
        expect(item).toMatchObject({ from: -3, to: 0, newText: '"Member of"' });
    });

    test("after the opening quote only the rest and the closing quote are added", async () => {
        const item = (await complete(IN_NPC + '"Mem')).find(i => i.label === "Member of");
        expect(item).toMatchObject({ from: -3, to: 0, newText: 'Member of"' });
    });

    test("a faction cannot start a Member of, so it is not offered there", async () => {
        const labels = (await complete(IN_FACTION)).map(i => i.label);
        expect(labels).not.toContain("Member of");
        expect((await complete(IN_FACTION + "Mem")).map(i => i.label)).not.toContain("Member of");
    });
});
