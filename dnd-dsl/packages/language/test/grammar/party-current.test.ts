import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { isBuiltIn } from "../../src/builtin-status.js";
import { CURRENT_PARTY_VARIABLE } from "../../src/evaluation/dnd-dsl-party.js";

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

const PARTIES = `
    party "Heroes"
        let Gold = 100
        let Stats = object
            let Level = 2
        end
    party "Rogues"
        let Gold = 50
        let Loot = 3
`;

describe('the hidden current-party variable', () => {

    test('a world with parties gets $party.current holding the first one', async () => {
        const document = await parse(`world "T"\n${PARTIES}`, { validation: true });
        const decl = document.parseResult.value.World.variables.find(v => v.target === CURRENT_PARTY_VARIABLE)!;
        expect(decl).toBeDefined();
        expect((decl.value as any).val).toBe('Heroes');
        expect(isBuiltIn(decl)).toBe(true);
        expect(errorsOf(document)).toEqual([]);
    });

    test('a world without parties, and a script, get none', async () => {
        const world = await parse(`world "T"\nnpc "Ann"`, { validation: true });
        expect(world.parseResult.value.World.variables).toEqual([]);
        const script = await parse(`reference world "T"\nprint 1`, { validation: false });
        expect(script.parseResult.value.World.variables).toEqual([]);
    });

    test('a variable the author wrote is not taken for it', async () => {
        const document = await parse(`world "T"\nlet Population = 5\n${PARTIES}`, { validation: true });
        const variables = document.parseResult.value.World.variables;
        expect(variables.map(v => v.target)).toEqual(['Population', CURRENT_PARTY_VARIABLE]);
        expect(isBuiltIn(variables[0])).toBe(false);
    });
});

describe('a bare party', () => {

    test('links in a function, an event, a computed value and a quest condition of a world file', async () => {
        const document = await parse(`
            world "T"
            ${PARTIES}
            location "Town"
                let computed Rich = party . Gold > 60
            quest "Pay"
                enabled on party . Gold > 150
                objective "Do it"
            function f
                print party . Gold
                set party . Gold = 5
                print party . Stats . Level
                print party . name
            event "E"
                print party . Loot
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test('a member declared on any party links, a typo does not', async () => {
        const ok = await parse(`world "T"\n${PARTIES}\nfunction f\n    print party . Loot`, { validation: true });
        expect(errorsOf(ok)).toEqual([]);
        const typo = await parse(`world "T"\n${PARTIES}\nfunction f\n    print party . Glod`, { validation: true });
        expect(errorsOf(typo).length).toBeGreaterThan(0);
    });

    test('a bare party followed by a statement keyword is not read as a named party', async () => {
        const document = await parse(`world "T"\n${PARTIES}\nfunction f\n    print party\n    print 1`, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        const call = document.parseResult.value.World.functions[0].codeBlock!.code[0] as any;
        expect(call.value.exp.exp.exp.exp.first.$type).toBe('CurrentPartyRefItem');
    });

    test('a world with no party rejects it; a script is left to the run', async () => {
        // Its own world name: the tests of this file share one workspace, and a world's other pieces are found by name.
        const world = await parse(`world "NoParties"\nfunction f\n    print party . current`, { validation: true });
        expect(errorsOf(world).some(m => m.includes('There is no party'))).toBe(true);
        const script = await parse(`reference world "NoParties"\nprint party . current`, { validation: true });
        expect(errorsOf(script)).toEqual([]);
    });
});

describe('party . current', () => {

    test('is set to a named party, and read and watched like a variable', async () => {
        const document = await parse(`
            world "T"
            ${PARTIES}
            location "Town"
                let Alarm = 0
                on change party . current do
                    set this.Alarm = 1
                end
            function f
                set party . current to party "Rogues"
                print party . current
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        expect(errorsOf(document)).toEqual([]);
    });

    test('cannot be set to anything but a named party', async () => {
        for (const value of ['5', 'party', 'party "Rogues" . Gold', 'world . parties[0]']) {
            const document = await parse(`world "T"\n${PARTIES}\nfunction f\n    set party . current to ${value}`, { validation: true });
            expect(errorsOf(document).some(m => m.includes('party . current'))).toBe(true);
        }
    });

    test('is a name reserved on a party', async () => {
        const document = await parse(`world "T"\nparty "Heroes"\n    let current = 1`, { validation: true });
        expect(errorsOf(document).some(m => m.includes("'current' is reserved"))).toBe(true);
    });
});

describe('watching the current party', () => {

    test("its variables cannot be an on change target; the pointer and a named party can", async () => {
        const watching = (target: string) => parse(`
            world "T"
            ${PARTIES}
            location "Town"
                let Alarm = 0
                on change ${target} do
                    set this.Alarm = 1
                end
        `, { validation: true });

        const bare = await watching('party . Gold');
        expect(errorsOf(bare).some(m => m.includes("cannot watch the current party's variables"))).toBe(true);
        expect(errorsOf(await watching('party . current'))).toEqual([]);
        expect(errorsOf(await watching('party "Heroes" . Gold'))).toEqual([]);
    });
});

describe('completion after a bare party', () => {

    test('offers the variables of every party and `current`', async () => {
        const labels = await labelsAt(`world "T"\n${PARTIES}\nfunction f\n    print party . <|>`);
        expect(labels).toEqual(expect.arrayContaining(['Gold', 'Stats', 'Loot', 'current']));
    });
});
