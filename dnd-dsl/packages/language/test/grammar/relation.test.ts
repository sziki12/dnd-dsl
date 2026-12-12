import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Faction, Model, Npc } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

const GOALS_WORLD = `
world "W"

faction "Guards"
    let Reputation = 0

faction "Thieves"

npc "Ann"
    let Rank = 1
    "Member of" faction "Guards"
        let Standing = 2

npc "Bob"
`;

/** Fresh services per call, so no document from an earlier test is in the index. */
async function build(source: string, withBuiltin = true) {
    const services = createDndDslServices(EmptyFileSystem);
    if (withBuiltin) await registerBuiltinDocument(services.shared);
    const document = await parseHelper<Model>(services.DndDsl)(source, { validation: true });
    const errors = [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
    return { model: document.parseResult.value, errors };
}

describe("relation facts", () => {
    test("the sample world parses and links with no errors", async () => {
        const { errors } = await build(GOALS_WORLD);
        expect(errors).toEqual([]);
    });

    test("a fact's type is the built-in one, with its from and to kinds", async () => {
        const { model } = await build(GOALS_WORLD);
        const fact = (model.World.npcs[0] as Npc).relations[0];
        const type = fact.predicate.ref!;
        expect(type.name).toBe("Member of");
        expect(type.sources).toEqual(["npc"]);
        expect(type.targets).toEqual(["faction"]);
        expect((type.$container as { name: string }).name).toBe("__builtin__");
    });

    test("a fact's target is a literal kind reference that links to the entity", async () => {
        const { model } = await build(GOALS_WORLD);
        const target = (model.World.npcs[0] as Npc).relations[0].target;
        expect(target.$type).toBe("FactionRefItem");
        if (target.$type !== "FactionRefItem") throw new Error("unreachable");
        expect(target.val.val.ref).toBe(model.World.factions[0]);
    });

    test("a variable written before the fact stays on the host, one after it belongs to the fact", async () => {
        const { model } = await build(GOALS_WORLD);
        const ann = model.World.npcs[0] as Npc;
        expect(ann.variables.map(v => v.target)).toEqual(["Rank"]);
        expect(ann.relations).toHaveLength(1);
        expect(ann.relations[0].variables.map(v => v.target)).toEqual(["Standing"]);
    });

    test("an on block after a fact attaches to the fact", async () => {
        const { model, errors } = await build(`
            world "W"
            faction "Guards"
            npc "Ann"
                "Member of" faction "Guards"
                    let Standing = 2
                    on change this.Standing do
                        set this.Standing = 2
                    end
        `);
        expect(errors).toEqual([]);
        const fact = (model.World.npcs[0] as Npc).relations[0];
        expect(fact.onBlocks).toHaveLength(1);
        expect((model.World.npcs[0] as Npc).onBlocks).toHaveLength(0);
    });

    test("several facts on one host stay separate, in order", async () => {
        const { model, errors } = await build(`
            world "W"
            faction "Guards"
            faction "Thieves"
            npc "Ann"
                "Member of" faction "Guards"
                "Member of" faction "Thieves"
        `);
        expect(errors).toEqual([]);
        const targets = (model.World.npcs[0] as Npc).relations.map(f => (f.target as { val: { val: { $refText: string } } }).val.val.$refText);
        expect(targets).toEqual(["Guards", "Thieves"]);
    });

    test("a faction can host facts too", async () => {
        const { model } = await build(`
            world "W"
            faction "Guards"
                "Member of" faction "Guards"
        `);
        expect((model.World.factions[0] as Faction).relations).toHaveLength(1);
    });

    test("a typo in the type name is a linking error", async () => {
        const { errors } = await build(GOALS_WORLD.replace('"Member of"', '"Memeber of"'));
        expect(errors.length).toBeGreaterThan(0);
    });

    test("an unknown target is a linking error", async () => {
        const { errors } = await build(GOALS_WORLD.replace('faction "Guards"\n        let Standing', 'faction "Nobody"\n        let Standing'));
        expect(errors.length).toBeGreaterThan(0);
    });

    test("without the built-in document the type does not link", async () => {
        const { errors } = await build(GOALS_WORLD, false);
        expect(errors.length).toBeGreaterThan(0);
    });

    test("only a literal faction or npc reference is a target", async () => {
        const { errors } = await build(`
            world "W"
            let x = 1
            npc "Ann"
                "Member of" x
        `);
        expect(errors.length).toBeGreaterThan(0);
    });
});
