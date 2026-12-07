import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { parseHelper } from "langium/test";
import type { Model, PrintStatement, RefChain, VariableRefItem } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

const errorsOf = (document: { diagnostics?: { severity?: number; message: string }[] }) =>
    (document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);

describe('`world . variable` inside the world', () => {

    test('a variable declared on the world links through `world .`', async () => {
        const doc = await parse(`
            world "W"
            let asd = 5
            function f
                print world . asd
        `, { validation: true });
        expect(doc.parseResult.parserErrors).toEqual([]);
        expect(errorsOf(doc)).toEqual([]);

        const print = doc.parseResult.value.World.functions[0].codeBlock!.code[0] as PrintStatement;
        const chain = unwrapExpression(print.value) as RefChain;
        const tail = chain.rest[chain.rest.length - 1] as VariableRefItem;
        expect(tail.val.val.ref?.target).toBe('asd');
    });

    test('`world.asd` written without spaces links the same', async () => {
        const doc = await parse(`world "W"\nlet asd = 5\nfunction f\n    print world.asd\n`, { validation: true });
        expect(errorsOf(doc)).toEqual([]);
    });

    test('`set world . asd` links', async () => {
        const doc = await parse(`
            world "W"
            let asd = 5
            function f
                set world . asd = 6
        `, { validation: true });
        expect(errorsOf(doc)).toEqual([]);
    });

    test('a name the world does not declare is still a linking error', async () => {
        const doc = await parse(`
            world "W"
            let asd = 5
            function f
                print world . nope
        `, { validation: true });
        expect(errorsOf(doc).length).toBeGreaterThan(0);
    });

    test('another entity\'s variable is not reachable through `world .`', async () => {
        const doc = await parse(`
            world "W"
            location "L"
                let inner = 1
            function f
                print world . inner
        `, { validation: true });
        expect(errorsOf(doc).length).toBeGreaterThan(0);
    });

    test('`world . npcs` and the other collection fields still work', async () => {
        const doc = await parse(`
            world "W"
            let asd = 5
            npc "A"
            function f
                for n in world . npcs do
                    print n
                end
        `, { validation: true });
        expect(errorsOf(doc)).toEqual([]);
    });
});

describe('`world . variable` in a `reference world` script', () => {

    const WORLD = `
        world "MyWorld"
        let asd = 5
        location "L"
            let inner = 1
    `;

    async function buildScript(scriptSource: string) {
        const ws = services.shared.workspace;
        const worldDoc = ws.LangiumDocumentFactory.fromString(WORLD, URI.parse('memory://w/world.dnd'));
        const scriptDoc = ws.LangiumDocumentFactory.fromString(scriptSource, URI.parse('memory://w/script.dnd'));
        ws.LangiumDocuments.addDocument(worldDoc);
        ws.LangiumDocuments.addDocument(scriptDoc);
        await ws.DocumentBuilder.build([worldDoc, scriptDoc], { validation: true });
        const errors = errorsOf(scriptDoc);
        await ws.LangiumDocuments.deleteDocument(worldDoc.uri);
        await ws.LangiumDocuments.deleteDocument(scriptDoc.uri);
        return { errors, model: scriptDoc.parseResult.value as Model };
    }

    test('the loaded world\'s variable links', async () => {
        const { errors, model } = await buildScript(`
            reference world "MyWorld"
            print world . asd
            set world . asd = 9
        `);
        expect(errors).toEqual([]);

        const print = model.World.script!.code[0] as PrintStatement;
        const chain = unwrapExpression(print.value) as RefChain;
        const tail = chain.rest[chain.rest.length - 1] as VariableRefItem;
        expect(tail.val.val.ref?.target).toBe('asd');
    });

    test('an unknown name is a linking error', async () => {
        const { errors } = await buildScript(`
            reference world "MyWorld"
            print world . nope
        `);
        expect(errors.length).toBeGreaterThan(0);
    });
});

describe('completion after `world .`', () => {

    async function labelsAt(text: string): Promise<string[]> {
        const offset = text.indexOf('<|>');
        const document = await parse(text.replace('<|>', ''), { validation: false });
        const td = document.textDocument;
        const list = await services.lsp.CompletionProvider!.getCompletion(document, {
            textDocument: { uri: td.uri },
            position: td.positionAt(offset),
        });
        return (list?.items ?? []).map(i => i.label);
    }

    const WORLD = `world "W"\nlet asd = 5\nlet other = 1\nlocation "L"\n    let inner = 1\nfunction f\n    print world . `;

    test('offers the world\'s variables next to the collection fields', async () => {
        const labels = await labelsAt(`${WORLD}<|>`);
        expect(labels).toEqual(expect.arrayContaining(['asd', 'other', 'npcs', 'quests', 'locations']));
    });

    test('does not offer another entity\'s variables', async () => {
        const labels = await labelsAt(`${WORLD}<|>`);
        expect(labels).not.toContain('inner');
    });

    test('filters by what is typed', async () => {
        const labels = await labelsAt(`world "W"\nlet asd = 5\nlet other = 1\nfunction f\n    print world . as<|>`);
        expect(labels).toContain('asd');
        expect(labels).not.toContain('other');
    });
});
