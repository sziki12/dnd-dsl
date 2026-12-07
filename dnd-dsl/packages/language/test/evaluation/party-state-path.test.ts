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
party "Heroes"
    let Gold = 3
    let Stats = object
        let Level = 2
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

const GOLD: StatePath = [{ kind: "party", name: "Heroes" }, { kind: "variable", target: "Gold" }];
const LEVEL: StatePath = [{ kind: "party", name: "Heroes" }, { kind: "variable", target: "Stats" }, { kind: "variable", target: "Level" }];

describe("party state paths", () => {
    test("a party variable's path starts with the party segment", () => {
        expect(nodeToStatePath(model.World.parties[0].variables[0])).toEqual(GOLD);
    });

    test("a variable inside an object on a party adds one segment per level", () => {
        const stats = model.World.parties[0].variables[1];
        const inner = (stats.value as any).exp.exp.exp.exp.variables[0];
        expect(nodeToStatePath(inner)).toEqual(LEVEL);
    });

    test("the party itself addresses as a single segment", () => {
        expect(nodeToStatePath(model.World.parties[0])).toEqual([{ kind: "party", name: "Heroes" }]);
    });

    test("paths resolve back to the same declaration on the live AST", () => {
        expect(statePathToNode(model, GOLD)).toBe(model.World.parties[0].variables[0]);
        expect(statePathToNode(model, [{ kind: "party", name: "Nobody" }])).toBeUndefined();
    });

    test("paths resolve on the served JSON too, and read the current value", () => {
        const node = statePathToNode(served as unknown as Model, GOLD) as any;
        expect(evaluateSerializedExpression(served, node.value)).toBe(3);

        node.value = 9;
        expect(evaluateSerializedExpression(served, (statePathToNode(served as unknown as Model, GOLD) as any).value)).toBe(9);
        node.value = { $type: "IntVal", val: 3 };
    });

    test("a missing leaf variable can be created on a party, a missing party cannot", () => {
        const missingLeaf: StatePath = [{ kind: "party", name: "Heroes" }, { kind: "variable", target: "New" }];
        expect(resolveVariableContainer(model, missingLeaf)?.target).toBe("New");
        const missingParty: StatePath = [{ kind: "party", name: "Nobody" }, { kind: "variable", target: "New" }];
        expect(resolveVariableContainer(model, missingParty)).toBeUndefined();
    });
});
