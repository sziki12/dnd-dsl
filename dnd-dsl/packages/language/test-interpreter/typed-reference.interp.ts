import { describe, expect, test } from "vitest";
import { interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    npc "Ann"
        let Gold = 1
        let Bag = object
            let Coins = 3
        end

    npc "Bob"
        let Gold = 20

    quest "Q"
        objective "O"

    function pay
        param who: npc
        set who . Gold = who . Gold + 5

    event "Write"
        let n: npc = npc "Ann"
        n . Gold = 10
        n . Bag . Coins = 4
        print n . Gold
        print n . Bag . Coins
        print npc "Ann" . Gold

    event "Live"
        let n: npc = npc "Ann"
        set npc "Ann" . Gold = 7
        print n . Gold
        print n

    event "Repoint"
        let n: npc = npc "Ann"
        set n = npc "Bob"
        print n . Gold
        print n

    event "Param"
        call pay with npc "Bob"
        let n: npc = npc "Ann"
        call pay with n
        print npc "Bob" . Gold
        print npc "Ann" . Gold

    event "Loop"
        for x in world . npcs do
            let n: npc = x
            print n . Gold
        end

    function keep
        param x
        let n: npc = x

    event "FromCopy"
        let a = npc "Ann"
        let n: npc = a

    event "FromValue"
        call keep with 5
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string) {
    const { model, worldState } = await loadWorld(WORLD);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return ctx;
}

describe("a variable typed with an entity kind holds a reference", () => {
    test("writes go through it, nested members included", async () => {
        expect(printed(await run("Write"))).toEqual([10, 4, 10]);
    });

    test("reads see later changes, and a bare read is the entity's value", async () => {
        const out = printed(await run("Live"));
        expect(out[0]).toBe(7);
        expect(out[1]).toMatchObject({ name: "Ann", Gold: 7 });
    });

    test("`set` re-points it", async () => {
        const ctx = await run("Repoint");
        expect(printed(ctx)).toEqual([20, { name: "Bob", Gold: 20 }]);
        expect(ctx.pendingOverlayWrites).toEqual([]);
    });

    test("a typed parameter writes to the entity passed in", async () => {
        expect(printed(await run("Param"))).toEqual([25, 6]);
    });

    test("a loop variable can be kept as a reference", async () => {
        expect(printed(await run("Loop"))).toEqual([1, 20]);
    });

    test("a copy or a value that only shows up at run time is refused", async () => {
        await expect(run("FromCopy")).rejects.toThrow(/'a' holds a value/);
        await expect(run("FromValue")).rejects.toThrow(/'x' holds a value/);
    });
});
