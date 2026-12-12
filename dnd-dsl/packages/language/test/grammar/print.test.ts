import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model, PrintStatement } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    parse = parseHelper<Model>(createDndDslServices(EmptyFileSystem).DndDsl);
});

describe('PrintStatement grammar', () => {

    test('print takes an expression', async () => {
        const doc = await parse(`world "T"\nfunction f\nprint 1 + 2`, { validation: true });
        expect((doc.diagnostics ?? []).filter(d => d.severity === 1)).toHaveLength(0);
        const stmt = doc.parseResult.value.World.functions[0].codeBlock!.code[0] as PrintStatement;
        expect(stmt.$type).toBe('PrintStatement');
        expect(stmt.value.$type).toBeDefined();
    });

    test('print works in a reference-world script body', async () => {
        const doc = await parse(`reference world "T"\nprint "hello"\nprint 42\nreturn 1`, { validation: false });
        expect(doc.parseResult.parserErrors.map(e => e.message)).toEqual([]);
        const types = doc.parseResult.value.World.script!.code.map(c => c.$type);
        expect(types).toEqual(['PrintStatement', 'PrintStatement', 'ReturnStatement']);
    });

    test('print works inside a conditional branch', async () => {
        const doc = await parse(
            `world "T"\nfunction f\nwhen 1 == 1 do\n  print "yes"\notherwise do\n  print "no"\nend`,
            { validation: true },
        );
        expect((doc.diagnostics ?? []).filter(d => d.severity === 1)).toHaveLength(0);
    });

});
