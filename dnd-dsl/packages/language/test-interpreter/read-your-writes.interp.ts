import { describe, expect, test } from "vitest";
import { flush, interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    location "Town"
        let Gold = 1
        let Items = [1, 2]

    quest "Q"
        let Done = 0
        let Tag = "a"
        objective "O"
            on completed
                set quest "Q" . Done = 1

    event "SetThenReadVariables"
        set quest "Q" . Tag = "b"
        print quest "Q" . variables

    event "SetThenReadRecord"
        set quest "Q" . Tag = "b"
        print quest "Q"

    event "HandlerThenReadVariables"
        set objective "O" . Status = "Completed"
        print quest "Q" . variables

    event "HandlerThenReadRecord"
        set objective "O" . Status = "Completed"
        print quest "Q"

    event "ReadVariables"
        print quest "Q" . variables

    event "LoopOverVariables"
        set location "Town" . Gold = 5
        for v in location "Town" . variables do
            print v
        end

    event "ReadOneAfterWrite"
        set quest "Q" . Tag = "b"
        print quest "Q" . Tag

    event "ListWriteThenRecord"
        set location "Town" . Items[0] = 9
        print location "Town"
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string, worldState?: any, model?: any) {
    const loaded = worldState ? { worldState, model } : await loadWorld(WORLD);
    const ctx = newCtx(loaded.model, loaded.worldState);
    interpreter.triggerEventByName(loaded.model, name, ctx);
    return { ...loaded, ctx };
}

describe("`print entity . variables` shows current values", () => {
    test("a write earlier in the same script", async () => {
        const [vars] = printed((await run("SetThenReadVariables")).ctx);
        expect(vars.slice(0, 2)).toEqual([0, "b"]);
    });

    test("a write made by a handler that the script set off", async () => {
        const [vars] = printed((await run("HandlerThenReadVariables")).ctx);
        expect(vars.slice(0, 2)).toEqual([1, "a"]);
    });

    test("a value an earlier command already stored, not the declaration's initial one", async () => {
        const first = await run("SetThenReadVariables");
        flush(first.ctx, first.worldState);
        const [vars] = printed((await run("ReadVariables", first.worldState, first.model)).ctx);
        expect(vars.slice(0, 2)).toEqual([0, "b"]);
    });

    test("each item of a loop over them", async () => {
        const values = printed((await run("LoopOverVariables")).ctx);
        expect(values.slice(0, 2)).toEqual([5, [1, 2]]);
    });
});

describe("`print entity` shows current values", () => {
    test("a write earlier in the same script", async () => {
        const [record] = printed((await run("SetThenReadRecord")).ctx);
        expect(record).toMatchObject({ Done: 0, Tag: "b" });
    });

    test("a write made by a handler", async () => {
        const [record] = printed((await run("HandlerThenReadRecord")).ctx);
        expect(record).toMatchObject({ Done: 1, Tag: "a" });
    });

    test("one item of a list variable that was written", async () => {
        expect(printed((await run("ListWriteThenRecord")).ctx)[0]).toMatchObject({ Gold: 1, Items: [9, 2] });
    });

    test("reading it does not change what is stored", async () => {
        const { worldState } = await run("SetThenReadRecord");
        const quest = worldState.World.quests[0];
        expect(JSON.stringify(quest)).not.toContain('"b"');
    });
});

describe("a single variable already did, and still does", () => {
    test("after a write in the same script", async () => {
        expect(printed((await run("ReadOneAfterWrite")).ctx)).toEqual(["b"]);
    });
});
