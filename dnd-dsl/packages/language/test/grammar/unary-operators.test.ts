import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

const parse = parseHelper<Model>(createDndDslServices(EmptyFileSystem).DndDsl);

// The tree as text, so a precedence question is one string comparison. Names are not linked, only parsed.
function show(node: any): string {
    switch (node.$type) {
        case "Expression":
        case "GroupedExpression": return show(node.exp);
        case "NotExpression": return `not(${show(node.exp)})`;
        case "MinusExpression": return `-(${show(node.exp)})`;
        case "BoolExpression":
        case "IntExpression": return `(${show(node.left)} ${node.operator} ${show(node.right)})`;
        case "IntToBoolExpression": return `(${show(node.left)} ${node.operator}${node.negated ? " not" : ""} ${show(node.right)})`;
        case "IntVal": return String(node.isNegative ? -node.val : node.val);
        case "BoolVal": return `${node.isNegated ? "not " : ""}${node.val}`;
        case "RefChain": return node.first.val.val.$refText;
        default: return node.$type;
    }
}

async function shapeOf(expression: string): Promise<{ shape: string; type: string; parserErrors: number }> {
    const document = await parse(`world "T"\nlet v = ${expression}`);
    const value = document.parseResult.value.World.variables[0]?.value as any;
    return { shape: value ? show(value) : "", type: unwrap(value)?.$type, parserErrors: document.parseResult.parserErrors.length };
}

const unwrap = (node: any): any => (node?.$type === "Expression" ? unwrap(node.exp) : node);

describe("not", () => {
    test.each([
        ["not (a and b)", "not((a and b))"],
        ["not a", "not(a)"],
        ["not not a", "not(not(a))"],
        ["not a == b", "not((a == b))"],
        ["not a < b", "not((a < b))"],
        ["not a and b", "(not(a) and b)"],
        ["a or not b", "(a or not(b))"],
        ["not a or not b", "(not(a) or not(b))"],
    ])("%s is %s", async (source, expected) => {
        const { shape, parserErrors } = await shapeOf(source);
        expect(parserErrors).toBe(0);
        expect(shape).toBe(expected);
    });

    test("`not true` is a NotExpression, so it binds like `not x` does", async () => {
        const { shape, type } = await shapeOf("not true == false");
        expect(type).toBe("NotExpression");
        expect(shape).toBe("not((true == false))");
    });

    test("`is not` is still the comparison, not a negation of its right side", async () => {
        const { shape, type } = await shapeOf("a is not b");
        expect(type).toBe("IntToBoolExpression");
        expect(shape).toBe("(a is not b)");
    });

    test("a negated literal is still a literal where only an operand fits", async () => {
        expect((await shapeOf("a == not true")).shape).toBe("(a == not true)");
    });

    test("`not` cannot start an operand of a comparison", async () => {
        expect((await shapeOf("a == not b")).parserErrors).toBeGreaterThan(0);
    });
});

describe("unary minus", () => {
    test.each([
        ["-x", "-(x)"],
        ["-(a + b)", "-((a + b))"],
        ["- -x", "-(-(x))"],
        ["1 - -2", "(1 - -2)"],
        ["1 - -x", "(1 - -(x))"],
        ["-x * 2", "(-(x) * 2)"],
        ["2 * -x", "(2 * -(x))"],
        ["-x + 1", "(-(x) + 1)"],
        ["-x < 0", "(-(x) < 0)"],
    ])("%s is %s", async (source, expected) => {
        const { shape, parserErrors } = await shapeOf(source);
        expect(parserErrors).toBe(0);
        expect(shape).toBe(expected);
    });

    test("a negative literal stays an IntVal", async () => {
        const { type, shape } = await shapeOf("-5");
        expect(type).toBe("IntVal");
        expect(shape).toBe("-5");
    });
});
