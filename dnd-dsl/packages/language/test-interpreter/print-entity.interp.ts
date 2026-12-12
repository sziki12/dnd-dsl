import { describe, expect, test } from "vitest";
import { interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    location "Town"
        let Population = 100

    npc "Ann"
        let Rank = 1

    event "Direct"
        print npc "Ann"
        print location "Town"

    event "Loop"
        for n in world . npcs do
            print n
        end

    event "Alias"
        let a = npc "Ann"
        print a

    event "Values"
        print npc "Ann" . Rank
        let a = npc "Ann"
        print a . Rank
        print [1, 2]
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string) {
    const { model, worldState } = await loadWorld(WORLD);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return ctx;
}

describe("printing an entity", () => {
    test("a written entity shows its name first", async () => {
        const out = printed(await run("Direct"));
        expect(out).toEqual([{ name: "Ann", Rank: 1 }, { name: "Town", Population: 100 }]);
        expect(Object.keys(out[0])[0]).toBe("name");
    });

    test("a loop variable shows its entity's name", async () => {
        expect(printed(await run("Loop"))).toEqual([{ name: "Ann", Rank: 1 }]);
    });

    test("a variable holding an entity shows the name too", async () => {
        expect(printed(await run("Alias"))).toEqual([{ name: "Ann", Rank: 1 }]);
    });

    test("a value read off an entity, and other values, are untouched", async () => {
        expect(printed(await run("Values"))).toEqual([1, 1, [1, 2]]);
    });
});
