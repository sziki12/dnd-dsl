import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { StateValueRef, Model, RefChain, ReturnStatement, VariableRefItem } from "../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../src/dnd-dsl-module.js";
import { statePathToNode, unwrapExpression, type StatePath } from "../src/evaluation/dnd-dsl-state-path.js";

let parse: ReturnType<typeof parseHelper<Model>>;
let services: DndDslServices;

beforeAll(async () => {
    const created = createDndDslServices(EmptyFileSystem);
    services = created.DndDsl;
    parse = parseHelper<Model>(services);
});

async function parseModel(input: string): Promise<Model> {
    const document = await parse(input, { validation: true });
    const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
    if (errors.length > 0) throw new Error('Unexpected validation errors: ' + errors.map(e => e.message).join(', '));
    return document.parseResult.value;
}

// Two locations that each declare a same-named `Resources.Gold` - variable names are
// NOT required to be unique across the world (checkUniqueNames only covers Location/
// Quest/Event/FunctionDeclaration), so without member-scoping `Gold` would resolve
// ambiguously against Langium's default global scope.
const FIXTURE = `
    world "Test"

    location "High Castle"
        let Resources = object
            let Gold = 2000
        end

    location "Village"
        let Resources = object
            let Gold = 5
        end

    function readHighCastleGold
    return location "High Castle" . Resources . Gold
`;

describe('DndScopeProvider member-access scoping', () => {

    test('a chain segment after a location qualifier resolves to that location\'s own member, not a same-named one elsewhere', async () => {
        const model = await parseModel(FIXTURE);
        const fn = model.World.functions[0];
        const ret = fn.codeBlock!.code[0] as ReturnStatement;
        const chain = unwrapExpression(ret.returnValue as any) as unknown as RefChain;

        expect(chain.$type).toBe('RefChain');
        expect(chain.rest).toHaveLength(2);

        const goldItem = chain.rest[1] as VariableRefItem;
        const goldDecl = goldItem.val.val.ref;

        const expectedPath: StatePath = [
            { kind: 'location', name: 'High Castle' },
            { kind: 'variable', target: 'Resources' },
            { kind: 'variable', target: 'Gold' },
        ];
        const wrongPath: StatePath = [
            { kind: 'location', name: 'Village' },
            { kind: 'variable', target: 'Resources' },
            { kind: 'variable', target: 'Gold' },
        ];

        expect(goldDecl).toBeDefined();
        expect(goldDecl).toBe(statePathToNode(model, expectedPath));
        expect(goldDecl).not.toBe(statePathToNode(model, wrongPath));
    });

    test('an unknown member after a location qualifier is a linking error, not a fallback to a same-named variable elsewhere', async () => {
        const document = await parse(`
            world "Test"

            location "High Castle"
                let Resources = object
                    let Gold = 2000
                end

            location "Village"
                let Silver = 10

            function calc
            return location "High Castle" . Silver
        `, { validation: true });

        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.length).toBeGreaterThan(0);
    });

});

describe('DndScopeProvider member-access from quest / npc heads', () => {

    const ENTITY_FIXTURE = `
        world "Test"

        location "Keep"
            let progress = 999

        quest "Rising Dead"
            let progress = 0
            objective "Find the tomb"

        npc "Aria"
            let trust = 3

        function readQuestProgress
        return quest "Rising Dead" . progress

        function readNpcTrust
        return npc "Aria" . trust
    `;

    function tailDecl(model: Model, fnName: string): any {
        const chain = unwrapExpression(
            (model.World.functions.find(f => f.name === fnName)!.codeBlock!.code[0] as ReturnStatement).returnValue as any,
        ) as unknown as RefChain;
        return (chain.rest[chain.rest.length - 1] as VariableRefItem).val.val.ref;
    }

    test('quest "X" . member resolves to that quest\'s own variable, not a same-named one elsewhere', async () => {
        const model = await parseModel(ENTITY_FIXTURE);
        const decl = tailDecl(model, 'readQuestProgress');
        expect(decl).toBe(statePathToNode(model, [{ kind: 'quest', name: 'Rising Dead' }, { kind: 'variable', target: 'progress' }]));
        expect(decl).not.toBe(statePathToNode(model, [{ kind: 'location', name: 'Keep' }, { kind: 'variable', target: 'progress' }]));
    });

    test('npc "X" . member resolves', async () => {
        const model = await parseModel(ENTITY_FIXTURE);
        const decl = tailDecl(model, 'readNpcTrust');
        expect(decl).toBe(statePathToNode(model, [{ kind: 'npc', name: 'Aria' }, { kind: 'variable', target: 'trust' }]));
    });

    test('an unknown member after a quest qualifier is a linking error', async () => {
        const document = await parse(`
            world "Test"
            quest "Q"
                let progress = 0
            function calc
            return quest "Q" . nonesuch
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.length).toBeGreaterThan(0);
    });

});

describe('DndScopeProvider member access through an entity-aliasing variable', () => {

    const ALIAS_FIXTURE = `
        world "Test"

        location "High Castle"
            let Resources = object
                let Gold = 2000
            end

        quest "Rising Dead"
            let progress = 0
            objective "Find the tomb"

        npc "First NPC"
            let trust = 3

        npc "Second NPC"
            let trust = 99

        function readViaNpcAlias
        let named_npc = npc "First NPC"
        return named_npc . trust

        function readViaLocationAlias
        let named_location = location "High Castle"
        return named_location . Resources . Gold

        function readViaQuestAlias
        let named_quest = quest "Rising Dead"
        return named_quest . progress
    `;

    function tailDeclOfLastStatement(model: Model, fnName: string): any {
        const fn = model.World.functions.find(f => f.name === fnName)!;
        const ret = fn.codeBlock!.code[fn.codeBlock!.code.length - 1] as ReturnStatement;
        const chain = unwrapExpression(ret.returnValue as any) as unknown as RefChain;
        return (chain.rest[chain.rest.length - 1] as VariableRefItem).val.val.ref;
    }

    test('`let named_npc = npc "X"` then `named_npc . member` resolves to that npc\'s own variable', async () => {
        const model = await parseModel(ALIAS_FIXTURE);
        const decl = tailDeclOfLastStatement(model, 'readViaNpcAlias');
        expect(decl).toBe(statePathToNode(model, [{ kind: 'npc', name: 'First NPC' }, { kind: 'variable', target: 'trust' }]));
        expect(decl).not.toBe(statePathToNode(model, [{ kind: 'npc', name: 'Second NPC' }, { kind: 'variable', target: 'trust' }]));
    });

    test('`let named_location = location "X"` then further chaining through the alias resolves the real nested variable', async () => {
        const model = await parseModel(ALIAS_FIXTURE);
        const decl = tailDeclOfLastStatement(model, 'readViaLocationAlias');
        expect(decl).toBe(statePathToNode(model, [
            { kind: 'location', name: 'High Castle' },
            { kind: 'variable', target: 'Resources' },
            { kind: 'variable', target: 'Gold' },
        ]));
    });

    test('`let named_quest = quest "X"` then `named_quest . member` resolves', async () => {
        const model = await parseModel(ALIAS_FIXTURE);
        const decl = tailDeclOfLastStatement(model, 'readViaQuestAlias');
        expect(decl).toBe(statePathToNode(model, [{ kind: 'quest', name: 'Rising Dead' }, { kind: 'variable', target: 'progress' }]));
    });

    test('an unknown member through an entity alias is a linking error', async () => {
        const document = await parse(`
            world "Test"
            npc "X"
                let trust = 3
            function calc
            let named_npc = npc "X"
            return named_npc . nonesuch
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.length).toBeGreaterThan(0);
    });

    test('a member through a `set` write target on an alias resolves to the real entity, not the alias\'s own declaration', async () => {
        const document = await parse(`
            world "Test"
            npc "X"
                let trust = 3
            function calc
            let named_npc = npc "X"
            set named_npc . trust = 10
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors).toEqual([]);

        const model = document.parseResult.value;
        const fn = model.World.functions[0];
        const setStmt = fn.codeBlock!.code[1] as unknown as { target: RefChain };
        const tail = setStmt.target.rest[0] as VariableRefItem;
        expect(tail.val.val.ref).toBe(statePathToNode(model, [{ kind: 'npc', name: 'X' }, { kind: 'variable', target: 'trust' }]));
    });

});

describe('DndScopeProvider StateName::Value scoping', () => {

    test('the value half is scoped to exactly the named state\'s members', async () => {
        const model = await parseModel(`
            world "Test"
            state Disposition { Hostile, Neutral, Friendly }
            state Alarm { Green, Red }
            npc "Aria"
                let mood: Disposition = Disposition::Hostile
        `);
        const ref = unwrapExpression(model.World.npcs[0].variables[0].value) as unknown as StateValueRef;

        const scope = services.references.ScopeProvider.getScope({
            container: ref,
            property: 'value',
            reference: ref.value,
        });
        const names = scope.getAllElements().map(d => d.name).toArray().sort();
        expect(names).toEqual(['Friendly', 'Hostile', 'Neutral']);
    });

});
