import { describe, expect, test } from "vitest";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { loadWorld } from "./harness";

// The harness serializes with stringifyNode, the function WorldStateService uses, so this is the served shape.

const WORLD = `
    world "T"

    let status = QuestStatus::Started

    location "Town"
        let Gold = 1
`;

describe("what the served world says about built-in references", () => {
    test("a built-in state value evaluates to its name", async () => {
        const { worldState } = await loadWorld(WORLD);
        const variable = worldState.World.variables.find((v: any) => v.target === "status");
        expect(evaluateSerializedExpression(worldState, variable.value)).toBe("Started");
    });

    test("every reference in the served world carries its text", async () => {
        const { worldState } = await loadWorld(WORLD);
        const missing: unknown[] = [];
        const walk = (value: any) => {
            if (Array.isArray(value)) value.forEach(walk);
            else if (value && typeof value === "object") {
                if ("$ref" in value && typeof value.$refText !== "string") missing.push(value);
                Object.values(value).forEach(walk);
            }
        };
        walk(worldState);
        expect(missing).toEqual([]);
    });
});
