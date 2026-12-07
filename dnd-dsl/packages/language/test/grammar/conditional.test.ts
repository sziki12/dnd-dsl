import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { ConditionalBlock, Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

async function parseFn(body: string): Promise<{ block: ConditionalBlock; errorCount: number }> {
    const doc = await parse(`world "T"\nfunction f\n${body}`, { validation: true });
    const errorCount = (doc.diagnostics ?? []).filter(d => d.severity === 1).length
        + doc.parseResult.parserErrors.length;
    return { block: doc.parseResult.value.World.functions[0].codeBlock!.code[0] as ConditionalBlock, errorCount };
}

describe('ConditionalBlock grammar', () => {

    test('when ... do ... end has an empty otherwise', async () => {
        const { block, errorCount } = await parseFn(`when 1 == 1 do\n  let a = 1\nend`);
        expect(errorCount).toBe(0);
        expect(block.$type).toBe('ConditionalBlock');
        expect(block.body).toHaveLength(1);
        expect(block.otherwise).toHaveLength(0);
    });

    test('when ... do ... otherwise do ... end parses both branches', async () => {
        const { block, errorCount } = await parseFn(
            `when 2 > 1 do\n  let a = 1\notherwise do\n  let b = 2\nend`,
        );
        expect(errorCount).toBe(0);
        expect(block.body[0].code[0].$type).toBe('VariableDeclaration');
        expect(block.otherwise).toHaveLength(1);
        expect(block.otherwise[0].code[0].$type).toBe('VariableDeclaration');
    });

    test('the otherwise branch may nest another conditional', async () => {
        const { block, errorCount } = await parseFn(
            `when 1 > 2 do\n  let a = 1\notherwise do\n  when 3 > 2 do\n    let b = 2\n  end\nend`,
        );
        expect(errorCount).toBe(0);
        expect(block.otherwise[0].code[0].$type).toBe('ConditionalBlock');
    });

    test('otherwise without a matching when is a parse error', async () => {
        const doc = await parse(`world "T"\nfunction f\notherwise do\n  let a = 1\nend`, { validation: false });
        expect(doc.parseResult.parserErrors.length).toBeGreaterThan(0);
    });

    test('conditionals work in a reference-world script body', async () => {
        const doc = await parse(
            `reference world "T"\nwhen 1 == 1 do\n  let x = 1\notherwise do\n  let y = 2\nend`,
            { validation: false },
        );
        expect(doc.parseResult.parserErrors.map(e => e.message)).toEqual([]);
        const block = doc.parseResult.value.World.script!.code[0] as ConditionalBlock;
        expect(block.otherwise).toHaveLength(1);
    });

});
