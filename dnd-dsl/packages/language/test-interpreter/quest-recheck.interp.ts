import { afterEach, describe, expect, test, vi } from "vitest";
import { flush, interpreter, loadWorld, newCtx, setStatus, setVariable, statusOf, variableOf, writesOf } from "./harness";

afterEach(() => vi.restoreAllMocks());

/** One command's worth: run the recheck on a fresh context and apply its writes. */
function recheck(model: any, worldState: any) {
    const ctx = newCtx(model, worldState);
    interpreter.recheckQuestStatuses(ctx);
    const writes = writesOf(ctx);
    flush(ctx, worldState);
    return { ctx, writes };
}

describe("enabled", () => {
    const WORLD = `
        world "T"
        location "Town"
            let Gold = 0
        quest "Unlock"
            enabled on location "Town" . Gold >= 10
            objective "UO"
        quest "Open"
            objective "OO"
    `;

    test("a quest becomes Available once its condition holds, and not before", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        expect(recheck(model, worldState).writes).not.toContain("quest Unlock.Status=Available");
        expect(statusOf(worldState, "quest", "Unlock")).toBe("Unavailable");

        setVariable(worldState, "Town", "Gold", 10);
        expect(recheck(model, worldState).writes).toEqual(["quest Unlock.Status=Available"]);
        expect(statusOf(worldState, "quest", "Unlock")).toBe("Available");
    });

    test("a quest with no `enabled` clause is Available at once", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        expect(recheck(model, worldState).writes).toEqual(["quest Open.Status=Available"]);
    });

    test("an Available quest is left alone, even if its condition stops holding", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setVariable(worldState, "Town", "Gold", 10);
        recheck(model, worldState);
        setVariable(worldState, "Town", "Gold", 0);
        expect(recheck(model, worldState).writes).toEqual([]);
        expect(statusOf(worldState, "quest", "Unlock")).toBe("Available");
    });
});

describe("requirement", () => {
    const WORLD = `
        world "T"
        location "Town"
            let Gold = 0
            let Flag = 0
        quest "Finish"
            requirement location "Town" . Flag >= 1
            on completed
                set location "Town" . Gold = 50
            objective "FO"
        quest "Manual"
            objective "MO"
    `;

    test("only a Started quest is completed, and its `on completed` block runs", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setVariable(worldState, "Town", "Flag", 1);
        setStatus(worldState, "quest", "Finish", "Available");
        expect(recheck(model, worldState).writes).toEqual(["quest Manual.Status=Available"]);

        setStatus(worldState, "quest", "Finish", "Started");
        const { writes } = recheck(model, worldState);
        expect(writes).toEqual(["quest Finish.Status=Completed", "location Town.Gold=50"]);
        expect(variableOf(worldState, "Town", "Gold")).toBe(50);
    });

    test("a quest with no `requirement` is only completed by hand", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setStatus(worldState, "quest", "Manual", "Started");
        expect(recheck(model, worldState).writes).toEqual(["quest Finish.Status=Available"]);
        expect(statusOf(worldState, "quest", "Manual")).toBe("Started");
    });

    test("running again does nothing: a finished quest does not re-run its block", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setVariable(worldState, "Town", "Flag", 1);
        setStatus(worldState, "quest", "Finish", "Started");
        recheck(model, worldState);
        setVariable(worldState, "Town", "Gold", 0);
        const again = recheck(model, worldState);
        expect(again.writes.filter(w => w.includes("Finish") || w.includes("Gold"))).toEqual([]);
        expect(variableOf(worldState, "Town", "Gold")).toBe(0);
    });
});

describe("objectives", () => {
    const WORLD = `
        world "T"
        location "Town"
            let Gold = 0
        quest "Gate"
            enabled on false
            objective "GO"
                requirement true
                on completed
                    set location "Town" . Gold = parent . Reward
    `.replace("quest \"Gate\"", "quest \"Gate\"\n            let Reward = 7");

    test("an objective only progresses while its quest is Started", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        for (const status of ["Unavailable", "Available", "Completed", "Failed"]) {
            setStatus(worldState, "quest", "Gate", status);
            expect(recheck(model, worldState).writes).toEqual([]);
        }
        expect(statusOf(worldState, "objective", "GO")).toBe("Incomplete");

        setStatus(worldState, "quest", "Gate", "Started");
        const { writes } = recheck(model, worldState);
        expect(writes).toEqual(["objective GO.Status=Completed", "location Town.Gold=7"]);
    });
});

describe("one command settles the whole chain", () => {
    // "Late" is declared BEFORE "Source": it is looked at first, finds Gold still 0, and
    // must be picked up when Source's `on completed` raises Gold later in the same command.
    const WORLD = `
        world "T"
        location "Town"
            let Gold = 0
            let Flag = 0
        quest "Late"
            enabled on location "Town" . Gold >= 50
            objective "LO"
        quest "Source"
            requirement location "Town" . Flag >= 1
            on completed
                set location "Town" . Gold = 50
            objective "SO"
    `;

    test("a quest unlocked by another one's completion, declared before it", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setVariable(worldState, "Town", "Flag", 1);
        setStatus(worldState, "quest", "Source", "Started");

        const { writes } = recheck(model, worldState);
        expect(writes).toEqual([
            "quest Source.Status=Completed",
            "location Town.Gold=50",
            "quest Late.Status=Available",
        ]);
    });

    test("the on-completed block is a nested frame in the event log", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setVariable(worldState, "Town", "Flag", 1);
        setStatus(worldState, "quest", "Source", "Started");
        const { ctx } = recheck(model, worldState);
        const log = ctx.events.map((e: any) => e.kind === "handler" ? `handler:${e.label}@${e.depth}` : `${e.kind}@${e.depth}`);
        expect(log).toEqual(["write@0", `handler:on completed quest "Source"@1`, "write@1", "write@0"]);
    });
});

describe("a broken condition or block", () => {
    const WORLD = `
        world "T"
        location "Town"
            let Gold = 0
            let Flag = 0
        quest "BadCondition"
            enabled on call predefined first with 5
            objective "BC"
        quest "BadBlock"
            requirement true
            on completed
                set location "Town" . Flag = 9
                set location "Town" . Gold = call predefined first with 5
            objective "BB"
        quest "Healthy"
            objective "HO"
    `;

    test("does not throw, does not stop other quests, and is reported once", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const { model, worldState } = await loadWorld(WORLD);
        setStatus(worldState, "quest", "BadBlock", "Started");

        let writes: string[] = [];
        expect(() => { writes = recheck(model, worldState).writes; }).not.toThrow();
        expect(writes).toEqual(["quest Healthy.Status=Available"]);

        const first = warn.mock.calls.length;
        expect(first).toBe(2); // one per broken entity
        recheck(model, worldState);
        expect(warn.mock.calls.length).toBe(first); // not repeated on the next command
    });

    test("a block that throws leaves nothing of itself behind", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const { model, worldState } = await loadWorld(WORLD);
        setStatus(worldState, "quest", "BadBlock", "Started");

        const { ctx } = recheck(model, worldState);
        // Neither the Status change nor the write the block made before it threw survive.
        expect(statusOf(worldState, "quest", "BadBlock")).toBe("Started");
        expect(variableOf(worldState, "Town", "Flag")).toBe(0);
        expect(ctx.events.some((e: any) => e.kind === "handler")).toBe(false);
    });
});
