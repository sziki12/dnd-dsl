import { describe, expect, test } from "vitest";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { flush, interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    let asd = 5
    let computed Twice = world . asd * 2

    event "ReadWorldVariable"
        print world . asd

    event "WriteThenRead"
        set world . asd = 9
        print world . asd

    event "ReadComputed"
        print world . Twice
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string, worldState?: any, model?: any) {
    const loaded = worldState ? { worldState, model } : await loadWorld(WORLD);
    const ctx = newCtx(loaded.model, loaded.worldState);
    interpreter.triggerEventByName(loaded.model, name, ctx);
    return { ...loaded, ctx };
}

describe("`world . variable` at run time", () => {
    test("reads the world's own variable", async () => {
        const { ctx } = await run("ReadWorldVariable");
        expect(printed(ctx)).toEqual([5]);
    });

    test("a write goes to the world's state path and is read back in the same event", async () => {
        const { ctx } = await run("WriteThenRead");
        expect(ctx.pendingOverlayWrites).toEqual([{ path: [{ kind: "world" }, { kind: "variable", target: "asd" }], value: 9 }]);
        expect(printed(ctx)).toEqual([9]);
    });

    test("after the write is flushed to the served state, a later event and a computed value see it", async () => {
        const { ctx, model, worldState } = await run("WriteThenRead");
        flush(ctx, worldState);
        const later = await run("ReadWorldVariable", worldState, model);
        expect(printed(later.ctx)).toEqual([9]);

        const twice = worldState.World.variables.find((v: any) => v.target === "Twice");
        expect(evaluateSerializedExpression(worldState, twice.value)).toBe(18);
    });

    test("a computed world variable reads through `world .` too", async () => {
        const { ctx } = await run("ReadComputed");
        expect(printed(ctx)).toEqual([10]);
    });
});
