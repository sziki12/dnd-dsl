import { describe, expect, test } from "vitest";
import { interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    npc "Named NPC"
        let asd = 1

    event "Alias"
        let namedNpc = npc "Named NPC"
        namedNpc.asd = 10

    event "AliasCopy"
        let namedNpc = npc "Named NPC"
        set npc "Named NPC".asd = 7
        print namedNpc.asd
        print npc "Named NPC".asd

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
    test("through an entity alias it is refused, because the alias holds a copy", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = newCtx(model, worldState);
        expect(() => interpreter.triggerEventByName(model, "Alias", ctx)).toThrow(/holds a copy/);
        expect(ctx.pendingOverlayWrites ?? []).toEqual([]);
    });

    test("an entity alias reads the values the entity had when it was copied", async () => {
        expect(printed(await run("AliasCopy"))).toEqual([1, 7]);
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
