import { describe, expect, test } from "vitest";
import { flush, interpreter, loadWorld, newCtx, statusOf, writesOf } from "./harness";

const WORLD = `
    world "T"

    npc "Aria"
        let Mood = "calm"

    location "Town"
        let Gear = [object let W = 4 end, object let W = 9 end]
        sublocations
            location "Gate"
                let Guards = 2
            location "Market"
                let Stalls = 5
        end

    quest "Q"
        objective "O"
        objective "P"
            let Notes = [1, 2]
            on completed
                set location "Market" . Stalls = 99

    event "ByPosition"
        print quest "Q" . objectives[1] . Status
        print quest "Q" . objectives[1] . name

    event "ByName"
        print quest "Q" . objectives["P"] . Status
        print quest "Q" . objectives["P"]

    event "Sublocations"
        print location "Town" . sublocations["Market"] . Stalls
        print location "Town" . sublocations[0] . Guards

    event "FromWorld"
        print world . npcs["Aria"] . Mood
        print world . quests["Q"] . objectives["O"] . Status
        print world . quests[0] . objectives[1] . name

    event "IntoItemVariable"
        print quest "Q" . objectives["P"] . Notes[1]

    event "RecordInList"
        print location "Town" . Gear[1] . W

    event "PastTheEnd"
        print quest "Q" . objectives[5]

    event "PastTheEndThenMember"
        print quest "Q" . objectives[5] . Status

    event "MissingName"
        let wanted = "Nope"
        print quest "Q" . objectives[wanted]

    event "UnknownMember"
        print quest "Q" . objectives[0] . Statuz

    event "SetStatus"
        set quest "Q" . objectives["P"] . Status = "Completed"

    event "SetListInItem"
        set quest "Q" . objectives["P"] . Notes[0] = 9

    event "AppendInItem"
        call predefined append with quest "Q" . objectives["P"] . Notes, 3

    event "SetSublocationVariable"
        set location "Town" . sublocations[1] . Stalls = 6

    event "Loop"
        for o in world . quests["Q"] . objectives do
            print o . name
        end

    event "LoopSubs"
        for s in world . locations["Town"] . sublocations do
            print s . name
        end

    event "LoopOverQuests"
        for q in world . quests do
            print q . objectives["O"] . Status
        end
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string) {
    const { model, worldState } = await loadWorld(WORLD);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return { model, worldState, ctx };
}

describe("picking an item", () => {
    test("by position", async () => {
        expect(printed((await run("ByPosition")).ctx)).toEqual(["Incomplete", "P"]);
    });

    test("by name, and a bare item reads as that entity's variables", async () => {
        expect(printed((await run("ByName")).ctx)).toEqual(["Incomplete", { Notes: [1, 2], Status: "Incomplete" }]);
    });

    test("sublocations, by name and by position", async () => {
        expect(printed((await run("Sublocations")).ctx)).toEqual([5, 2]);
    });

    test("through `world`, where each step names the next", async () => {
        expect(printed((await run("FromWorld")).ctx)).toEqual(["calm", "Incomplete", "P"]);
    });

    test("an index into a variable of the item", async () => {
        expect(printed((await run("IntoItemVariable")).ctx)).toEqual([2]);
    });

    test("a member of a record picked from a list", async () => {
        expect(printed((await run("RecordInList")).ctx)).toEqual([9]);
    });
});

describe("what goes wrong, and says so", () => {
    test("a position past the end is nothing", async () => {
        expect(printed((await run("PastTheEnd")).ctx)).toEqual([undefined]);
    });

    test("carrying on from nothing is an error, not a silent nothing", async () => {
        await expect(run("PastTheEndThenMember")).rejects.toThrow(/Cannot read '\.Status' of nothing/);
    });

    test("a name that is not there lists the ones that are", async () => {
        await expect(run("MissingName")).rejects.toThrow(/There is no item named "Nope" in '\.objectives'\. Available: O, P/);
    });

    test("a variable the item does not have", async () => {
        await expect(run("UnknownMember")).rejects.toThrow(/'Statuz' is not a variable of objective "O"/);
    });
});

describe("`set` through an item", () => {
    test("a status, running the item's own block", async () => {
        const { ctx, worldState } = await run("SetStatus");
        expect(writesOf(ctx)).toEqual(["objective P.Status=Completed", "location Town > Market.Stalls=99"]);
        expect(ctx.events.filter((e: any) => e.kind === "handler").map((e: any) => e.label)).toEqual(['on completed objective "P"']);

        flush(ctx, worldState);
        expect(statusOf(worldState, "objective", "P")).toBe("Completed");
    });

    test("one item of a list variable of the item", async () => {
        const { ctx } = await run("SetListInItem");
        expect(ctx.pendingOverlayWrites).toHaveLength(1);
        expect(ctx.pendingOverlayWrites[0].path).toEqual([{ kind: "objective", questName: "Q", name: "P" }, { kind: "variable", target: "Notes" }]);
        expect(ctx.pendingOverlayWrites[0].value).toEqual([9, 2]);
    });

    test("write-back into a list variable of the item", async () => {
        const { ctx } = await run("AppendInItem");
        expect(ctx.pendingOverlayWrites[0].value).toEqual([1, 2, 3]);
    });

    test("a variable of a sublocation picked by position", async () => {
        const { ctx } = await run("SetSublocationVariable");
        expect(ctx.pendingOverlayWrites).toHaveLength(1);
        expect(ctx.pendingOverlayWrites[0].path).toEqual([{ kind: "location", name: "Town" }, { kind: "location", name: "Market" }, { kind: "variable", target: "Stalls" }]);
        expect(ctx.pendingOverlayWrites[0].value).toBe(6);
    });
});

describe("`for` over a collection reached through the chain", () => {
    test("each item is a live handle", async () => {
        expect(printed((await run("Loop")).ctx)).toEqual(["O", "P"]);
        expect(printed((await run("LoopSubs")).ctx)).toEqual(["Gate", "Market"]);
    });

    test("an item of a loop variable's collection", async () => {
        expect(printed((await run("LoopOverQuests")).ctx)).toEqual(["Incomplete"]);
    });
});
