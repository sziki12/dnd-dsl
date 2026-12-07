import { describe, expect, test } from "vitest";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { flush, interpreter, loadWorld, newCtx, statusOf, writesOf } from "./harness";

const WORLD = `
    world "T"

    location "Dungeon"
        sublocations
            location "Level 1"
                sublocations
                    location "Entrance"
                        let Torches = 3
                end
            location "Level 2"
        end

    location "Other"
        let computed ViaArrow = quest "Q" -> "P" . Status
        let computed ViaSelector = quest "Q" . objectives "P" . Status
        let computed ViaHead = objective "P" . Status
        let computed DeepArrow = location "Dungeon" -> "Level 1" -> "Entrance" . Torches
        let computed DeepSelector = location "Dungeon" . sublocations "Level 1" . sublocations "Entrance" . Torches
        let computed DeepPlain = location "Entrance" . Torches

    quest "Q"
        objective "O"
        objective "P"
            let Notes = [1, 2]
            on completed
                set location "Entrance" . Torches = 99

    event "ReadArrow"
        print location "Dungeon" -> "Level 1" -> "Entrance" . Torches
        print quest "Q" -> "P" . Status
        print quest "Q" -> "P" . Notes[1]
        print quest "Q" -> "P" . name

    event "ReadSelector"
        print location "Dungeon" . sublocations "Level 1" . sublocations "Entrance" . Torches
        print quest "Q" . objectives "P" . Status
        print quest "Q" . objectives "P" . Notes[1]
        print quest "Q" . objectives "P" . name

    event "ReadPlain"
        print location "Entrance" . Torches
        print objective "P" . Status
        print objective "P" . Notes[1]
        print objective "P" . name

    event "Mixed"
        print location "Dungeon" -> "Level 1" . sublocations "Entrance" . Torches
        print location "Dungeon" . sublocations "Level 1" -> "Entrance" . Torches

    event "BareItem"
        print quest "Q" -> "P"
        print objective "P"

    event "FieldAfterStep"
        print location "Dungeon" -> "Level 1" . sublocations[0] . name
        print location "Dungeon" -> "Level 1" . sublocations["Entrance"] . Torches

    event "Alias"
        let o = quest "Q" -> "P"
        print o . Status

    event "SetArrow"
        set location "Dungeon" -> "Level 1" -> "Entrance" . Torches = 7

    event "SetSelector"
        set location "Dungeon" . sublocations "Level 1" . sublocations "Entrance" . Torches = 7

    event "SetPlain"
        set location "Entrance" . Torches = 7

    event "SetStatusArrow"
        set quest "Q" -> "P" . Status = "Completed"

    event "SetStatusPlain"
        set objective "P" . Status = "Completed"

    event "AppendArrow"
        call predefined append with quest "Q" -> "P" . Notes, 3

    event "LoopArrow"
        for l in location "Dungeon" -> "Level 1" . sublocations do
            print l . name
        end

    event "LoopTopLevel"
        for l in location "Dungeon" . sublocations do
            print l . name
        end
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string) {
    const { model, worldState } = await loadWorld(WORLD);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return { model, worldState, ctx };
}

describe("reading through a step", () => {
    test("the arrow", async () => {
        expect(printed((await run("ReadArrow")).ctx)).toEqual([3, "Incomplete", 2, "P"]);
    });

    test("the selector", async () => {
        expect(printed((await run("ReadSelector")).ctx)).toEqual([3, "Incomplete", 2, "P"]);
    });

    test("every spelling reads exactly what the plain head reads", async () => {
        const plain = printed((await run("ReadPlain")).ctx);
        expect(plain).toEqual([3, "Incomplete", 2, "P"]);
        expect(printed((await run("ReadArrow")).ctx)).toEqual(plain);
        expect(printed((await run("ReadSelector")).ctx)).toEqual(plain);
    });

    test("the two spellings mix", async () => {
        expect(printed((await run("Mixed")).ctx)).toEqual([3, 3]);
    });

    test("a bare stepped item reads as the entity's variables, like the plain head", async () => {
        const [stepped, plain] = printed((await run("BareItem")).ctx);
        expect(stepped).toEqual({ name: "P", Notes: [1, 2], Status: "Incomplete" });
        expect(stepped).toEqual(plain);
    });

    test("a field and an index continue after a step", async () => {
        expect(printed((await run("FieldAfterStep")).ctx)).toEqual(["Entrance", 3]);
    });

    test("an alias of a stepped item", async () => {
        expect(printed((await run("Alias")).ctx)).toEqual(["Incomplete"]);
    });
});

describe("writing through a step", () => {
    const pathOf = (ctx: any) => ctx.pendingOverlayWrites.map((w: any) => ({ path: w.path, value: w.value }));

    test("every spelling writes the same path as the plain head", async () => {
        const plain = pathOf((await run("SetPlain")).ctx);
        expect(plain).toEqual([{ path: [{ kind: "location", name: "Dungeon" }, { kind: "location", name: "Level 1" }, { kind: "location", name: "Entrance" }, { kind: "variable", target: "Torches" }], value: 7 }]);
        expect(pathOf((await run("SetArrow")).ctx)).toEqual(plain);
        expect(pathOf((await run("SetSelector")).ctx)).toEqual(plain);
    });

    test("a status through a step runs the objective's own block, like the plain head", async () => {
        const plain = await run("SetStatusPlain");
        const arrow = await run("SetStatusArrow");
        expect(writesOf(arrow.ctx)).toEqual(["objective P.Status=Completed", "location Dungeon > Level 1 > Entrance.Torches=99"]);
        expect(writesOf(arrow.ctx)).toEqual(writesOf(plain.ctx));
        expect(arrow.ctx.events.filter((e: any) => e.kind === "handler").map((e: any) => e.label)).toEqual(['on completed objective "P"']);

        flush(arrow.ctx, arrow.worldState);
        expect(statusOf(arrow.worldState, "objective", "P")).toBe("Completed");
    });

    test("write-back into a list variable of a stepped item", async () => {
        expect((await run("AppendArrow")).ctx.pendingOverlayWrites[0].value).toEqual([1, 2, 3]);
    });
});

describe("`for` over a collection of a stepped entity", () => {
    test("the sublocations of a sublocation", async () => {
        expect(printed((await run("LoopArrow")).ctx)).toEqual(["Entrance"]);
        expect(printed((await run("LoopTopLevel")).ctx)).toEqual(["Level 1", "Level 2"]);
    });
});

describe("computed variables agree between the interpreter and the serialized evaluator", () => {
    test("a stepped head is the same entity in all three spellings, live and served", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const names = ["ViaArrow", "ViaSelector", "ViaHead", "DeepArrow", "DeepSelector", "DeepPlain"];
        const ctx = newCtx(model, worldState);
        const declared = (root: any, name: string) => root.World.locations.find((l: any) => l.name === "Other").variables.find((v: any) => v.target === name).value;

        const live = Object.fromEntries(names.map(name => [name, interpreter.evaluateExpression(ctx, model.World.locations.find((l: any) => l.name === "Other").variables.find((v: any) => v.target === name).value)]));
        const served = Object.fromEntries(names.map(name => [name, evaluateSerializedExpression(worldState, declared(worldState, name))]));

        expect(live).toEqual({ ViaArrow: "Incomplete", ViaSelector: "Incomplete", ViaHead: "Incomplete", DeepArrow: 3, DeepSelector: 3, DeepPlain: 3 });
        expect(served).toEqual(live);
    });
});
