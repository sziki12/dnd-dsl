import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model, Npc } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";
import { nodeToStatePath, resolveVariableContainer, statePathToNode, type StatePath } from "../../src/evaluation/dnd-dsl-state-path.js";
import { evaluateSerializedExpression } from "../../src/evaluation/dnd-dsl-value-evaluator.js";
import { factionsOf, findRelation, membersOf, refName } from "../../src/evaluation/dnd-dsl-relations.js";
import type { SerializedModel } from "../../src/evaluation/dnd-dsl-serialized-types.js";

const SOURCE = `
world "W"
faction "Guards"
faction "Thieves"
npc "Ann"
    let Rank = 1
    "Member of" faction "Guards"
        let Standing = 2
        let Detail = object
            let Rank = 3
        end
    "Member of" faction "Thieves"
npc "Bob"
    "Member of" faction "Guards"
npc "Cid"

event "E"
    print relation npc "Ann" "Member of" faction "Guards"
    print relation npc "Cid" "Member of" faction "Guards"
    print relation npc "Ann" "Member of" faction "Guards" . Standing
`;

let model: Model;
let served: SerializedModel;

beforeAll(async () => {
    const services: DndDslServices = createDndDslServices(EmptyFileSystem).DndDsl;
    await registerBuiltinDocument(services.shared);
    const document = await parseHelper<Model>(services)(SOURCE, { validation: true });
    const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
    if (errors.length > 0) throw new Error("fixture: " + errors.map(e => e.message).join(", "));
    model = document.parseResult.value;
    served = JSON.parse(services.serializer.JsonSerializer.serialize(model, { refText: true }));
});

const ann = () => model.World.npcs[0] as Npc;
const FACT: StatePath[number] = { kind: "relation", predicate: "Member of", targetKind: "faction", targetName: "Guards" };
const ANN = { kind: "npc", name: "Ann" } as const;
const STANDING: StatePath = [ANN, FACT, { kind: "variable", target: "Standing" }];
const DETAIL_RANK: StatePath = [ANN, FACT, { kind: "variable", target: "Detail" }, { kind: "variable", target: "Rank" }];

describe("relation state paths", () => {
    test("a fact variable addresses as host, fact, variable", () => {
        expect(nodeToStatePath(ann().relations[0].variables[0])).toEqual(STANDING);
    });

    test("a variable nested in an object on a fact adds one segment per level", () => {
        const detail = ann().relations[0].variables[1];
        const inner = (detail.value as any).exp.exp.exp.exp.variables[0];
        expect(nodeToStatePath(inner)).toEqual(DETAIL_RANK);
    });

    test("the fact itself addresses as host plus its relation segment", () => {
        expect(nodeToStatePath(ann().relations[0])).toEqual([ANN, FACT]);
    });

    test("a host variable stays one segment under the host, whatever facts it has", () => {
        expect(nodeToStatePath(ann().variables[0])).toEqual([ANN, { kind: "variable", target: "Rank" }]);
    });

    test("paths resolve back to the same nodes on the live AST", () => {
        expect(statePathToNode(model, STANDING)).toBe(ann().relations[0].variables[0]);
        expect(statePathToNode(model, [ANN, FACT])).toBe(ann().relations[0]);
        expect(statePathToNode(model, DETAIL_RANK)).toBeDefined();
    });

    test("a path through a fact that is not written does not resolve", () => {
        expect(statePathToNode(model, [{ kind: "npc", name: "Cid" }, FACT, { kind: "variable", target: "Standing" }])).toBeUndefined();
        expect(statePathToNode(model, [ANN, { ...FACT, targetName: "Nobody" }])).toBeUndefined();
        expect(statePathToNode(model, [ANN, { ...FACT, predicate: "Enemy of" }])).toBeUndefined();
        expect(statePathToNode(model, [FACT])).toBeUndefined();
    });

    test("the same paths resolve on the served JSON, where the type is only its text", () => {
        const node = statePathToNode(served as unknown as Model, STANDING) as any;
        expect(evaluateSerializedExpression(served, node.value)).toBe(2);
        expect(statePathToNode(served as unknown as Model, [ANN, FACT])).toBeDefined();
    });

    test("a missing leaf variable is creatable, its fact is not", () => {
        const fresh: StatePath = [ANN, FACT, { kind: "variable", target: "New" }];
        expect(resolveVariableContainer(model, fresh)?.target).toBe("New");
        expect(resolveVariableContainer(model, [ANN, { ...FACT, targetName: "Nobody" }, { kind: "variable", target: "New" }])).toBeUndefined();
    });
});

describe("relation helpers", () => {
    test("refName reads a live reference and a served one alike", () => {
        expect(refName(model, ann().relations[0].predicate)).toBe("Member of");
        expect(refName(served as unknown as Model, (served.World as any).npcs[0].relations[0].predicate)).toBe("Member of");
    });

    test("findRelation matches on type, target kind and target name", () => {
        expect(findRelation(model, ann(), "Member of", "faction", "Guards")).toBe(ann().relations[0]);
        expect(findRelation(model, ann(), "Member of", "faction", "Thieves")).toBe(ann().relations[1]);
        expect(findRelation(model, ann(), "Member of", "npc", "Guards")).toBeUndefined();
        expect(findRelation(model, ann(), "Enemy of", "faction", "Guards")).toBeUndefined();
    });

    test("factionsOf lists an npc's factions in source order, on both shapes", () => {
        expect(factionsOf(model, ann())).toEqual(["Guards", "Thieves"]);
        expect(factionsOf(model, model.World.npcs[2] as Npc)).toEqual([]);
        expect(factionsOf(served as unknown as Model, (served.World as any).npcs[0])).toEqual(["Guards", "Thieves"]);
    });

    test("membersOf scans the npcs", () => {
        expect(membersOf(model, "Guards")).toEqual(["Ann", "Bob"]);
        expect(membersOf(model, "Thieves")).toEqual(["Ann"]);
        expect(membersOf(served as unknown as Model, "Guards")).toEqual(["Ann", "Bob"]);
        expect(membersOf(model, "Nobody")).toEqual([]);
    });
});

describe("a relation query on the served JSON", () => {
    const printed = () => {
        const event = (served.World as any).events[0];
        return event.codeBlock.code.map((s: any) => evaluateSerializedExpression(served, s.value));
    };

    test("existence is true for a written fact and false for any other", () => {
        expect(printed().slice(0, 2)).toEqual([true, false]);
    });

    test("a variable tail reads the fact's current value", () => {
        expect(printed()[2]).toBe(2);
        const node = statePathToNode(served as unknown as Model, STANDING) as any;
        node.value = 8;
        expect(printed()[2]).toBe(8);
        node.value = { $type: "IntVal", val: 2 };
    });
});
