import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

async function errorsOf(body: string): Promise<string[]> {
    const services = createDndDslServices(EmptyFileSystem);
    const document = await parseHelper<any>(services.DndDsl)(`world "T"\n${body}`, { validation: true });
    return [
        ...document.parseResult.parserErrors.map((e: any) => e.message),
        ...(document.diagnostics ?? []).filter((d: any) => d.severity === 1).map((d: any) => d.message),
    ];
}

const NPCS = `
    npc "Ann"
        let Gold = 1
    npc "Bob"
        let Mood = 2
`;

describe("a variable or parameter typed with an entity kind", () => {
    test("links a member any entity of that kind has", async () => {
        expect(await errorsOf(`${NPCS}
            function f
            param who: npc
            let n: npc = npc "Ann"
            print n . Mood
            set who . Gold = 3
        `)).toEqual([]);
    });

    test("a member no entity of that kind has is a linking error", async () => {
        const errors = await errorsOf(`${NPCS}
            function f
            param who: npc
            print who . Nonesuch
        `);
        expect(errors.join()).toContain("Nonesuch");
    });

    test("another kind, a value or a member is reported where it is written", async () => {
        const wrong = (body: string) => errorsOf(`${NPCS}
            quest "Q"
                objective "O"
            function heal
            param who: npc
            print who . Gold
            function f
            param x
            ${body}
        `);
        const EXPECTED = ["Expected an entity of kind 'npc'."];
        for (const body of [
            `let n: npc = quest "Q"`,
            `let n: npc = 5`,
            `let n: npc = npc "Ann" . Gold`,
            `let q: quest = quest "Q"\nlet n: npc = q`,
            `let n: npc = npc "Ann"\nset n = quest "Q"`,
            `call heal with quest "Q"`,
        ]) {
            expect(await wrong(body), body).toEqual(EXPECTED);
        }
    });

    test("what is only known at run time passes", async () => {
        expect(await errorsOf(`${NPCS}
            quest "Q"
                objective "O"
            function heal
            param who: npc
            print who . Gold
            function f
            param x
            let a: npc = x
            let b: npc = a
            set b = npc "Bob"
            let o: objective = quest "Q" . objectives[0]
            call heal with b
            for e in world . npcs do
                call heal with e
            end
        `)).toEqual([]);
    });

    test("saved state cannot be typed", async () => {
        const errors = await errorsOf(`
            npc "Ann"
                let Friend: npc = npc "Ann"
        `);
        expect(errors).toEqual(["Only a local variable or a parameter can be typed 'npc'."]);
    });
});
