import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { nodeToStatePath, resolveVariableContainer, statePathToNode, type StatePath } from "../../src/evaluation/dnd-dsl-state-path.js";
import { evaluateSerializedExpression } from "../../src/evaluation/dnd-dsl-value-evaluator.js";
import type { SerializedModel } from "../../src/evaluation/dnd-dsl-serialized-types.js";

const SOURCE = `
world "W"
faction "Guards"
    let Reputation = 3
    let Stats = object
        let Rank = 2
    end
`;

let services: DndDslServices;
let model: Model;
let served: SerializedModel;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    model = (await parseHelper<Model>(services)(SOURCE, { validation: true })).parseResult.value;
    served = JSON.parse(services.serializer.JsonSerializer.serialize(model, { refText: true }));
});

const REPUTATION: StatePath = [{ kind: "faction", name: "Guards" }, { kind: "variable", target: "Reputation" }];
const RANK: StatePath = [{ kind: "faction", name: "Guards" }, { kind: "variable", target: "Stats" }, { kind: "variable", target: "Rank" }];

describe("faction state paths", () => {
    test("a faction variable's path starts with the faction segment", () => {
        const decl = model.World.factions[0].variables[0];
        expect(nodeToStatePath(decl)).toEqual(REPUTATION);
    });

    test("a variable inside an object on a faction adds one segment per level", () => {
        const stats = model.World.factions[0].variables[1];
        const inner = (stats.value as any).exp.exp.exp.exp.variables[0];
        expect(nodeToStatePath(inner)).toEqual(RANK);
    });

    test("the faction itself addresses as a single segment", () => {
        expect(nodeToStatePath(model.World.factions[0])).toEqual([{ kind: "faction", name: "Guards" }]);
    });

    test("paths resolve back to the same declaration on the live AST", () => {
        expect(statePathToNode(model, REPUTATION)).toBe(model.World.factions[0].variables[0]);
        expect(statePathToNode(model, [{ kind: "faction", name: "Nobody" }])).toBeUndefined();
    });

    test("paths resolve on the served JSON too, and read the current value", () => {
        const node = statePathToNode(served as unknown as Model, REPUTATION) as any;
        expect(evaluateSerializedExpression(served, node.value)).toBe(3);

        node.value = 9;
        expect(evaluateSerializedExpression(served, (statePathToNode(served as unknown as Model, REPUTATION) as any).value)).toBe(9);
        node.value = { $type: "IntVal", val: 3 };
    });

    test("a missing leaf variable can be created on a faction, a missing faction cannot", () => {
        const missingLeaf: StatePath = [{ kind: "faction", name: "Guards" }, { kind: "variable", target: "New" }];
        expect(resolveVariableContainer(model, missingLeaf)?.target).toBe("New");
        const missingFaction: StatePath = [{ kind: "faction", name: "Nobody" }, { kind: "variable", target: "New" }];
        expect(resolveVariableContainer(model, missingFaction)).toBeUndefined();
    });
});
