import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { BUILTIN_SOURCE } from "../../src/builtin-documents.js";
import { addBuiltInStatus, isBuiltInStatus } from "../../src/builtin-status.js";
import { nodeToStatePath, statePathToNode, type StatePath } from "../../src/evaluation/dnd-dsl-state-path.js";
import type { SerializedModel, SerializedVariableDecl } from "../../src/evaluation/dnd-dsl-serialized-types.js";
import { evaluateSerializedExpression } from "../../src/evaluation/dnd-dsl-value-evaluator.js";
import {
    DEFAULT_OBJECTIVE_STATUS,
    DEFAULT_QUEST_STATUS,
    OBJECTIVE_STATUSES,
    QUEST_STATUSES,
    STATUS_VARIABLE,
    objectiveStatusPath,
    questStatusPath,
} from "../../src/evaluation/dnd-dsl-status.js";

let dndDslServices: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    dndDslServices = services.DndDsl;
    parse = parseHelper<Model>(dndDslServices);
});

async function parseModel(input: string): Promise<Model> {
    const document = await parse(input);
    return document.parseResult.value;
}

/** The same JSON shape WorldStateService serves as worldState. */
function serialize(model: Model): SerializedModel {
    return JSON.parse(dndDslServices.serializer.JsonSerializer.serialize(model));
}

const statusOf = (variables: SerializedVariableDecl[]) =>
    variables.find(v => (v.target ?? v.name) === STATUS_VARIABLE);

const FIXTURE = `
    world "Test"

    quest "Rising Dead"
        let progress = 1
        objective "Find the tomb"
            let found = false
        objective "Deliver the relic"

    quest "Side Job"
        objective "Talk to the mayor"
`;

describe("the built-in Status declaration", () => {

    test("every quest and objective gets one at its default", async () => {
        const model = serialize(await parseModel(FIXTURE));

        for (const quest of model.World.quests) {
            expect(evaluateSerializedExpression(model, statusOf(quest.variables)?.value)).toBe(DEFAULT_QUEST_STATUS);
            for (const objective of quest.objectives) {
                expect(evaluateSerializedExpression(model, statusOf(objective.variables)?.value)).toBe(DEFAULT_OBJECTIVE_STATUS);
            }
        }
    });

    test("comes after the variables the DM declared", async () => {
        const model = serialize(await parseModel(FIXTURE));

        const quest = model.World.quests[0];
        expect(quest.variables.map(v => v.target)).toEqual(["progress", STATUS_VARIABLE]);
        expect(quest.objectives[0].variables.map(v => v.target)).toEqual(["found", STATUS_VARIABLE]);
    });

    test("is marked built-in, and its address is the one the status machine uses", async () => {
        const ast = await parseModel(FIXTURE);
        const quest = ast.World.quests[0];
        const objective = quest.objectives[0];
        const questStatus = quest.variables.find(v => v.target === STATUS_VARIABLE)!;
        const objectiveStatus = objective.variables.find(v => v.target === STATUS_VARIABLE)!;

        expect(isBuiltInStatus(questStatus)).toBe(true);
        expect(isBuiltInStatus(quest.variables[0])).toBe(false);
        expect(nodeToStatePath(questStatus)).toEqual(questStatusPath("Rising Dead"));
        expect(nodeToStatePath(objectiveStatus)).toEqual(objectiveStatusPath("Rising Dead", "Find the tomb"));
    });

    test("is added once, however often it runs", async () => {
        const ast = await parseModel(FIXTURE);
        addBuiltInStatus(ast);
        addBuiltInStatus(ast);

        for (const quest of ast.World.quests) {
            expect(quest.variables.filter(v => v.target === STATUS_VARIABLE)).toHaveLength(1);
            for (const objective of quest.objectives) {
                expect(objective.variables.filter(v => v.target === STATUS_VARIABLE)).toHaveLength(1);
            }
        }
    });

    test("leaves a Status the source already declares alone", async () => {
        const ast = await parseModel(`
            world "Test"
            quest "Rising Dead"
                let Status = "custom"
                objective "Find the tomb"
        `);

        const matches = ast.World.quests[0].variables.filter(v => v.target === STATUS_VARIABLE);
        expect(matches).toHaveLength(1);
        expect(isBuiltInStatus(matches[0])).toBe(false);
    });

    test("tolerates a world with no quests, and no world at all", async () => {
        expect(() => addBuiltInStatus(undefined)).not.toThrow();
        expect(() => addBuiltInStatus({} as Model)).not.toThrow();
        expect((await parseModel(`world "Test" npc "Gundren"`)).World.quests).toEqual([]);
    });

    test("a saved transition splices into it at the quest and objective paths", async () => {
        const model = serialize(await parseModel(FIXTURE));
        const asModel = model as unknown as Model;

        const questPath: StatePath = questStatusPath("Rising Dead");
        const objectivePath: StatePath = objectiveStatusPath("Rising Dead", "Find the tomb");

        // statePathToNode finding the node is what makes
        // WorldStateService.spliceOverlayValue take its "node exists" branch.
        const questNode = statePathToNode(asModel, questPath) as unknown as SerializedVariableDecl;
        const objectiveNode = statePathToNode(asModel, objectivePath) as unknown as SerializedVariableDecl;
        expect(questNode).toBeDefined();
        expect(objectiveNode).toBeDefined();

        (questNode as { value: unknown }).value = "Started";
        (objectiveNode as { value: unknown }).value = "Completed";

        expect(evaluateSerializedExpression(model, statusOf(model.World.quests[0].variables)!.value)).toBe("Started");
        expect(evaluateSerializedExpression(model, statusOf(model.World.quests[0].objectives[0].variables)!.value)).toBe("Completed");
        // The sibling objective is untouched.
        expect(evaluateSerializedExpression(model, statusOf(model.World.quests[0].objectives[1].variables)!.value)).toBe("Incomplete");
    });
});

describe("builtin status states", () => {

    test("BUILTIN_SOURCE declares exactly the statuses the constants list", async () => {
        const document = await parse(BUILTIN_SOURCE);
        expect(document.parseResult.parserErrors).toHaveLength(0);

        const states = document.parseResult.value.World.states;
        const values = (name: string) => states.find(e => e.name === name)?.values.map(v => v.name);
        expect(values("QuestStatus")).toEqual([...QUEST_STATUSES]);
        expect(values("ObjectiveStatus")).toEqual([...OBJECTIVE_STATUSES]);
    });
});
