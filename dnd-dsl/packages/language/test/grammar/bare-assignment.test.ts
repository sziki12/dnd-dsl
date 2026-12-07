import { describe, expect, test } from "vitest";
import { AstUtils, EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { isSetStatement, type Model, type SetStatement } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

const WORLD = `
world "W"
npc "Named NPC"
    let asd = 1
`;

async function build(events: string) {
    const services = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(services.shared);
    const document = await parseHelper<Model>(services.DndDsl)(`${WORLD}\nevent "E"\n${events}\n`, { validation: true });
    const errors = [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
    const sets = [...AstUtils.streamAllContents(document.parseResult.value)].filter(isSetStatement) as SetStatement[];
    return { errors, sets };
}

describe("assignment without the set keyword", () => {
    test("a bare local variable assignment is a SetStatement", async () => {
        const { errors, sets } = await build(`    let x = 1\n    x = 5`);
        expect(errors).toEqual([]);
        expect(sets).toHaveLength(1);
        expect(sets[0].target.$type).toBe("RefChain");
    });

    test("the explicit set form parses to the same node type", async () => {
        const { errors, sets } = await build(`    let x = 1\n    set x = 5\n    set x to 6`);
        expect(errors).toEqual([]);
        expect(sets).toHaveLength(2);
    });

    test("a dotted target through an entity alias parses and links", async () => {
        const { errors, sets } = await build(`    let named = npc "Named NPC"\n    named.asd = 10`);
        expect(errors).toEqual([]);
        expect(sets).toHaveLength(1);
        expect(sets[0].target.rest[0].val.val.ref?.name).toBeUndefined();
        expect(sets[0].target.rest[0].val.val.ref?.target).toBe("asd");
    });

    test("an entity-led chain still needs set", async () => {
        expect((await build(`    set npc "Named NPC".asd = 7`)).errors).toEqual([]);
        expect((await build(`    npc "Named NPC".asd = 7`)).errors.length).toBeGreaterThan(0);
    });

    test("a statement block does not swallow the declaration after it", async () => {
        const { errors } = await build(`    print npc "Named NPC".asd\nevent "F"\n    print 1`);
        expect(errors).toEqual([]);
    });

    test("the bare form only takes =, not to", async () => {
        const { errors } = await build(`    let x = 1\n    x to 5`);
        expect(errors.length).toBeGreaterThan(0);
    });
});
