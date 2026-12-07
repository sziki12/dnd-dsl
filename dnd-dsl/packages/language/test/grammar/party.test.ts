import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

const errorsOf = (document: { diagnostics?: { severity?: number; message: string }[] }) =>
    (document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);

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

describe('Party grammar', () => {

    test('parses a party with description, variables and a handler', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
                description "The adventurers"
                let Gold = 100
                on change this.Gold do
                    set this.Gold = this.Gold
                end
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
        const party = document.parseResult.value.World.parties[0];
        expect(party.name).toBe('Heroes');
        expect(party.description).toBe('The adventurers');
        expect(party.variables[0].target).toBe('Gold');
        expect(party.onBlocks).toHaveLength(1);
    });

    test('duplicate party name is a diagnostic', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
            party "Heroes"
        `, { validation: true });
        expect(errorsOf(document).some(m => m.includes('Duplicate Party name'))).toBe(true);
    });

    test('a party, a faction and an npc may share a name', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
            faction "Heroes"
            npc "Heroes"
        `, { validation: true });
        expect(errorsOf(document)).toEqual([]);
    });
});

describe('party references', () => {

    test('members link, in a print, a set and a computed value using `this`', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
                let Gold = 1
                let computed Double = this.Gold * 2
            function f
                print party "Heroes" . Gold
                set party "Heroes" . Gold = 5
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test('the reference keeps the written name and links to the party', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
            function f
                print party "Heroes"
        `, { validation: true });
        const print = document.parseResult.value.World.functions[0].codeBlock!.code[0] as any;
        const head = print.value.exp.exp.exp.exp.first;
        expect(head.$type).toBe('PartyRefItem');
        expect(head.val.val.$refText).toBe('Heroes');
        expect(head.val.val.ref).toBe(document.parseResult.value.World.parties[0]);
    });

    test('an unknown member or party is a linking error', async () => {
        const member = await parse(`
            world "Test"
            party "Heroes"
            function f
                print party "Heroes" . nope
        `, { validation: true });
        expect(errorsOf(member).length).toBeGreaterThan(0);

        const party = await parse(`
            world "Test"
            function f
                print party "Nobody" . Gold
        `, { validation: true });
        expect(errorsOf(party).length).toBeGreaterThan(0);
    });

    test('an alias of a party links its members', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
                let Gold = 1
            function f
                let p = party "Heroes"
                print p . Gold
        `, { validation: true });
        expect(errorsOf(document)).toEqual([]);
    });

    test('an on change handler can watch a party variable from elsewhere', async () => {
        const document = await parse(`
            world "Test"
            location "Town"
                let Alarm = 0
                on change party "Heroes" . Gold do
                    set this.Alarm = 1
                end
            party "Heroes"
                let Gold = 0
        `, { validation: true });
        expect(errorsOf(document)).toEqual([]);
    });

    test('`for p in world . parties` and the entity fields link', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
                let Gold = 1
            party "Rogues"
                let Gold = 2
            function f
                for each in world . parties do
                    print each . Gold
                end
                print party "Heroes" . name
                print party "Heroes" . description
                print world . parties["Rogues"] . Gold
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test('a field that parties do not have is still an error', async () => {
        const document = await parse(`
            world "Test"
            party "Heroes"
            function f
                for each in party "Heroes" . quests do
                    print each
                end
        `, { validation: true });
        expect(errorsOf(document).length).toBeGreaterThan(0);
    });
});

describe('party completion', () => {

    test('after `party "` the party names are offered', async () => {
        const labels = await labelsAt(`world "T"\nparty "Heroes"\nparty "Rogues"\nnpc "Ann"\nfunction f\n    print party "<|>`);
        expect(labels).toEqual(expect.arrayContaining(['Heroes', 'Rogues']));
        expect(labels).not.toContain('Ann');
    });

    test('after `party "Heroes" .` its variables and fields are offered', async () => {
        const labels = await labelsAt(`world "T"\nparty "Heroes"\n    let Gold = 0\nfunction f\n    print party "Heroes" . <|>`);
        expect(labels).toEqual(expect.arrayContaining(['Gold', 'variables', 'name', 'description']));
    });

    test('after `world .` the `parties` field is offered', async () => {
        const labels = await labelsAt(`world "T"\nfunction f\n    print world . <|>`);
        expect(labels).toContain('parties');
    });
});
