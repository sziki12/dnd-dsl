import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";
import { parseReferenceFromSerializedModel, serializedRefName } from "../../src/evaluation/dnd-dsl-reference.js";
import { evaluateSerializedExpression } from "../../src/evaluation/dnd-dsl-value-evaluator.js";
import type { SerializedLocation, SerializedModel, SerializedRef } from "../../src/evaluation/dnd-dsl-serialized-types.js";

const SOURCE = `
world "W"
state Mood { Calm, Angry }
let builtin = QuestStatus::Started
let own = Mood::Angry
location "Town"
    let mood : Mood = Mood::Calm
`;

let services: DndDslServices;
let model: Model;
let served: SerializedModel;
let plain: SerializedModel;

beforeAll(async () => {
    const created = createDndDslServices(EmptyFileSystem);
    services = created.DndDsl;
    await registerBuiltinDocument(created.shared);
    const document = await parseHelper<Model>(services)(SOURCE, { validation: true });
    expect(document.diagnostics?.filter(d => d.severity === 1)).toEqual([]);
    model = document.parseResult.value;
    // The same call stringifyNode (cli/src/main.ts) makes; the interpreter harness covers stringifyNode itself.
    served = JSON.parse(services.serializer.JsonSerializer.serialize(model, { refText: true }));
    plain = JSON.parse(services.serializer.JsonSerializer.serialize(model));
});

const variable = (json: SerializedModel, name: string) =>
    (json.World.variables as { target: string; value: unknown }[]).find(v => v.target === name)!;

/** Every `{ $ref }` object anywhere in the JSON. */
function refsIn(value: unknown, found: SerializedRef[] = []): SerializedRef[] {
    if (Array.isArray(value)) value.forEach(item => refsIn(item, found));
    else if (value && typeof value === "object") {
        if ("$ref" in value) found.push(value as SerializedRef);
        Object.values(value).forEach(item => refsIn(item, found));
    }
    return found;
}

describe("served JSON keeps the name of every reference", () => {
    test("each $ref carries its $refText, including a reference into the built-in document", () => {
        const refs = refsIn(served);
        expect(refs.length).toBeGreaterThan(0);
        expect(refs.filter(ref => typeof ref.$refText !== "string")).toEqual([]);
        expect(refs.some(ref => ref.$ref.startsWith("memory://builtin/"))).toBe(true);
    });

    test("without refText a built-in reference is written with no name at all", () => {
        const builtin = refsIn(plain).filter(ref => ref.$ref.startsWith("memory://builtin/"));
        expect(builtin.length).toBeGreaterThan(0);
        expect(builtin.every(ref => ref.$refText === undefined)).toBe(true);
    });
});

describe("evaluating state values from the served JSON", () => {
    test("a built-in state value is its name (it was undefined before refText)", () => {
        expect(evaluateSerializedExpression(served, variable(served, "builtin").value)).toBe("Started");
    });

    test("a value of the world's own state is its name", () => {
        expect(evaluateSerializedExpression(served, variable(served, "own").value)).toBe("Angry");
    });

    test("JSON serialized without refText still evaluates the world's own state through its path", () => {
        expect(evaluateSerializedExpression(plain, variable(plain, "own").value)).toBe("Angry");
    });
});

describe("serializedRefName", () => {
    const valueRef = (json: SerializedModel, name: string) =>
        ((variable(json, name).value as any).exp.exp.exp.exp.value) as SerializedRef;

    test("names a built-in target from its text", () => {
        expect(serializedRefName(served, valueRef(served, "builtin"))).toBe("Started");
    });

    test("names a target in the same document, with or without text", () => {
        expect(serializedRefName(served, valueRef(served, "own"))).toBe("Angry");
        expect(serializedRefName(plain, valueRef(plain, "own"))).toBe("Angry");
    });

    test("no reference gives no name", () => {
        expect(serializedRefName(served, undefined)).toBeUndefined();
    });
});

describe("resolving a serialized reference", () => {
    test("a reference into another document is undefined, not an error", () => {
        const ref: SerializedRef = { $ref: "memory://builtin/status.dnd#/World/states@0/values@2" };
        expect(parseReferenceFromSerializedModel(served, ref)).toBeUndefined();
    });

    test("a malformed reference with no $ref is undefined, not a TypeError", () => {
        expect(parseReferenceFromSerializedModel(served, {} as SerializedRef)).toBeUndefined();
    });

    test("a reference in the same document still resolves", () => {
        const ref: SerializedRef = { $ref: "#/World/locations@0" };
        expect(parseReferenceFromSerializedModel<SerializedLocation>(served, ref)?.name).toBe("Town");
    });
});
