import { describe, expect, test } from "vitest";
import { flush, interpreter, loadWorld, newCtx, setStatus, statusOf, variableOf, writesOf } from "./harness";

const WORLD = `
    world "T"
    location "Town"
        let Gold = 0

    quest "Q"
        on completed
            set location "Town" . Gold = 7
        on failed
            set location "Town" . Gold = 9
        objective "O"
            on completed
                set location "Town" . Gold = 11
            on failed
                set location "Town" . Gold = 13

    quest "R"
        requirement true
        objective "RO"

    function force param s
        set quest "Q" . Status = s

    event "Peek"
        print quest "Q" . Status

    event "ForceCompleted"
        set quest "Q" . Status = "Completed"

    event "ForceCompletedTwice"
        set quest "Q" . Status = "Completed"
        set quest "Q" . Status = "Completed"

    event "ForceFailed"
        set quest "Q" . Status = "Failed"

    event "ForceStarted"
        set quest "Q" . Status = "Started"

    event "ForceUnavailable"
        set quest "Q" . Status = QuestStatus::Unavailable

    event "StartR"
        set quest "R" . Status = "Started"

    event "CompleteObjectives"
        for o in quest "Q" . objectives do
            set o . Status = "Completed"
        end

    event "FailObjectives"
        for o in quest "Q" . objectives do
            set o . Status = "Failed"
        end
`;

const LOOP_WORLD = `
    world "T"
    quest "A"
        on completed
            set quest "B" . Status = "Completed"
        on failed
            set quest "B" . Status = "Failed"
        objective "AO"
    quest "B"
        on completed
            set quest "A" . Status = "Failed"
        on failed
            set quest "A" . Status = "Completed"
        objective "BO"
    event "Go"
        set quest "A" . Status = "Completed"
`;

function runEvent(model: any, worldState: any, name: string, ctx = newCtx(model, worldState)) {
    interpreter.triggerEventByName(model, name, ctx);
    return ctx;
}

const gold = (worldState: any) => variableOf(worldState, "Town", "Gold");
const frames = (ctx: any) => ctx.events.filter((e: any) => e.kind === "handler").map((e: any) => e.label);

describe("reading Status", () => {
    test("`print quest \"Q\" . Status` prints the current value", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

        expect(printed(runEvent(model, worldState, "Peek"))).toEqual(["Unavailable"]);

        setStatus(worldState, "quest", "Q", "Started");
        expect(printed(runEvent(model, worldState, "Peek"))).toEqual(["Started"]);
    });
});

describe("`set` on Status", () => {
    test("writes the value as a plain overlay write", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = runEvent(model, worldState, "ForceStarted");
        expect(writesOf(ctx)).toEqual(["quest Q.Status=Started"]);

        flush(ctx, worldState);
        expect(statusOf(worldState, "quest", "Q")).toBe("Started");
    });

    test("arriving at Completed runs the `on completed` block, as `complete quest` would", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = runEvent(model, worldState, "ForceCompleted");
        expect(writesOf(ctx)).toEqual(["quest Q.Status=Completed", "location Town.Gold=7"]);
        expect(frames(ctx)).toEqual(['on completed quest "Q"']);

        flush(ctx, worldState);
        expect(gold(worldState)).toBe(7);
    });

    test("arriving at Failed runs the `on failed` block", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = runEvent(model, worldState, "ForceFailed");
        expect(writesOf(ctx)).toEqual(["quest Q.Status=Failed", "location Town.Gold=9"]);
        expect(frames(ctx)).toEqual(['on failed quest "Q"']);
    });

    test("it need not have been Started first: the transition rules are not consulted", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        expect(statusOf(worldState, "quest", "Q")).toBe("Unavailable");
        const ctx = runEvent(model, worldState, "ForceCompleted");
        flush(ctx, worldState);
        expect(statusOf(worldState, "quest", "Q")).toBe("Completed");
        expect(gold(worldState)).toBe(7);
    });

    test("setting the status it already has runs nothing", async () => {
        const { model, worldState } = await loadWorld(WORLD);

        // Twice in one command: the second sees the first one's write.
        expect(frames(runEvent(model, worldState, "ForceCompletedTwice"))).toEqual(['on completed quest "Q"']);

        // Already Completed when the command starts.
        setStatus(worldState, "quest", "Q", "Completed");
        const ctx = runEvent(model, worldState, "ForceCompleted");
        expect(frames(ctx)).toEqual([]);
        expect(writesOf(ctx)).toEqual(["quest Q.Status=Completed"]);
    });

    test("moving a status backwards runs no block, and coming forward again runs it again", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setStatus(worldState, "quest", "Q", "Completed");

        const back = runEvent(model, worldState, "ForceStarted");
        expect(frames(back)).toEqual([]);
        flush(back, worldState);

        const again = runEvent(model, worldState, "ForceCompleted");
        expect(frames(again)).toEqual(['on completed quest "Q"']);
    });

    test("takes a state value", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        setStatus(worldState, "quest", "Q", "Failed");
        flush(runEvent(model, worldState, "ForceUnavailable"), worldState);
        expect(statusOf(worldState, "quest", "Q")).toBe("Unavailable");
    });

    test("an objective, through a loop, runs its own blocks", async () => {
        const { model, worldState } = await loadWorld(WORLD);

        const done = runEvent(model, worldState, "CompleteObjectives");
        expect(writesOf(done)).toEqual(["objective O.Status=Completed", "location Town.Gold=11"]);
        expect(frames(done)).toEqual(['on completed objective "O"']);
        flush(done, worldState);
        expect(statusOf(worldState, "objective", "O")).toBe("Completed");

        const failed = runEvent(model, worldState, "FailObjectives");
        expect(writesOf(failed)).toEqual(["objective O.Status=Failed", "location Town.Gold=13"]);
    });

    test("the automatic pass then picks up where the write left off, in the same command", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = runEvent(model, worldState, "StartR");
        interpreter.recheckQuestStatuses(ctx);

        // R was forced to Started, and its `requirement true` finishes it (Q, with no `enabled`, also opens).
        expect(writesOf(ctx).filter(w => w.startsWith("quest R."))).toEqual(["quest R.Status=Started", "quest R.Status=Completed"]);
    });
});

describe("blocks that set each other off", () => {
    test("a loop is stopped with a clear error instead of overflowing the stack", async () => {
        const { model, worldState } = await loadWorld(LOOP_WORLD);
        expect(() => runEvent(model, worldState, "Go")).toThrow(/nested more than \d+ deep; they probably set each other off in a loop/);
    });
});

describe("a value that is not a status", () => {
    test.each(["Bogus", 5, undefined])("%s is refused, and nothing is queued", async (bad) => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = newCtx(model, worldState);

        expect(() => interpreter.callFunctionByName(model, "force", [bad], ctx)).toThrow(/is not a quest status/);
        expect(ctx.pendingOverlayWrites).toEqual([]);
    });

    test("an objective status is not a quest status", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = newCtx(model, worldState);
        expect(() => interpreter.callFunctionByName(model, "force", ["Incomplete"], ctx)).toThrow(/Use one of: Unavailable, Available, Started, Completed, Failed/);
    });
});
