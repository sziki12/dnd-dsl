import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";
import type { SerializedModel } from "../../src/evaluation/dnd-dsl-serialized-types.js";
import { buildVariablesRecord } from "../../src/evaluation/dnd-dsl-value-evaluator.js";
import {
    OBJECTIVE_STATUSES,
    QUEST_STATUSES,
    STATUS_VARIABLE,
    isStatusExpressionType,
    statusExpressionHolds,
} from "../../src/evaluation/dnd-dsl-status.js";

const FIXTURE = `
    world "Test"

    location "Town"
        let computed QuestDone = quest completed "A"
        let computed QuestFailed = quest failed "A"
        let computed QuestTaken = quest accepted "A"
        let computed ObjDone = objective completed "A1"
        let computed ObjFailed = objective failed "A1"

    quest "A"
        objective "A1"
        objective "A2"

    quest "B"
        objective "B1"
`;

// Fresh services per load: an objective is not in its document's local scope, so its name is
// resolved through the global index, where an earlier test's document would shadow this one.
async function load(input = FIXTURE, withStatus = true) {
    const dndDslServices = createDndDslServices(EmptyFileSystem).DndDsl;
    const document = await parseHelper<Model>(dndDslServices)(input, { validation: true });
    const problems = [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
    if (problems.length) throw new Error("fixture problems: " + problems.join(" | "));
    const model: SerializedModel = JSON.parse(dndDslServices.serializer.JsonSerializer.serialize(document.parseResult.value));
    if (!withStatus) removeStatus(model);
    return model;
}

function removeStatus(model: SerializedModel) {
    for (const quest of model.World.quests) {
        for (const owner of [quest, ...quest.objectives]) {
            owner.variables = owner.variables.filter(v => (v.target ?? v.name) !== STATUS_VARIABLE);
        }
    }
}

const statusVar = (model: SerializedModel, quest: string, objective?: string) => {
    const q: any = model.World.quests.find(x => x.name === quest);
    const owner = objective ? q.objectives.find((o: any) => o.name === objective) : q;
    return owner.variables.find((v: any) => (v.target ?? v.name) === STATUS_VARIABLE);
};
const setStatus = (model: SerializedModel, value: string, quest: string, objective?: string) => {
    statusVar(model, quest, objective).value = value;
};
const flags = (model: SerializedModel) => buildVariablesRecord(model, model.World.locations[0].variables);

describe("statusExpressionHolds", () => {
    const holds = (type: Parameters<typeof statusExpressionHolds>[0], statuses: readonly string[]) =>
        statuses.filter(s => statusExpressionHolds(type, s));

    test("quest forms over every quest status", () => {
        expect(holds("QuestCompletedExpression", QUEST_STATUSES)).toEqual(["Completed"]);
        expect(holds("QuestFailedExpression", QUEST_STATUSES)).toEqual(["Failed"]);
        expect(holds("QuestAcceptedExpression", QUEST_STATUSES)).toEqual(["Started", "Completed", "Failed"]);
    });

    test("objective forms over every objective status", () => {
        expect(holds("ObjectiveCompletedExpression", OBJECTIVE_STATUSES)).toEqual(["Completed"]);
        expect(holds("ObjectiveFailedExpression", OBJECTIVE_STATUSES)).toEqual(["Failed"]);
    });

    test("no status yet counts as the default of the target's kind", () => {
        expect(statusExpressionHolds("QuestAcceptedExpression", undefined)).toBe(false);
        expect(statusExpressionHolds("ObjectiveCompletedExpression", undefined)).toBe(false);
    });

    test("isStatusExpressionType accepts exactly the five forms", () => {
        for (const t of ["QuestCompletedExpression", "QuestFailedExpression", "QuestAcceptedExpression", "ObjectiveCompletedExpression", "ObjectiveFailedExpression"]) {
            expect(isStatusExpressionType(t)).toBe(true);
        }
        for (const t of ["RefChain", "QuestExpressions", "toString", "", undefined, 3]) {
            expect(isStatusExpressionType(t)).toBe(false);
        }
    });
});

describe("the five forms in the grammar", () => {
    test("parse, link and serialize with their own $type", async () => {
        const model = await load();
        const types = model.World.locations[0].variables.map((v: any) => (unwrapExpression(v.value) as any).$type);
        expect(types).toEqual([
            "QuestCompletedExpression", "QuestFailedExpression", "QuestAcceptedExpression",
            "ObjectiveCompletedExpression", "ObjectiveFailedExpression",
        ]);
    });
});

describe("evaluating against a served worldState", () => {
    test("everything is false while nothing has happened", async () => {
        expect(flags(await load())).toEqual({ QuestDone: false, QuestFailed: false, QuestTaken: false, ObjDone: false, ObjFailed: false });
    });

    test("a quest that is only Available has not been accepted", async () => {
        const model = await load();
        setStatus(model, "Available", "A");
        expect(flags(model).QuestTaken).toBe(false);
    });

    test("Started: accepted, not completed", async () => {
        const model = await load();
        setStatus(model, "Started", "A");
        expect(flags(model)).toMatchObject({ QuestTaken: true, QuestDone: false, QuestFailed: false });
    });

    test("Completed: completed and still accepted", async () => {
        const model = await load();
        setStatus(model, "Completed", "A");
        expect(flags(model)).toMatchObject({ QuestTaken: true, QuestDone: true, QuestFailed: false });
    });

    test("Failed: failed and still accepted", async () => {
        const model = await load();
        setStatus(model, "Failed", "A");
        expect(flags(model)).toMatchObject({ QuestTaken: true, QuestDone: false, QuestFailed: true });
    });

    test("objectives read their own status, independent of the quest's", async () => {
        const model = await load();
        setStatus(model, "Completed", "A", "A1");
        expect(flags(model)).toMatchObject({ ObjDone: true, ObjFailed: false, QuestDone: false });

        setStatus(model, "Failed", "A", "A1");
        expect(flags(model)).toMatchObject({ ObjDone: false, ObjFailed: true });
    });

    test("another quest's or objective's status does not leak in", async () => {
        const model = await load();
        setStatus(model, "Completed", "B");
        setStatus(model, "Completed", "B", "B1");
        setStatus(model, "Completed", "A", "A2");
        expect(flags(model)).toEqual({ QuestDone: false, QuestFailed: false, QuestTaken: false, ObjDone: false, ObjFailed: false });
    });

    test("a quest with no Status variable reads as the defaults instead of throwing", async () => {
        expect(flags(await load(FIXTURE, false))).toEqual({ QuestDone: false, QuestFailed: false, QuestTaken: false, ObjDone: false, ObjFailed: false });
    });
});
