import { describe, expect, test } from "vitest";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { flush, interpreter, loadWorld, newCtx, statusOf, variableOf, writesOf } from "./harness";

const WORLD = `
    world "T"

    location "Town"
        let Items = [10, 20, 30]
        let Grid = [[1, 2], [3, 4]]
        let Name = "gate"
        let computed Second = this . Items[1]
        let computed Corner = this . Grid[1][1]
        let computed Missing = this . Items[9]
        let computed ObjStatus = objective "O" . Status

    quest "Q"
        on completed
            set location "Town" . Items[0] = 99
        objective "O"
            on completed
                set location "Town" . Name = "done"

    function readBack param i
        return location "Town" . Items[i]

    function localList
        let xs = [4, 5, 6]
        print xs[2]
        for x in xs do
            print x
        end

    event "ReadAt"
        print location "Town" . Items[1]
        print location "Town" . Items[5]
        print location "Town" . Items[-1]
        print location "Town" . Grid[1][0]

    event "ReadWithExpression"
        let i = 1
        print location "Town" . Items[i + 1]

    event "StringIndex"
        let s = "x"
        print location "Town" . Items[s]

    event "IndexAString"
        print location "Town" . Name[0]

    event "SetItem"
        set location "Town" . Items[1] = 77

    event "SetTwice"
        set location "Town" . Items[0] = 1
        set location "Town" . Items[1] = 2

    event "SetOutOfRange"
        set location "Town" . Items[3] = 1

    event "SetNested"
        set location "Town" . Grid[1][0] = 30

    event "AppendToRow"
        call predefined append with location "Town" . Grid[0], 9

    event "LoopItems"
        for x in location "Town" . Items do
            print x
        end

    event "LoopRow"
        for x in location "Town" . Grid[1] do
            print x
        end

    event "ForceQuest"
        set quest "Q" . Status = "Completed"

    event "ObjectiveStatus"
        print objective "O" . Status

    event "ObjectiveName"
        print objective "O" . name

    event "CompleteObjective"
        set objective "O" . Status = "Completed"
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string, mutate?: (worldState: any) => void) {
    const { model, worldState } = await loadWorld(WORLD);
    mutate?.(worldState);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return { model, worldState, ctx };
}

describe("reading an item", () => {
    test("by position, out of range as nothing, and into a list of lists", async () => {
        const { ctx } = await run("ReadAt");
        expect(printed(ctx)).toEqual([20, undefined, undefined, 3]);
    });

    test("with a computed index", async () => {
        expect(printed((await run("ReadWithExpression")).ctx)).toEqual([30]);
    });

    test("through a function parameter", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        expect(interpreter.callFunctionByName(model, "readBack", [2], newCtx(model, worldState))).toBe(30);
    });

    test("in a local list, and `for` over it", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = newCtx(model, worldState);
        interpreter.callFunctionByName(model, "localList", [], ctx);
        expect(printed(ctx)).toEqual([6, 4, 5, 6]);
    });

    test("a text index and indexing something that is not a list are refused", async () => {
        await expect(run("StringIndex")).rejects.toThrow(/indexed by a whole number, not "x"/);
        await expect(run("IndexAString")).rejects.toThrow(/Only a list can be indexed, not "gate"/);
    });
});

describe("`for ... in` over a list variable", () => {
    test("persistent, nested, and local (this was broken before the indexing work)", async () => {
        expect(printed((await run("LoopItems")).ctx)).toEqual([10, 20, 30]);
        expect(printed((await run("LoopRow")).ctx)).toEqual([3, 4]);
    });
});

describe("`set list[i] = v`", () => {
    test("replaces that item and writes the whole list", async () => {
        const { ctx, worldState } = await run("SetItem");
        expect(ctx.pendingOverlayWrites).toHaveLength(1);
        expect(ctx.pendingOverlayWrites[0].value).toEqual([10, 77, 30]);

        flush(ctx, worldState);
        expect(variableOf(worldState, "Town", "Items")).toEqual([10, 77, 30]);
    });

    test("a second `set` in the same command starts from the first one's result", async () => {
        const { ctx, worldState } = await run("SetTwice");
        flush(ctx, worldState);
        expect(variableOf(worldState, "Town", "Items")).toEqual([1, 2, 30]);
    });

    test("into a list of lists", async () => {
        const { ctx, worldState } = await run("SetNested");
        flush(ctx, worldState);
        expect(variableOf(worldState, "Town", "Grid")).toEqual([[1, 2], [30, 4]]);
    });

    test("an index outside the list is an error and queues nothing", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = newCtx(model, worldState);
        expect(() => interpreter.triggerEventByName(model, "SetOutOfRange", ctx)).toThrow(/Index 3 is outside the list \(it has 3 items\)/);
        expect(ctx.pendingOverlayWrites).toEqual([]);
    });

    test("a write-back statement replaces just the row it was given", async () => {
        const { ctx, worldState } = await run("AppendToRow");
        flush(ctx, worldState);
        expect(variableOf(worldState, "Town", "Grid")).toEqual([[1, 2, 9], [3, 4]]);
    });

    test("works from inside a quest block too", async () => {
        const { ctx, worldState } = await run("ForceQuest");
        flush(ctx, worldState);
        expect(variableOf(worldState, "Town", "Items")).toEqual([99, 20, 30]);
    });
});

describe("`objective \"X\"` as a head", () => {
    test("reads the status and the name", async () => {
        expect(printed((await run("ObjectiveStatus")).ctx)).toEqual(["Incomplete"]);
        expect(printed((await run("ObjectiveName")).ctx)).toEqual(["O"]);
    });

    test("`set` runs the objective's own block, like `complete objective` would", async () => {
        const { ctx, worldState } = await run("CompleteObjective");
        expect(writesOf(ctx)).toEqual(["objective O.Status=Completed", "location Town.Name=done"]);
        expect(ctx.events.filter((e: any) => e.kind === "handler").map((e: any) => e.label)).toEqual(['on completed objective "O"']);

        flush(ctx, worldState);
        expect(statusOf(worldState, "objective", "O")).toBe("Completed");
    });
});

describe("computed variables agree between the interpreter and the serialized evaluator", () => {
    test("indexes and an objective head", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const names = ["Second", "Corner", "Missing", "ObjStatus"];
        const ctx = newCtx(model, worldState);

        const live = Object.fromEntries(names.map(name => [name, interpreter.evaluateExpression(ctx, model.World.locations[0].variables.find((v: any) => v.target === name).value)]));
        const served = Object.fromEntries(names.map(name => [name, evaluateSerializedExpression(worldState, worldState.World.locations[0].variables.find((v: any) => v.target === name).value)]));

        expect(live).toEqual({ Second: 20, Corner: 4, Missing: undefined, ObjStatus: "Incomplete" });
        expect(served).toEqual(live);
    });
});
