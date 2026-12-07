import { describe, expect, test } from "vitest";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    location "Town"
        let A = true
        let B = false
        let N = 5
        let computed NotAnd = not (this . A and this . B)
        let computed NotBoth = not this . A and not this . B
        let computed NotCompare = not this . N == 3
        let computed NotCompareSame = not this . N == 5
        let computed NotLiteral = not true
        let computed NotNothing = not this . N / 0
        let computed Neg = -this . N
        let computed NegGroup = -(this . N + 2)
        let computed Mix = 10 - -this . N * 2
        let computed NegText = -"x"
        let computed Literal = -5
`;

const NAMES = ["NotAnd", "NotBoth", "NotCompare", "NotCompareSame", "NotLiteral", "NotNothing", "Neg", "NegGroup", "Mix", "NegText", "Literal"];

describe("`not` and unary `-` agree between the interpreter and the serialized evaluator", () => {
    test("values and precedence", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        const ctx = newCtx(model, worldState);
        const declaration = (world: any, name: string) => world.World.locations[0].variables.find((v: any) => v.target === name).value;

        const live = Object.fromEntries(NAMES.map(name => [name, interpreter.evaluateExpression(ctx, declaration(model, name))]));
        const served = Object.fromEntries(NAMES.map(name => [name, evaluateSerializedExpression(worldState, declaration(worldState, name))]));

        expect(live).toEqual({
            NotAnd: true,
            NotBoth: false,
            NotCompare: true,
            NotCompareSame: false,
            NotLiteral: false,
            NotNothing: true,
            Neg: -5,
            NegGroup: -7,
            Mix: 20,
            NegText: undefined,
            Literal: -5,
        });
        expect(served).toEqual(live);
    });
});
