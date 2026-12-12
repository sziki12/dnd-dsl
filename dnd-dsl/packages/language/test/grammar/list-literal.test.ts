import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { ForStatement, ListLiteral, Model, VariableDeclaration } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    parse = parseHelper<Model>(createDndDslServices(EmptyFileSystem).DndDsl);
});

function errors(diagnostics: { severity?: number; message: string }[] | undefined) {
    return (diagnostics ?? []).filter(d => d.severity === 1);
}

function listOf(decl: VariableDeclaration): ListLiteral {
    return unwrapExpression(decl.value) as unknown as ListLiteral;
}

describe('ListLiteral grammar', () => {

    test('a list literal parses on a world variable', async () => {
        const doc = await parse(`world "T"\nlet inv = ["torch", "rope"]`, { validation: true });
        expect(doc.parseResult.parserErrors).toEqual([]);
        const list = listOf(doc.parseResult.value.World.variables[0]);
        expect(list.$type).toBe('ListLiteral');
        expect(list.elements).toHaveLength(2);
    });

    test('empty, nested, mixed-expression and trailing-comma lists', async () => {
        const doc = await parse(
            `world "T"\nlet a = []\nlet b = [[1, 2], [3]]\nlet c = [1 + 2, "x",]`,
            { validation: false },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
        const [a, b, c] = doc.parseResult.value.World.variables.map(listOf);
        expect(a.elements).toHaveLength(0);
        expect(b.elements).toHaveLength(2);
        expect(c.elements).toHaveLength(2);
    });

    test('a list variable next to location exits that carry identifier tags still parses (the `[` overlap)', async () => {
        const doc = await parse(
            `world "T"
             location "Keep"
                 exit "gate" to "Village" ["locked"] ["dc" : 12]
                 let inv = ["torch"]
             location "Village"`,
            { validation: true },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
        expect(errors(doc.diagnostics)).toHaveLength(0);
        const keep = doc.parseResult.value.World.locations[0];
        expect(keep.exits[0].identifiers).toHaveLength(2);
        expect(listOf(keep.variables[0]).elements).toHaveLength(1);
    });

    test('an exit identifier value may itself be a list', async () => {
        const doc = await parse(
            `world "T"\nlocation "A"\n  exit "x" to "B" ["keys" : ["red", "blue"]]\nlocation "B"`,
            { validation: false },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
    });

    test('a state-element list annotation parses with isList', async () => {
        const doc = await parse(
            `world "T"\nstate Disposition { Hostile, Neutral }\nlet moods: Disposition[] = [Disposition::Hostile]\nlet mood: Disposition = Disposition::Neutral`,
            { validation: false },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
        const [moods, mood] = doc.parseResult.value.World.variables;
        expect(moods.isList).toBe(true);
        expect(moods.stateType?.ref?.name).toBe('Disposition');
        expect(mood.isList).toBeFalsy();
    });

    test('lists work in a reference-world script body and as call arguments', async () => {
        const doc = await parse(
            `reference world "T"\nlet inv = ["a"]\ncall predefined append with inv, "b"\nprint call predefined length with inv`,
            { validation: false },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
    });

});

describe('ForStatement grammar - the source', () => {

    const FIXTURE = `
        world "T"
        npc "Aria"
            let inventory = ["torch"]
        npc "Bram"
            let inventory = []
    `;

    test('a collection source parses as a RefChain naming its field', async () => {
        const doc = await parse(`${FIXTURE}\nfunction f\nfor n in world . npcs do\n  print n\nend`, { validation: true });
        expect(doc.parseResult.parserErrors).toEqual([]);
        const stmt = doc.parseResult.value.World.functions[0].codeBlock!.code[0] as ForStatement;
        expect(stmt.source?.field).toBe('npcs');
    });

    test('a member chain to a list variable parses as a RefChain source', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor item in npc "Aria" . inventory do\n  print item\nend`,
            { validation: true },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
        expect(errors(doc.diagnostics)).toHaveLength(0);
        const stmt = doc.parseResult.value.World.functions[0].codeBlock!.code[0] as ForStatement;
        expect(stmt.source?.$type).toBe('RefChain');
    });

    test('a bare local list variable parses as a RefChain source', async () => {
        const doc = await parse(
            `world "T"\nfunction f\nlet inv = ["a", "b"]\nfor item in inv do\n  print item\nend`,
            { validation: true },
        );
        expect(doc.parseResult.parserErrors).toEqual([]);
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

});
