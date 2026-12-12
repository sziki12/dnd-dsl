import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import type { SerializedModel } from "../../src/evaluation/dnd-dsl-serialized-types.js";
import { STATUS_VARIABLE } from "../../src/evaluation/dnd-dsl-status.js";
import { questDependencies, statusOf, triggeredEventNames } from "../../src/evaluation/dnd-dsl-world-graph.js";

const FIXTURE = `
    world "Test"

    location "Town"
        let Gold = 0

    event "Ambush"
        description "Bandits attack"
        trigger "Alarm"
        when location "Town" . Gold > 1 do
            trigger "Loot"
        otherwise do
            trigger "Alarm"
        end

    event "Alarm"
        description "Bells ring"

    event "Loot"

    event "Quiet"
        on trigger "Ambush" do
            trigger "Loot"
        end

    quest "A"
        description "First"
        objective "A1"
        objective "A2"

    quest "B"
        enabled on quest completed "A" or quest completed "A" and objective failed "A1"
        requirement location "Town" . Gold >= 5 and quest accepted "A"
        objective "B1"

    quest "C"
        enabled on location "Town" . Gold >= 5
        objective "C1"

    quest "D"
        objective "D1"
`;

// Fresh services per load: an objective is not in its document's local scope, so its name is
// resolved through the global index, where an earlier test's document would shadow this one.
async function load(withStatus = true): Promise<SerializedModel> {
    const services = createDndDslServices(EmptyFileSystem).DndDsl;
    const document = await parseHelper<Model>(services)(FIXTURE, { validation: true });
    const problems = [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
    if (problems.length) throw new Error("fixture problems: " + problems.join(" | "));
    const model: SerializedModel = JSON.parse(services.serializer.JsonSerializer.serialize(document.parseResult.value));
    if (!withStatus) {
        for (const quest of model.World.quests) {
            for (const owner of [quest, ...quest.objectives]) {
                owner.variables = owner.variables.filter(v => (v.target ?? v.name) !== STATUS_VARIABLE);
            }
        }
    }
    return model;
}

const event = (model: SerializedModel, name: string) => model.World.events.find(e => e.name === name)!;
const quest = (model: SerializedModel, name: string) => model.World.quests.find(q => q.name === name)!;

describe("triggeredEventNames", () => {
    test("lists direct triggers once each, looking into when/otherwise bodies", async () => {
        const model = await load();
        expect(triggeredEventNames(model, event(model, "Ambush"))).toEqual(["Alarm", "Loot"]);
    });

    test("an event with no body triggers nothing", async () => {
        const model = await load();
        expect(triggeredEventNames(model, event(model, "Alarm"))).toEqual([]);
        expect(triggeredEventNames(model, event(model, "Loot"))).toEqual([]);
    });

    test("handlers hosted on an event are not what the event does", async () => {
        const model = await load();
        expect(triggeredEventNames(model, event(model, "Quiet"))).toEqual([]);
    });
});

describe("questDependencies", () => {
    test("collects quest and objective forms from `enabled`, once each, with the quest to link to", async () => {
        const model = await load();
        expect(questDependencies(model, quest(model, "B").enabled)).toEqual([
            { target: "quest", name: "A", quest: "A", requires: "completed" },
            { target: "objective", name: "A1", quest: "A", requires: "failed" },
        ]);
    });

    test("reads `requirement` the same way and ignores the plain comparison next to it", async () => {
        const model = await load();
        expect(questDependencies(model, quest(model, "B").requirement)).toEqual([
            { target: "quest", name: "A", quest: "A", requires: "accepted" },
        ]);
    });

    test("a condition that only compares variables depends on no quest", async () => {
        const model = await load();
        expect(questDependencies(model, quest(model, "C").enabled)).toEqual([]);
    });

    test("no condition at all", async () => {
        const model = await load();
        expect(questDependencies(model, quest(model, "D").enabled)).toEqual([]);
        expect(questDependencies(model, undefined)).toEqual([]);
    });
});

describe("statusOf", () => {
    test("reads the default and a changed value, for quests and objectives", async () => {
        const model = await load();
        const a = quest(model, "A");
        expect(statusOf(model, a)).toBe("Unavailable");
        expect(statusOf(model, a.objectives[0])).toBe("Incomplete");

        a.variables.find(v => (v.target ?? v.name) === STATUS_VARIABLE)!.value = "Started" as never;
        expect(statusOf(model, a)).toBe("Started");
    });

    test("is undefined when the entity has no Status variable", async () => {
        const model = await load(false);
        expect(statusOf(model, quest(model, "A"))).toBeUndefined();
    });
});
