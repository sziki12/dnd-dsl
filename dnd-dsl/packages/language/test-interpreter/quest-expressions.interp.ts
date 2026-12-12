import { describe, expect, test } from "vitest";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { OBJECTIVE_STATUSES, QUEST_STATUSES } from "@dnd-language/evaluation/dnd-dsl-status.js";
import { flush, interpreter, loadWorld, newCtx, setStatus, setVariable, statusOf, writesOf } from "./harness";

const FORMS = ["QuestDone", "QuestFailed", "QuestTaken", "ObjDone", "ObjFailed"] as const;

const FORMS_WORLD = `
    world "T"
    location "Town"
        let computed QuestDone = quest completed "A"
        let computed QuestFailed = quest failed "A"
        let computed QuestTaken = quest accepted "A"
        let computed ObjDone = objective completed "A1"
        let computed ObjFailed = objective failed "A1"
    quest "A"
        objective "A1"
    quest "B"
        objective "B1"
`;

/** Each form evaluated the way the interpreter does, on the live AST. */
function interpreted(model: any, worldState: any, ctx = newCtx(model, worldState)) {
    const variables = model.World.locations[0].variables;
    return Object.fromEntries(FORMS.map(name => [name, interpreter.evaluateExpression(ctx, variables.find((v: any) => v.target === name).value)]));
}

/** The same forms through the pure evaluator over the served JSON. */
function serialized(worldState: any) {
    const variables = worldState.World.locations[0].variables;
    return Object.fromEntries(FORMS.map(name => [name, evaluateSerializedExpression(worldState, variables.find((v: any) => v.target === name).value)]));
}

describe("the interpreter and the serialized evaluator agree", () => {
    test("on every quest status", async () => {
        const { model, worldState } = await loadWorld(FORMS_WORLD);
        for (const status of QUEST_STATUSES) {
            setStatus(worldState, "quest", "A", status);
            expect(interpreted(model, worldState), status).toEqual(serialized(worldState));
        }
    });

    test("on every objective status", async () => {
        const { model, worldState } = await loadWorld(FORMS_WORLD);
        for (const status of OBJECTIVE_STATUSES) {
            setStatus(worldState, "objective", "A1", status);
            expect(interpreted(model, worldState), status).toEqual(serialized(worldState));
        }
    });

    test("and give the expected answers, not just equal ones", async () => {
        const { model, worldState } = await loadWorld(FORMS_WORLD);
        expect(interpreted(model, worldState)).toEqual({ QuestDone: false, QuestFailed: false, QuestTaken: false, ObjDone: false, ObjFailed: false });

        setStatus(worldState, "quest", "A", "Completed");
        setStatus(worldState, "objective", "A1", "Completed");
        expect(interpreted(model, worldState)).toEqual({ QuestDone: true, QuestFailed: false, QuestTaken: true, ObjDone: true, ObjFailed: false });
    });
});

describe("inside one command", () => {
    test("an expression sees a status written earlier in the same command", async () => {
        const { model, worldState } = await loadWorld(FORMS_WORLD);
        setStatus(worldState, "quest", "A", "Available");
        const ctx = newCtx(model, worldState);
        expect(interpreted(model, worldState, ctx).QuestTaken).toBe(false);

        interpreter.applyStatusAction(ctx, model.World.quests[0], "accept");
        expect(statusOf(worldState, "quest", "A")).toBe("Available"); // nothing flushed yet
        expect(interpreted(model, worldState, ctx).QuestTaken).toBe(true);
    });
});

describe("quest chains through `enabled`", () => {
    const recheck = (model: any, worldState: any) => {
        const ctx = newCtx(model, worldState);
        interpreter.recheckQuestStatuses(ctx);
        const writes = writesOf(ctx);
        flush(ctx, worldState);
        return writes;
    };

    test("`quest completed` unlocks the next quest in the same command", async () => {
        const { model, worldState } = await loadWorld(`
            world "T"
            location "Town"
                let Gold = 0
            quest "A"
                requirement location "Town" . Gold >= 10
                objective "A1"
            quest "B"
                enabled on quest completed "A"
                objective "B1"
        `);
        setStatus(worldState, "quest", "A", "Started");
        expect(recheck(model, worldState)).toEqual([]);
        expect(statusOf(worldState, "quest", "B")).toBe("Unavailable");

        setVariable(worldState, "Town", "Gold", 10);
        expect(recheck(model, worldState)).toEqual(["quest A.Status=Completed", "quest B.Status=Available"]);
    });

    test("it does not matter whether the dependent quest is declared first", async () => {
        const { model, worldState } = await loadWorld(`
            world "T"
            quest "Late"
                enabled on quest completed "Early"
                objective "L1"
            quest "Early"
                requirement true
                objective "E1"
        `);
        setStatus(worldState, "quest", "Early", "Started");
        expect(recheck(model, worldState)).toEqual(["quest Early.Status=Completed", "quest Late.Status=Available"]);
    });

    test("a failed quest does not count as completed", async () => {
        const { model, worldState } = await loadWorld(`
            world "T"
            quest "A"
                objective "A1"
            quest "B"
                enabled on quest completed "A"
                objective "B1"
            quest "OnFail"
                enabled on quest failed "A"
                objective "F1"
        `);
        setStatus(worldState, "quest", "A", "Failed");
        const writes = recheck(model, worldState);
        expect(writes).toContain("quest OnFail.Status=Available");
        expect(writes).not.toContain("quest B.Status=Available");
    });

    test("`quest accepted` unlocks on accept, before the quest is finished", async () => {
        const { model, worldState } = await loadWorld(`
            world "T"
            quest "A"
                objective "A1"
            quest "B"
                enabled on quest accepted "A"
                objective "B1"
        `);
        setStatus(worldState, "quest", "A", "Available");
        expect(recheck(model, worldState)).not.toContain("quest B.Status=Available");

        setStatus(worldState, "quest", "A", "Started");
        expect(recheck(model, worldState)).toEqual(["quest B.Status=Available"]);
    });

    test("`objective completed` unlocks a quest, and `requirement` can wait on one", async () => {
        const { model, worldState } = await loadWorld(`
            world "T"
            location "Town"
                let Gold = 0
            quest "A"
                objective "A1"
                    requirement location "Town" . Gold >= 5
            quest "Next"
                enabled on objective completed "A1"
                objective "N1"
            quest "Wrap"
                requirement objective completed "A1"
                objective "W1"
        `);
        setStatus(worldState, "quest", "A", "Started");
        setStatus(worldState, "quest", "Wrap", "Started");
        expect(recheck(model, worldState)).toEqual([]);

        setVariable(worldState, "Town", "Gold", 5);
        expect(recheck(model, worldState)).toEqual([
            "objective A1.Status=Completed",
            "quest Next.Status=Available",
            "quest Wrap.Status=Completed",
        ]);
    });
});
