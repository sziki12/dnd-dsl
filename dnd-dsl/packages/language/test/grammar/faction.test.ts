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

describe('Faction grammar', () => {

    test('parses a faction with description, variables and a handler', async () => {
        const document = await parse(`
            world "Test"
            faction "Guards"
                description "The town watch"
                let Reputation = 0
                on change this.Reputation do
                    set this.Reputation = this.Reputation
                end
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
        const faction = document.parseResult.value.World.factions[0];
        expect(faction.name).toBe('Guards');
        expect(faction.description).toBe('The town watch');
        expect(faction.variables[0].target).toBe('Reputation');
        expect(faction.onBlocks).toHaveLength(1);
    });

    test('duplicate faction name is a diagnostic', async () => {
        const document = await parse(`
            world "Test"
            faction "Guards"
            faction "Guards"
        `, { validation: true });
        expect(errorsOf(document).some(m => m.includes('Duplicate Faction name'))).toBe(true);
    });

    test('a faction and an npc may share a name', async () => {
        const document = await parse(`
            world "Test"
            faction "Guards"
            npc "Guards"
        `, { validation: true });
        expect(errorsOf(document)).toEqual([]);
    });
});

describe('faction references', () => {

    test('members link, in a print, a set and a computed value using `this`', async () => {
        const document = await parse(`
            world "Test"
            faction "Guards"
                let Reputation = 1
                let computed Double = this.Reputation * 2
            function f
                print faction "Guards" . Reputation
                set faction "Guards" . Reputation = 5
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test('an unknown member or faction is a linking error', async () => {
        const member = await parse(`
            world "Test"
            faction "Guards"
            function f
                print faction "Guards" . nope
        `, { validation: true });
        expect(errorsOf(member).length).toBeGreaterThan(0);

        const faction = await parse(`
            world "Test"
            function f
                print faction "Nobody" . Reputation
        `, { validation: true });
        expect(errorsOf(faction).length).toBeGreaterThan(0);
    });

    test('an on change handler can watch a faction variable from elsewhere', async () => {
        const document = await parse(`
            world "Test"
            location "Town"
                let Alarm = 0
                on change faction "Guards" . Reputation do
                    set this.Alarm = 1
                end
            faction "Guards"
                let Reputation = 0
        `, { validation: true });
        expect(errorsOf(document)).toEqual([]);
    });

    test('`for f in world . factions` and the entity fields link', async () => {
        const document = await parse(`
            world "Test"
            faction "Guards"
                let Reputation = 1
            faction "Thieves"
                let Reputation = 2
            function f
                for each in world . factions do
                    print each . Reputation
                end
                print faction "Guards" . name
                print faction "Guards" . description
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test('a field that factions do not have is still an error', async () => {
        const document = await parse(`
            world "Test"
            faction "Guards"
            function f
                for each in faction "Guards" . quests do
                    print each
                end
        `, { validation: true });
        expect(errorsOf(document).length).toBeGreaterThan(0);
    });
});

describe('faction completion', () => {

    test('after `faction "` the faction names are offered', async () => {
        const labels = await labelsAt(`world "T"\nfaction "Guards"\nfaction "Thieves"\nnpc "Ann"\nfunction f\n    print faction "<|>`);
        expect(labels).toEqual(expect.arrayContaining(['Guards', 'Thieves']));
        expect(labels).not.toContain('Ann');
    });

    test('after `faction "Guards" .` its variables and fields are offered', async () => {
        const labels = await labelsAt(`world "T"\nfaction "Guards"\n    let Reputation = 0\nfunction f\n    print faction "Guards" . <|>`);
        expect(labels).toEqual(expect.arrayContaining(['Reputation', 'variables', 'name', 'description']));
    });

    test('after `world .` the `factions` field is offered', async () => {
        const labels = await labelsAt(`world "T"\nfunction f\n    print world . <|>`);
        expect(labels).toContain('factions');
    });
});
