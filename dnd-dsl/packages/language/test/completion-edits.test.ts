import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../src/generated/ast.js";
import { createDndDslServices } from "../src/dnd-dsl-module.js";

// Pins the text edit of a name item, whichever way it is produced: Langium's own cross-reference completion
// (`location "`), or the regex path (`quest "` in an expression, exit and step names). Both must replace the same text.

type Edit = { from: number; to: number; newText: string };

async function editFor(text: string, label: string): Promise<Edit | undefined> {
    const services = createDndDslServices(EmptyFileSystem).DndDsl;
    const parse = parseHelper<Model>(services);
    const offset = text.indexOf("<|>");
    const document = await parse(text.replace("<|>", ""), { validation: false });
    const td = document.textDocument;
    const list = await services.lsp.CompletionProvider!.getCompletion(document, {
        textDocument: { uri: td.uri },
        position: td.positionAt(offset),
    });
    const edit = list?.items.find(i => i.label === label)?.textEdit as { range: { start: { line: number; character: number }; end: { line: number; character: number } }; newText: string } | undefined;
    if (!edit) return undefined;
    // Relative to the cursor: how many characters before it the edit starts, and after it the edit ends.
    return { from: td.offsetAt(edit.range.start) - offset, to: td.offsetAt(edit.range.end) - offset, newText: edit.newText };
}

const WORLD = `
world "T"
location "Dungeon 2"
    sublocations
        location "Entrance"
        location "Hall"
    end
location "Tavern"
quest "Rising Dead"
`;

describe("a name written with its quotes replaces what is typed", () => {
    describe.each([
        { path: "Langium", prefix: "function f return location", label: "Tavern", partial: "Tav" },
        { path: "regex fallback", prefix: "function f return quest", label: "Rising Dead", partial: "Ri" },
        { path: "exit target", prefix: `location "Gate"\n    exit "Go" to "Dungeon 2" ->`, label: "Hall", partial: "Ha" },
    ])("$path", ({ prefix, label, partial }) => {
        test("no quote typed yet: both quotes are inserted at the cursor", async () => {
            expect(await editFor(`${WORLD}\n${prefix} <|>`, label)).toEqual({ from: 0, to: 0, newText: `"${label}"` });
        });

        test("opening quote typed: the edit starts at the partial and adds the name and the closing quote", async () => {
            expect(await editFor(`${WORLD}\n${prefix} "${partial}<|>`, label)).toEqual({ from: -partial.length, to: 0, newText: `${label}"` });
        });

        test("a closing quote that is already there is consumed", async () => {
            expect(await editFor(`${WORLD}\n${prefix} "${partial}<|>"`, label)).toEqual({ from: -partial.length, to: 1, newText: `${label}"` });
        });
    });
});
