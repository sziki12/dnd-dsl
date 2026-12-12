import { describe, expect, test } from "vitest";
import { AstUtils, EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { isRelationRefItem, type Model, type RelationRefItem } from "../../src/generated/ast.js";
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

async function build(events: string) {
    const services = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(services.shared);
    const document = await parseHelper<Model>(services.DndDsl)(`${WORLD}\nevent "E"\n${events}\n`, { validation: true });
    const errors = [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
    const heads = [...AstUtils.streamAllContents(document.parseResult.value)].filter(isRelationRefItem) as RelationRefItem[];
    return { errors, heads };
}

describe("relation query ends", () => {
    test("an open subject parses between the kind and the type", async () => {
        const { errors, heads } = await build(`    for n in relation npc "Member of" faction "Guards" do\n        print n\n    end`);
        expect(errors).toEqual([]);
        expect(heads[0].subject.$type).toBe("RelationAnyEnd");
        expect(heads[0].target.$type).toBe("FactionRefItem");
        expect(heads[0].predicate.ref?.name).toBe("Member of");
    });

    test("an open target parses at the end of the query", async () => {
        const { errors, heads } = await build(`    for f in relation npc "Ann" "Member of" faction do\n        print f\n    end`);
        expect(errors).toEqual([]);
        expect(heads[0].subject.$type).toBe("NpcRefItem");
        expect(heads[0].target.$type).toBe("RelationAnyEnd");
    });

    test("a loop variable can stand for either end", async () => {
        const { errors, heads } = await build(`    for n in world . npcs do\n        print relation npc n "Member of" faction "Guards" . Standing\n    end`);
        expect(errors).toEqual([]);
        expect(heads[0].subject.$type).toBe("RelationVarEnd");
    });

    test("a query with both ends named still parses as before", async () => {
        const { errors, heads } = await build(`    print relation npc "Ann" "Member of" faction "Guards"`);
        expect(errors).toEqual([]);
        expect(heads[0].subject.$type).toBe("NpcRefItem");
        expect(heads[0].target.$type).toBe("FactionRefItem");
    });

    test("an open end outside a for is rejected", async () => {
        const { errors } = await build(`    print relation npc "Member of" faction "Guards"`);
        expect(errors.join("|")).toMatch(/only be the source of a 'for/);
    });

    test("both ends open is rejected", async () => {
        const { errors } = await build(`    for n in relation npc "Member of" faction do\n        print n\n    end`);
        expect(errors.join("|")).toMatch(/Name at least one end/);
    });

    test("a for over a closed query is rejected", async () => {
        const { errors } = await build(`    for n in relation npc "Ann" "Member of" faction "Guards" do\n        print n\n    end`);
        expect(errors.join("|")).toMatch(/one end left open/);
    });

    test("an open end cannot be followed by a member", async () => {
        const { errors } = await build(`    for n in relation npc "Member of" faction "Guards" . Standing do\n        print n\n    end`);
        expect(errors.length).toBeGreaterThan(0);
    });

    test("a loop variable of the wrong kind is rejected", async () => {
        const { errors } = await build(`    for f in relation npc "Ann" "Member of" faction do\n        print relation npc f "Member of" faction "Guards"\n    end`);
        expect(errors.join("|")).toMatch(/holds a faction, not a npc/);
    });

    test("a type that cannot join the kinds is still rejected for an open end", async () => {
        const { errors } = await build(`    for f in relation faction "Guards" "Member of" faction do\n        print f\n    end`);
        expect(errors.join("|")).toMatch(/cannot start from a faction/);
    });

    test("a loop variable over a relation can read its entity's name and fields", async () => {
        const { errors } = await build(`    for n in relation npc "Member of" faction "Guards"\n    do\n        print n.name\n    end`);
        expect(errors).toEqual([]);
        const factions = await build(`    for f in relation npc "Ann" "Member of" faction do\n        print f.name\n    end`);
        expect(factions.errors).toEqual([]);
    });

    test("a handler's target cannot name a variable", async () => {
        const text = `
world "W"
let n = npc "Ann"
faction "Guards"
npc "Ann"
    "Member of" faction "Guards"
        let Standing = 2
    on change relation npc n "Member of" faction "Guards" . Standing do
        print 1
    end
`;
        const services = createDndDslServices(EmptyFileSystem);
        await registerBuiltinDocument(services.shared);
        const document = await parseHelper<Model>(services.DndDsl)(text, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);
        expect(errors.join("|")).toMatch(/fixed when the world is parsed/);
    });
});
