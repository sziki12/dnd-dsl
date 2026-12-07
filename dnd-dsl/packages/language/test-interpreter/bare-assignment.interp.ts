import { describe, expect, test } from "vitest";
import { interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    npc "Named NPC"
        let asd = 1

    event "Alias"
        let namedNpc = npc "Named NPC"
        namedNpc.asd = 10
        print npc "Named NPC".asd
        print namedNpc.asd

    event "Direct"
        set npc "Named NPC".asd = 7
        print npc "Named NPC".asd

    event "Local"
        let x = 1
        x = 5
        set x = x + 1
        print x
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);
const ASD = [{ kind: "npc", name: "Named NPC" }, { kind: "variable", target: "asd" }];

async function run(name: string) {
    const { model, worldState } = await loadWorld(WORLD);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return ctx;
}

describe("assignment without the set keyword", () => {
    test("through an entity alias it writes the entity's variable and reads back", async () => {
        const ctx = await run("Alias");
        expect(ctx.pendingOverlayWrites).toEqual([{ path: ASD, value: 10 }]);
        expect(printed(ctx)).toEqual([10, 10]);
    });

    test("with set on a direct entity chain it writes the entity's variable", async () => {
        const ctx = await run("Direct");
        expect(ctx.pendingOverlayWrites).toEqual([{ path: ASD, value: 7 }]);
        expect(printed(ctx)).toEqual([7]);
    });

    test("on a local variable it writes the scope and persists nothing", async () => {
        const ctx = await run("Local");
        expect(ctx.pendingOverlayWrites).toEqual([]);
        expect(printed(ctx)).toEqual([6]);
    });
});
