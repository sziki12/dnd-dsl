import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { IntToBoolExpression, Model, ReturnStatement } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

async function chainFrom(src: string): Promise<IntToBoolExpression> {
    const document = await parse(src, { validation: true });
    expect(document.parseResult.parserErrors).toHaveLength(0);
    const ret = document.parseResult.value.World.functions[0].codeBlock!.code[0] as ReturnStatement;
    return unwrapExpression(ret.returnValue as any) as unknown as IntToBoolExpression;
}

describe('is / is not operator', () => {

    test('is parses as an IntToBoolExpression', async () => {
        const node = await chainFrom(`world "T" function f return "Hostile" is "Hostile"`);
        expect(node.$type).toBe('IntToBoolExpression');
        expect(node.operator).toBe('is');
        expect(node.negated).toBeFalsy();
    });

    test('is not sets negated', async () => {
        const node = await chainFrom(`world "T" function f return "Hostile" is not "Neutral"`);
        expect(node.operator).toBe('is');
        expect(node.negated).toBe(true);
    });

});
