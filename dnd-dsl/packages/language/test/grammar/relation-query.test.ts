import { describe, expect, test } from "vitest";
import { AstUtils, EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { isRelationRefItem, type FactionRefItem, type Model, type NpcRefItem, type RefChain, type RelationRefItem } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

const WORLD = `
world "W"
faction "Guards"
faction "Thieves"
npc "Ann"
    "Member of" faction "Guards"
        let Standing = 2
npc "Bob"
`;

/** Fresh services per call, so no document from an earlier test is in the index. */
async function build(events: string) {
    const services = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(services.shared);
    const document = await parseHelper<Model>(services.DndDsl)(`${WORLD}\nevent "E"\n${events}\n`, { validation: true });
    const errors = [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
    const heads = [...AstUtils.streamAllContents(document.parseResult.value)].filter(isRelationRefItem) as RelationRefItem[];
    return { model: document.parseResult.value, errors, heads };
}

const ANN = `relation npc "Ann" "Member of" faction "Guards"`;

describe("the relation query head", () => {
    test("a bare query parses and links its subject, type and target", async () => {
        const { errors, heads, model } = await build(`    print ${ANN}`);
        expect(errors).toEqual([]);
        expect(heads).toHaveLength(1);
        expect((heads[0].subject as NpcRefItem).val.val.ref).toBe(model.World.npcs[0]);
        expect(heads[0].predicate.ref?.name).toBe("Member of");
        expect((heads[0].target as FactionRefItem).val.val.ref).toBe(model.World.factions[0]);
    });

    test("a '. Var' tail links to the fact's own variable", async () => {
        const { errors, heads, model } = await build(`    print ${ANN} . Standing`);
        expect(errors).toEqual([]);
        const chain = heads[0].$container as RefChain;
        expect(chain.rest[0].val.val.ref).toBe(model.World.npcs[0].relations[0].variables[0]);
    });

    test("a query on a fact that is not written is not an error", async () => {
        const { errors } = await build(`    print relation npc "Bob" "Member of" faction "Thieves"`);
        expect(errors).toEqual([]);
    });

    test("a variable the fact does not have is a linking error", async () => {
        const { errors } = await build(`    print ${ANN} . Nothing`);
        expect(errors.some(m => m.includes("Could not resolve reference") && m.includes("Nothing"))).toBe(true);
    });

    test("a variable of a fact that is not written does not link", async () => {
        const { errors } = await build(`    print relation npc "Bob" "Member of" faction "Guards" . Standing`);
        expect(errors.some(m => m.includes("Could not resolve reference") && m.includes("Standing"))).toBe(true);
    });

    test("a typo in the type name is a linking error", async () => {
        const { errors } = await build(`    print relation npc "Ann" "Memeber of" faction "Guards"`);
        expect(errors.some(m => m.includes("Could not resolve reference"))).toBe(true);
    });

    test("a subject kind the type cannot start from is an error", async () => {
        const { errors } = await build(`    print relation faction "Guards" "Member of" faction "Thieves"`);
        expect(errors.some(m => m.includes("'Member of' cannot start from a faction") && m.includes("npc"))).toBe(true);
    });

    test("a target kind the type cannot point at is an error", async () => {
        const { errors } = await build(`    print relation npc "Ann" "Member of" npc "Bob"`);
        expect(errors.some(m => m.includes("'Member of' cannot point at a npc") && m.includes("faction"))).toBe(true);
    });

    test("it works as a condition", async () => {
        const { errors } = await build(`    when ${ANN} do\n        print 1\n    end`);
        expect(errors).toEqual([]);
    });
});
