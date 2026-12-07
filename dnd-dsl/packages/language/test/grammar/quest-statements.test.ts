import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model, Objective, Quest, QuestStatements } from "../../src/generated/ast.js";
import { isObjectiveRef, isQuestRef } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

async function check(source: string) {
    const document = await parse(source, { validation: true });
    return {
        model: document.parseResult.value,
        parserErrors: document.parseResult.parserErrors,
        errors: (document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    };
}

const statementsOf = (model: Model): QuestStatements[] =>
    model.World.events[0].codeBlock!.code as QuestStatements[];

describe("quest status statements", () => {

    test("accept / complete / fail parse for a quest, complete / fail for an objective", async () => {
        const { model, parserErrors, errors } = await check(`
            world "T"
            quest "Q"
                objective "O"
            event "E"
                accept quest "Q"
                complete quest "Q"
                fail quest "Q"
                complete objective from quest "Q" -> "O"
                fail objective from quest "Q" -> "O"
        `);
        expect(parserErrors).toHaveLength(0);
        expect(errors).toHaveLength(0);

        const statements = statementsOf(model);
        expect(statements.map(s => s.status)).toEqual(["accept", "complete", "fail", "complete", "fail"]);
        expect(statements.map(s => isQuestRef(s.target))).toEqual([true, true, true, false, false]);
        expect(isObjectiveRef(statements[3].target)).toBe(true);
        expect(statements[0].target.val.ref?.name).toBe("Q");
        expect(statements[3].target.val.ref?.name).toBe("O");
    });

    test("there is no `accept objective`", async () => {
        const { parserErrors } = await check(`
            world "T"
            quest "Q"
                objective "O"
            event "E"
                accept objective "O"
        `);
        expect(parserErrors.length).toBeGreaterThan(0);
    });

    test("an unknown quest is a linking error", async () => {
        const { errors } = await check(`
            world "T"
            quest "Q"
                objective "O"
            event "E"
                accept quest "Nope"
        `);
        expect(errors.some(e => e.includes("Nope"))).toBe(true);
    });
});

describe("on completed / on failed", () => {

    test("both clauses parse on a quest and on an objective, in either order", async () => {
        const { model, parserErrors, errors } = await check(`
            world "T"
            location "Town"
                let Gold = 0
            quest "Q"
                on completed
                    set location "Town" . Gold = 1
                on failed
                    set location "Town" . Gold = 2
                objective "A"
                    on failed
                        set location "Town" . Gold = 3
                    on completed
                        set location "Town" . Gold = 4
        `);
        expect(parserErrors).toHaveLength(0);
        expect(errors).toHaveLength(0);

        const quest: Quest = model.World.quests[0];
        const objective: Objective = quest.objectives[0];
        expect([quest.completed.length, quest.failed.length]).toEqual([1, 1]);
        expect([objective.completed.length, objective.failed.length]).toEqual([1, 1]);
    });

    test("a bare `failed` without `on` is no longer accepted", async () => {
        const { parserErrors } = await check(`
            world "T"
            location "Town"
                let Gold = 0
            quest "Q"
                failed
                    set location "Town" . Gold = 2
                objective "A"
        `);
        expect(parserErrors.length).toBeGreaterThan(0);
    });

    test("`this` and `parent` are legal inside them, for both a quest and an objective", async () => {
        const { parserErrors, errors } = await check(`
            world "T"
            location "Town"
                let Gold = 0
            quest "Q"
                let Reward = 7
                on completed
                    set location "Town" . Gold = this . Reward
                on failed
                    set location "Town" . Gold = this . Reward
                objective "A"
                    on completed
                        set location "Town" . Gold = parent . Reward
                    on failed
                        set location "Town" . Gold = parent . Reward
        `);
        expect(parserErrors).toHaveLength(0);
        expect(errors).toHaveLength(0);
    });

    test("`this` is still rejected outside a handler body", async () => {
        const { errors } = await check(`
            world "T"
            location "Town"
                let Gold = 0
            quest "Q"
                let Reward = 7
                objective "A"
            event "E"
                set location "Town" . Gold = this . Reward
        `);
        expect(errors.some(e => e.includes("'this' can only be used inside"))).toBe(true);
    });
});
