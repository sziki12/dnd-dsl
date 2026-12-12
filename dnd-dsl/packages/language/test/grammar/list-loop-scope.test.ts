import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    parse = parseHelper<Model>(createDndDslServices(EmptyFileSystem).DndDsl);
});

function errors(diagnostics: { severity?: number; message: string }[] | undefined) {
    return (diagnostics ?? []).filter(d => d.severity === 1);
}

const FIXTURE = `
    world "T"
    state Disposition { Hostile, Neutral }
    npc "A"
        let items = [object let label = "sword" end]
        let moods: Disposition[] = [Disposition::Hostile]
        let tags = ["x"]
`;

describe('member access through a loop variable over a list', () => {

    test('x.member over a plain list links (elements may be records)', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor i in npc "A" . items do\n  print i . label\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics)).toEqual([]);
    });

    test('x.member over a state list is a real linking error (elements are state names)', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor m in npc "A" . moods do\n  print m . anything\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics).length).toBeGreaterThan(0);
    });

    test('a bare loop variable over a list is fine (no member access)', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor t in npc "A" . tags do\n  print t\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics)).toEqual([]);
    });

    test('a loop variable over a local list variable', async () => {
        const doc = await parse(
            `world "T"\nfunction f\nlet names = ["a", "b"]\nfor n in names do\n  print n\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics)).toEqual([]);
    });

});
