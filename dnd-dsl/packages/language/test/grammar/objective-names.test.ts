import { describe, expect, test } from "vitest";
import { AstUtils, EmptyFileSystem, URI } from "langium";
import { parseHelper } from "langium/test";
import type { Model, Objective, ObjectiveCompletedExpression, Quest, QuestStatements } from "../../src/generated/ast.js";
import {
    isObjective, isObjectiveCompletedExpression, isObjectiveFailedExpression, isObjectiveRef, isQuest, isQuestRef, isQuestStatements,
} from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

// Fresh services per case: an objective is found through the global index from outside its quest, where an
// earlier case's document would shadow (or double) this one.
async function open(source: string) {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    return parseHelper<Model>(created.DndDsl)(source, { validation: true });
}

async function errorsFor(source: string): Promise<string[]> {
    const document = await open(source);
    return [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
}

const QUESTS = `
    quest "A"
        objective "Report back"
        objective "Only A"
    quest "B"
        objective "Report back"
        objective "Only B"
`;

const quest = (model: Model, name: string): Quest => model.World.quests.find(q => q.name === name)!;
const objective = (model: Model, questName: string, name: string): Objective =>
    quest(model, questName).objectives.find(o => o.name === name)!;
/** The quest an objective belongs to, by name, so a failing `toBe` never prints an AST. */
const questOf = (target: Objective | undefined) => (target && isObjective(target) ? (target.$container as Quest).name : undefined);

describe("two quests may share an objective name", () => {
    test("the world is valid", async () => {
        expect(await errorsFor(`world "T"${QUESTS}`)).toEqual([]);
    });

    test("a name used twice inside one quest is still an error", async () => {
        const errors = await errorsFor(`
            world "T"
            quest "A"
                objective "Same"
                objective "Same"
        `);
        expect(errors.filter(e => e.includes('Duplicate Objective name "Same"'))).toHaveLength(2);
        expect(errors[0]).toContain("within a quest");
    });
});

describe("a status form that names its quest", () => {
    test("statements and expressions parse and link to that quest's objective", async () => {
        const document = await open(`
            world "T"
            location "Town"
                let computed Done = objective completed quest "B" -> "Report back"
                let computed Lost = objective failed quest "A" -> "Report back"
            ${QUESTS}
            event "E"
                complete objective from quest "B" -> "Report back"
                fail objective from quest "A" -> "Report back"
        `);
        expect(document.parseResult.parserErrors).toEqual([]);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message)).toEqual([]);

        const model = document.parseResult.value;
        const statements = AstUtils.streamAllContents(model).filter(isQuestStatements).toArray();
        expect(statements.map(s => s.status)).toEqual(["complete", "fail"]);
        expect(statements.map(s => isObjectiveRef(s.target))).toEqual([true, true]);
        expect(statements.map(s => s.quest?.val.ref?.name)).toEqual(["B", "A"]);
        expect(statements.map(s => questOf(isObjectiveRef(s.target) ? s.target.val.ref : undefined))).toEqual(["B", "A"]);

        const completed = AstUtils.streamAllContents(model).filter(isObjectiveCompletedExpression).toArray()[0];
        const failed = AstUtils.streamAllContents(model).filter(isObjectiveFailedExpression).toArray()[0];
        expect(questOf(completed.target.val.ref)).toBe("B");
        expect(questOf(failed.target.val.ref)).toBe("A");
        expect(completed.target.val.ref === objective(model, "B", "Report back")).toBe(true);
    });

    test("`complete quest \"Q\"` is the quest, `complete objective from quest \"Q\" -> \"O\"` the objective", async () => {
        const document = await open(`
            world "T"
            ${QUESTS}
            event "E"
                complete quest "A"
                complete objective from quest "A" -> "Only A"
                fail quest "B"
                fail objective from quest "B" -> "Only B"
        `);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1)).toEqual([]);
        const statements: QuestStatements[] = AstUtils.streamAllContents(document.parseResult.value).filter(isQuestStatements).toArray();
        expect(statements.map(s => isQuestRef(s.target))).toEqual([true, false, true, false]);
        expect(statements.map(s => s.quest?.val.ref?.name)).toEqual([undefined, "A", undefined, "B"]);
        expect(statements.map(s => s.target.val.ref?.name)).toEqual(["A", "Only A", "B", "Only B"]);
    });

    test("the bare spelling keeps working in an expression while the name is unique", async () => {
        expect(await errorsFor(`
            world "T"
            location "Town"
                let computed A = objective completed "Only A"
                let computed B = objective failed "Only B"
            ${QUESTS}
            event "E"
                print objective "Only A"
        `)).toEqual([]);
    });

    test("the statements need the quest: the older spellings do not parse", async () => {
        for (const line of ['complete objective "Only A"', 'fail objective "Only B"', 'complete quest "A" -> "Only A"', 'fail quest "B" -> "Only B"']) {
            const document = await open(`
                world "T"
                ${QUESTS}
                event "E"
                    ${line}
            `);
            expect(document.parseResult.parserErrors.length, line).toBeGreaterThan(0);
        }
    });

    test("an objective that belongs to another quest is refused, with the right ones listed", async () => {
        const errors = await errorsFor(`
            world "T"
            ${QUESTS}
            event "E"
                complete objective from quest "A" -> "Only B"
        `);
        expect(errors).toEqual(['"Only B" is not an objective of quest "A". Available: Report back, Only A.']);
    });

    test("an unknown quest in front is an error", async () => {
        const errors = await errorsFor(`
            world "T"
            ${QUESTS}
            event "E"
                fail objective from quest "Nope" -> "Report back"
        `);
        expect(errors.some(e => e.includes("Nope"))).toBe(true);
    });
});

describe("a bare name two quests share", () => {
    test("is an error outside a quest, naming the quests and the spelling to use", async () => {
        const errors = await errorsFor(`
            world "T"
            location "Town"
                let computed Done = objective completed "Report back"
            ${QUESTS}
            event "E"
                print objective "Report back"
        `);
        expect(errors).toHaveLength(2);
        for (const message of errors) {
            expect(message).toBe('"Report back" is an objective of more than one quest: A, B. Write quest "A" -> "Report back" to say which.');
        }
    });

    test("is the quest's own objective inside that quest", async () => {
        const document = await open(`
            world "T"
            quest "A"
                requirement objective completed "Report back"
                objective "Report back"
                    requirement objective failed "Report back"
            quest "B"
                requirement objective completed "Report back"
                objective "Report back"
        `);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message)).toEqual([]);

        const expressions = AstUtils.streamAllContents(document.parseResult.value)
            .filter(node => isObjectiveCompletedExpression(node) || isObjectiveFailedExpression(node)).toArray();
        const owners = expressions.map(e => [AstUtils.getContainerOfType(e, isQuest)?.name, questOf((e as ObjectiveCompletedExpression).target.val.ref)]);
        expect(owners).toEqual([["A", "A"], ["A", "A"], ["B", "B"]]);
    });

    test("is still an error inside a quest that does not have it itself", async () => {
        const errors = await errorsFor(`
            world "T"
            ${QUESTS}
            quest "C"
                requirement objective completed "Report back"
                objective "Mine"
        `);
        expect(errors).toEqual(['"Report back" is an objective of more than one quest: A, B. Write quest "A" -> "Report back" to say which.']);
    });

    test("a step or a quest in front removes the doubt", async () => {
        expect(await errorsFor(`
            world "T"
            ${QUESTS}
            event "E"
                print quest "A" -> "Report back"
                print quest "B" . objectives "Report back"
                complete objective from quest "B" -> "Report back"
        `)).toEqual([]);
    });

    test("two open copies of the same world are not a doubt: the quest is the same", async () => {
        const created = createDndDslServices(EmptyFileSystem);
        const workspace = created.shared.workspace;
        await registerBuiltinDocument(created.shared);
        const source = `world "T"${QUESTS}`;
        const first = workspace.LangiumDocumentFactory.fromString(source, URI.parse("memory://s/world.dnd"));
        const copy = workspace.LangiumDocumentFactory.fromString(source, URI.parse("memory://s/world-copy.dnd"));
        const script = workspace.LangiumDocumentFactory.fromString('reference world "T"\nprint objective "Only A"', URI.parse("memory://s/script.dnd"));
        for (const document of [first, copy, script]) workspace.LangiumDocuments.addDocument(document);
        await workspace.DocumentBuilder.build([first, copy, script], { validation: true });

        expect((script.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message)).toEqual([]);
    });

    test("a script outside every quest needs the quest too", async () => {
        const created = createDndDslServices(EmptyFileSystem);
        const workspace = created.shared.workspace;
        await registerBuiltinDocument(created.shared);
        const world = workspace.LangiumDocumentFactory.fromString(`world "T"${QUESTS}`, URI.parse("memory://s/world.dnd"));
        const script = workspace.LangiumDocumentFactory.fromString(`
            reference world "T"
            print objective "Report back"
            complete objective from quest "B" -> "Report back"
        `, URI.parse("memory://s/script.dnd"));
        workspace.LangiumDocuments.addDocument(world);
        workspace.LangiumDocuments.addDocument(script);
        await workspace.DocumentBuilder.build([world, script], { validation: true });

        const errors = (script.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);
        expect(errors).toEqual(['"Report back" is an objective of more than one quest: A, B. Write quest "A" -> "Report back" to say which.']);
    });
});
