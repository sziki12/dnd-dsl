import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { createDndDslServices } from "@dnd-language/index.js";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { flush, interpreter, newCtx } from "./harness";

let services: ReturnType<typeof createDndDslServices>;
let parse: ReturnType<typeof parseHelper<any>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<any>(services.DndDsl);
});

const WORLD = `
    world "T"
    location "Town"
        let Gold = 0
    quest "Q"
        let Reward = 7
        on completed
            set location "Town" . Gold = this . Reward
        on failed
            set location "Town" . Gold = 100 + this . Reward
        objective "O"
            on completed
                set location "Town" . Gold = parent . Reward + 1
            on failed
                set location "Town" . Gold = 200
    quest "A"
        on completed
            complete quest "B"
        objective "AO"
    quest "B"
        on completed
            complete quest "A"
        objective "BO"

    event "AcceptQ"
        accept quest "Q"
    event "CompleteQ"
        complete quest "Q"
    event "FailQ"
        fail quest "Q"
    event "AcceptThenComplete"
        accept quest "Q"
        accept quest "Q"
        complete quest "Q"
    event "CompleteO"
        complete objective from quest "Q" -> "O"
    event "FailO"
        fail objective from quest "Q" -> "O"
    event "CompleteA"
        complete quest "A"
`;

async function load() {
    const document = await parse(WORLD, { validation: true });
    const problems = [
        ...document.parseResult.parserErrors.map((e: any) => e.message),
        ...(document.diagnostics ?? []).filter((d: any) => d.severity === 1).map((d: any) => d.message),
    ];
    if (problems.length) throw new Error("fixture problems: " + problems.join(" | "));
    const model = document.parseResult.value;
    const worldState = JSON.parse(services.DndDsl.serializer.JsonSerializer.serialize(model));
    return { model, worldState };
}

/** Runs one event as one command, returns its writes as `path-leaf=value` strings. */
function runEvent(model: any, worldState: any, name: string) {
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    const writes = ctx.pendingOverlayWrites.map((w: any) => {
        const owner = w.path[0].kind === "objective" ? `objective ${w.path[0].name}` : w.path[0].kind === "quest" ? `quest ${w.path[0].name}` : `location ${w.path[0].name}`;
        return `${owner}.${w.path[w.path.length - 1].target}=${w.value}`;
    });
    flush(ctx, worldState);
    return { ctx, writes };
}

const statusOf = (worldState: any, kind: "quests" | "objectives", name: string) => {
    const nodes = kind === "quests"
        ? worldState.World.quests
        : worldState.World.quests.flatMap((q: any) => q.objectives);
    return evaluateSerializedExpression(worldState, nodes.find((n: any) => n.name === name).variables.find((v: any) => v.target === "Status").value);
};
const goldOf = (worldState: any) =>
    worldState.World.locations[0].variables.find((v: any) => v.target === "Gold").value;
const setStatus = (worldState: any, name: string, value: string) => {
    worldState.World.quests.find((q: any) => q.name === name).variables.find((v: any) => v.target === "Status").value = value;
};

describe("interpreter: quest status statements", () => {

    test("accept on an Unavailable quest does nothing", async () => {
        const { model, worldState } = await load();
        const { writes } = runEvent(model, worldState, "AcceptQ");
        expect(writes).toEqual([]);
        expect(statusOf(worldState, "quests", "Q")).toBe("Unavailable");
    });

    test("accept on an Available quest starts it", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "Q", "Available");
        const { writes } = runEvent(model, worldState, "AcceptQ");
        expect(writes).toEqual(["quest Q.Status=Started"]);
        expect(statusOf(worldState, "quests", "Q")).toBe("Started");
    });

    test("complete needs Started, then runs `on completed` with `this` bound to the quest", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "Q", "Available");
        expect(runEvent(model, worldState, "CompleteQ").writes).toEqual([]); // not Started yet

        setStatus(worldState, "Q", "Started");
        const { writes } = runEvent(model, worldState, "CompleteQ");
        expect(writes).toEqual(["quest Q.Status=Completed", "location Town.Gold=7"]);
        expect(goldOf(worldState)).toBe(7);
    });

    test("fail runs `on failed`, not `on completed`", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "Q", "Started");
        const { writes } = runEvent(model, worldState, "FailQ");
        expect(writes).toEqual(["quest Q.Status=Failed", "location Town.Gold=107"]);
    });

    test("a finished quest accepts nothing further", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "Q", "Completed");
        for (const ev of ["AcceptQ", "CompleteQ", "FailQ"]) {
            expect(runEvent(model, worldState, ev).writes).toEqual([]);
        }
        expect(statusOf(worldState, "quests", "Q")).toBe("Completed");
    });

    test("within one command each statement sees the writes before it", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "Q", "Available");
        const { writes } = runEvent(model, worldState, "AcceptThenComplete");
        // accept applies once (the second accept sees Started and is a no-op), then complete.
        expect(writes).toEqual(["quest Q.Status=Started", "quest Q.Status=Completed", "location Town.Gold=7"]);
    });

    test("an objective completes from its default, with `parent` bound to its quest", async () => {
        const { model, worldState } = await load();
        const { writes } = runEvent(model, worldState, "CompleteO");
        expect(writes).toEqual(["objective O.Status=Completed", "location Town.Gold=8"]);
        expect(statusOf(worldState, "objectives", "O")).toBe("Completed");
        expect(runEvent(model, worldState, "FailO").writes).toEqual([]); // already finished
    });

    test("an objective can fail from its default", async () => {
        const { model, worldState } = await load();
        const { writes } = runEvent(model, worldState, "FailO");
        expect(writes).toEqual(["objective O.Status=Failed", "location Town.Gold=200"]);
    });

    test("two quests that complete each other settle instead of looping", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "A", "Started");
        setStatus(worldState, "B", "Started");
        const { writes } = runEvent(model, worldState, "CompleteA");
        expect(writes).toEqual(["quest A.Status=Completed", "quest B.Status=Completed"]);
    });

    test("the on-completed block shows up as a nested handler frame in the event log", async () => {
        const { model, worldState } = await load();
        setStatus(worldState, "Q", "Started");
        const { ctx } = runEvent(model, worldState, "CompleteQ");
        const log = ctx.events.map((e: any) => e.kind === "handler" ? `handler:${e.label}@${e.depth}` : `${e.kind}@${e.depth}`);
        expect(log).toEqual(["write@0", `handler:on completed quest "Q"@1`, "write@1"]);
    });
});
