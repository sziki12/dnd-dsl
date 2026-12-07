import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    parse = parseHelper<Model>(createDndDslServices(EmptyFileSystem).DndDsl);
});

async function messages(source: string, severity: 1 | 2) {
    const doc = await parse(source, { validation: true });
    expect(doc.parseResult.parserErrors).toEqual([]);
    return (doc.diagnostics ?? []).filter(d => d.severity === severity).map(d => d.message);
}

const STATES = `world "T"\nstate Disposition { Hostile, Neutral }\nstate Alarm { Green, Red }\n`;

describe('list literal validation', () => {

    test('a list of one kind is fine', async () => {
        expect(await messages(`world "T"\nlet a = [1, 2, 3]\nlet b = ["x"]\nlet c = []`, 2)).toEqual([]);
    });

    test('a list that mixes literal kinds warns', async () => {
        const found = await messages(`world "T"\nlet a = [1, "two"]`, 2);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatch(/mixes numbers, strings/);
    });

    test('computed elements are never flagged', async () => {
        expect(await messages(`world "T"\nlet n = 1\nlet a = [1, n, 2 + 3]`, 2)).toEqual([]);
    });

});

describe('state list declarations', () => {

    test('a matching state list is fine', async () => {
        const src = `${STATES}let moods: Disposition[] = [Disposition::Hostile, Disposition::Neutral]`;
        expect(await messages(src, 1)).toEqual([]);
        expect(await messages(src, 2)).toEqual([]);
    });

    test('an element of another state is an error', async () => {
        const found = await messages(`${STATES}let moods: Disposition[] = [Disposition::Hostile, Alarm::Red]`, 1);
        expect(found).toEqual(['Value of state Alarm in a Disposition[] list.']);
    });

    test('a number in a state list is an error', async () => {
        const found = await messages(`${STATES}let moods: Disposition[] = [1]`, 1);
        expect(found).toEqual(['A Disposition[] list can only hold Disposition values.']);
    });

    test('an unknown string element warns like the scalar form', async () => {
        const found = await messages(`${STATES}let moods: Disposition[] = ["Angry"]`, 2);
        expect(found[0]).toMatch(/"Angry" is not a value of state Disposition/);
    });

    test('a scalar value for a list declaration is an error, and vice versa', async () => {
        expect(await messages(`${STATES}let moods: Disposition[] = Disposition::Hostile`, 1))
            .toEqual(['A Disposition[] variable needs a list, e.g. [Disposition::<value>].']);
        expect(await messages(`${STATES}let mood: Disposition = [Disposition::Hostile]`, 1))
            .toEqual(['A list was assigned to a variable declared as Disposition; declare it as Disposition[].']);
    });

});

describe('predefined call validation', () => {

    test('an unknown predefined function is an error listing what exists', async () => {
        const found = await messages(`reference world "T"\nlet n = call predefined nope with 1`, 1);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatch(/Unknown predefined function 'nope'. Available: .*append/);
    });

    test('too few and too many arguments are errors; an optional one may be omitted', async () => {
        expect(await messages(`reference world "T"\nlet n = call predefined append with 1`, 1))
            .toEqual(["'append' takes 2 argument(s) (list, item), got 1."]);
        expect(await messages(`reference world "T"\nlet n = call predefined length with [1], 2`, 1))
            .toEqual(["'length' takes 1 argument(s) (list), got 2."]);
        expect(await messages(`reference world "T"\nlet a = call predefined join with ["x"]\nlet b = call predefined join with ["x"], "-"`, 1))
            .toEqual([]);
    });

    test('a write-back function as a statement needs a variable as its first argument', async () => {
        expect(await messages(`reference world "T"\nlet inv = ["a"]\ncall predefined append with inv, "b"`, 1)).toEqual([]);
        const found = await messages(`reference world "T"\ncall predefined append with ["a"], "b"`, 1);
        expect(found).toEqual(["'append' as a statement stores its result into its first argument, which must be a variable."]);
    });

    test('a member chain to a variable is a valid write-back target; a bare entity is not', async () => {
        const world = `world "T"\nnpc "A"\n  let inventory = []\n`;
        expect(await messages(`${world}function f\ncall predefined append with npc "A" . inventory, "x"`, 1)).toEqual([]);
        expect(await messages(`${world}function f\ncall predefined append with npc "A", "x"`, 1)).toHaveLength(1);
    });

    test('a write-back function used in an expression is pure and needs no target', async () => {
        expect(await messages(`reference world "T"\nlet inv = call predefined append with ["a"], "b"`, 1)).toEqual([]);
    });

    test('a read-only function as a statement warns that its result is discarded', async () => {
        const found = await messages(`reference world "T"\nlet inv = ["a"]\ncall predefined length with inv`, 2);
        expect(found).toEqual(["The result of 'length' is discarded; use it in an expression."]);
    });

});

describe('for-loop array source validation', () => {

    test('a variable or member chain to a variable is a valid source', async () => {
        const src = `world "T"\nnpc "A"\n  let items = []\nfunction f\n  let local = [1]\n  for i in local do\n    print i\n  end\n  for j in npc "A" . items do\n    print j\n  end`;
        expect(await messages(src, 1)).toEqual([]);
    });

    test('a bare entity is not a list source', async () => {
        const world = `world "T"\nnpc "A"\n`;
        expect(await messages(`${world}function f\nfor i in npc "A" do\n  print i\nend`, 1))
            .toEqual([`A 'for ... in' source must be a variable holding a list (npc "X" . items) or a collection such as 'world . npcs'.`]);
    });

});
