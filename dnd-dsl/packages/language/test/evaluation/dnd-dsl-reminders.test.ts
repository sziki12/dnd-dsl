import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model, RemindStatement } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { computeRemindBodyLocator, resolveRemindBodyLocator } from "../../src/evaluation/dnd-dsl-reminders.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

async function parseModel(input: string): Promise<Model> {
    const document = await parse(input, { validation: true });
    const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
    if (errors.length > 0) throw new Error('Unexpected validation errors: ' + errors.map(e => e.message).join(', '));
    return document.parseResult.value;
}

const FIXTURE = `
    world "Test"

    function first
    remind "A" after 1 round
        do let x = 1 end
    remind "B" after 2 rounds
        do let y = 2 end

    function second
    when true
    do
        remind "C" after 1 hour
            do let z = 3 end
    end
    remind "D" after 1 day
`;

describe('computeRemindBodyLocator / resolveRemindBodyLocator', () => {

    test('locates a reminder among several in the same function', async () => {
        const model = await parseModel(FIXTURE);
        const first = model.World.functions.find(f => f.name === 'first')!;
        const stmtA = first.codeBlock!.code[0] as RemindStatement;
        const stmtB = first.codeBlock!.code[1] as RemindStatement;

        const locatorA = computeRemindBodyLocator(stmtA);
        const locatorB = computeRemindBodyLocator(stmtB);
        expect(locatorA).toEqual({ ownerKind: 'function', ownerName: 'first', index: 0 });
        expect(locatorB).toEqual({ ownerKind: 'function', ownerName: 'first', index: 1 });

        expect(resolveRemindBodyLocator(model, locatorA!)).toBe(stmtA.body);
        expect(resolveRemindBodyLocator(model, locatorB!)).toBe(stmtB.body);
    });

    test('finds a reminder nested inside a when block, before one after it', async () => {
        const model = await parseModel(FIXTURE);
        const second = model.World.functions.find(f => f.name === 'second')!;
        const conditional = second.codeBlock!.code[0] as any;
        const stmtC = conditional.body[0].code[0] as RemindStatement;
        const stmtD = second.codeBlock!.code[1] as RemindStatement;

        const locatorC = computeRemindBodyLocator(stmtC);
        const locatorD = computeRemindBodyLocator(stmtD);
        expect(locatorC).toEqual({ ownerKind: 'function', ownerName: 'second', index: 0 });
        expect(locatorD?.index).toBe(1);

        expect(resolveRemindBodyLocator(model, locatorC!)).toBe(stmtC.body);
        expect(resolveRemindBodyLocator(model, locatorD!)).toBe(stmtD.body);
    });

    test('a reminder with no effect body still computes a locator', async () => {
        const model = await parseModel(FIXTURE);
        const second = model.World.functions.find(f => f.name === 'second')!;
        const stmtD = second.codeBlock!.code[1] as RemindStatement;
        expect(stmtD.body).toBeUndefined();
        expect(resolveRemindBodyLocator(model, computeRemindBodyLocator(stmtD)!)).toBeUndefined();
    });

});
