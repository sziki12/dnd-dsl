import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { BUILTIN_SOURCE, registerBuiltinDocument } from "../../src/builtin-documents.js";

/** Fresh services per call, so no document from an earlier test is in the index. */
async function errorsOf(source: string, withBuiltin = true): Promise<string[]> {
    const services = createDndDslServices(EmptyFileSystem);
    if (withBuiltin) await registerBuiltinDocument(services.shared);
    const document = await parseHelper<Model>(services.DndDsl)(source, { validation: true });
    return [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
}

describe("a fact's host and target kinds follow its type", () => {
    test("a legal fact has no errors", async () => {
        expect(await errorsOf(`
            world "W"
            faction "Guards"
            npc "Ann"
                "Member of" faction "Guards"
        `)).toEqual([]);
    });

    test("a faction cannot be the host of Member of (it starts from npc)", async () => {
        const errors = await errorsOf(`
            world "W"
            faction "Guards"
            faction "Thieves"
                "Member of" faction "Guards"
        `);
        expect(errors.some(m => m.includes("'Member of' cannot start from a faction") && m.includes("npc"))).toBe(true);
    });

    test("an npc cannot be the target of Member of (it points at faction)", async () => {
        const errors = await errorsOf(`
            world "W"
            npc "Ann"
            npc "Bob"
                "Member of" npc "Ann"
        `);
        expect(errors.some(m => m.includes("'Member of' cannot point at a npc") && m.includes("faction"))).toBe(true);
    });
});

describe("duplicate facts", () => {
    test("the same type to the same target twice on one host is an error", async () => {
        const errors = await errorsOf(`
            world "W"
            faction "Guards"
            npc "Ann"
                "Member of" faction "Guards"
                "Member of" faction "Guards"
        `);
        expect(errors.filter(m => m.includes("Duplicate relation 'Member of'"))).toHaveLength(1);
    });

    test("different targets on one host are fine", async () => {
        expect(await errorsOf(`
            world "W"
            faction "Guards"
            faction "Thieves"
            npc "Ann"
                "Member of" faction "Guards"
                "Member of" faction "Thieves"
        `)).toEqual([]);
    });

    test("the same fact on two different hosts is fine", async () => {
        expect(await errorsOf(`
            world "W"
            faction "Guards"
            npc "Ann"
                "Member of" faction "Guards"
            npc "Bob"
                "Member of" faction "Guards"
        `)).toEqual([]);
    });
});

describe("relation types cannot be declared in a world yet", () => {
    test("a declaration is an error", async () => {
        const errors = await errorsOf(`
            world "W"
            relation "Enemy of" from faction to faction
        `);
        expect(errors.some(m => m.includes("Relation types cannot be declared yet"))).toBe(true);
    });

    test("redeclaring a built-in name is caught by the same rule, not left to shadow it", async () => {
        const errors = await errorsOf(`
            world "W"
            relation "Member of" from npc, faction to faction
            faction "Guards"
            npc "Ann"
                "Member of" faction "Guards"
        `);
        expect(errors.some(m => m.includes("Relation types cannot be declared yet"))).toBe(true);
    });

    test("the built-in document itself is not flagged when it is validated", async () => {
        const services = createDndDslServices(EmptyFileSystem);
        const document = await parseHelper<Model>(services.DndDsl)(BUILTIN_SOURCE, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);
        expect(document.parseResult.parserErrors).toEqual([]);
        expect(errors).toEqual([]);
    });
});

describe("a fact with an unresolved type is left to the linker", () => {
    test("one error for the typo, none about its host or target kind", async () => {
        const errors = await errorsOf(`
            world "W"
            faction "Guards"
            faction "Thieves"
                "Memeber of" npc "Ann"
        `);
        expect(errors.some(m => m.includes("Could not resolve reference"))).toBe(true);
        expect(errors.some(m => m.includes("cannot start from") || m.includes("cannot point at"))).toBe(false);
    });
});
