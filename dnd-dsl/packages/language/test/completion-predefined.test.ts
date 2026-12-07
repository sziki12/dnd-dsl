import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../src/dnd-dsl-module.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

/** Labels the LSP would offer at `<|>` in `text` (the marker is stripped before parsing). */
async function completionLabelsAt(text: string): Promise<string[]> {
    const offset = text.indexOf('<|>');
    const source = text.replace('<|>', '');
    const document = await parse(source, { validation: false });
    const td = document.textDocument;
    const list = await services.lsp.CompletionProvider!.getCompletion(document, {
        textDocument: { uri: td.uri },
        position: td.positionAt(offset),
    });
    return (list?.items ?? []).map(i => i.label);
}

describe('predefined function name completion', () => {

    test('after `call predefined ` every predefined function is offered', async () => {
        const labels = await completionLabelsAt(`reference world "T"\ncall predefined <|>`);
        expect(labels).toEqual(expect.arrayContaining(['append', 'length', 'contains', 'random']));
    });

    test('a partial name is fuzzy-filtered', async () => {
        const labels = await completionLabelsAt(`reference world "T"\ncall predefined app<|>`);
        expect(labels).toContain('append');
        expect(labels).not.toContain('length');
    });

    test('inside an expression position too', async () => {
        const labels = await completionLabelsAt(`reference world "T"\nlet n = call predefined len<|>`);
        expect(labels).toContain('length');
    });

    test('a plain `call ` still offers declared functions, not the predefined list', async () => {
        const labels = await completionLabelsAt(`world "T"\nfunction heal\n  return 1\nfunction f\n  call <|>`);
        expect(labels).toContain('heal');
        expect(labels).not.toContain('append');
    });

    test('each item carries the signature as its detail', async () => {
        const offset = `reference world "T"\ncall predefined `.length;
        const document = await parse(`reference world "T"\ncall predefined `, { validation: false });
        const list = await services.lsp.CompletionProvider!.getCompletion(document, {
            textDocument: { uri: document.textDocument.uri },
            position: document.textDocument.positionAt(offset),
        });
        expect(list?.items.find(i => i.label === 'append')?.detail).toBe('append(list, item)');
    });

});
