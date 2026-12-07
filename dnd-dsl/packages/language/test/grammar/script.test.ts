import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { parseHelper } from "langium/test";
import type { Model, RefChain, SetStatement, VariableRefItem } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

describe('reference-world script grammar', () => {

    test('a `reference world` header + statements parses as a World node', async () => {
        const doc = await parse(`
            reference world "MyWorld"
            set npc "The Captain" . mood = 5
            trigger "The Bell"
        `, { validation: false });
        expect(doc.parseResult.parserErrors.map(e => e.message)).toEqual([]);
        const world = doc.parseResult.value.World;
        expect(world.isReference).toBe(true);
        expect(world.name).toBe('MyWorld');
        expect(world.script?.code.map(c => c.$type)).toEqual(['SetStatement', 'EventTrigger']);
    });

    test('a normal world still parses with isReference falsy', async () => {
        const doc = await parse(`world "W" location "L" let x = 1`, { validation: true });
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(doc.parseResult.value.World.isReference).toBeFalsy();
        expect(doc.parseResult.value.World.script).toBeUndefined();
    });

    test('`set <RefChain> = <expr>` parses inside a function body', async () => {
        const doc = await parse(`
            world "W"
            location "Keep" let alarm = 0
            function f
                set location "Keep" . alarm = 3
        `, { validation: true });
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        const set = doc.parseResult.value.World.functions[0].codeBlock!.code[0] as SetStatement;
        expect(set.$type).toBe('SetStatement');
        expect(set.target.$type).toBe('RefChain');
    });

});

describe('reference-world script links against a separately-parsed world', () => {

    const WORLD = `
        world "MyWorld"
        location "High Castle"
            let DangerLevel = 100
        function Bump
            param n
            return n + 1
        event "The Bell"
        state Disposition { Hostile, Neutral, Friendly }
        npc "The Captain"
            let mood: Disposition = Disposition::Neutral
    `;

    async function buildScript(scriptSource: string) {
        const ws = services.shared.workspace;
        const worldDoc = ws.LangiumDocumentFactory.fromString(WORLD, URI.parse('memory://s/world.dnd'));
        const scriptDoc = ws.LangiumDocumentFactory.fromString(scriptSource, URI.parse('memory://s/script.dnd'));
        ws.LangiumDocuments.addDocument(worldDoc);
        ws.LangiumDocuments.addDocument(scriptDoc);
        await ws.DocumentBuilder.build([worldDoc, scriptDoc], { validation: true });
        const errors = (scriptDoc.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);
        await ws.LangiumDocuments.deleteDocument(worldDoc.uri);
        await ws.LangiumDocuments.deleteDocument(scriptDoc.uri);
        return { model: scriptDoc.parseResult.value as Model, parserErrors: scriptDoc.parseResult.parserErrors, errors };
    }

    test('location / event / function / state refs all resolve, zero diagnostics', async () => {
        const { model, parserErrors, errors } = await buildScript(`
            reference world "MyWorld"
            set location "High Castle" . DangerLevel = 5
            trigger "The Bell"
            let doubled = call Bump with 2
            set npc "The Captain" . mood = Disposition::Hostile
        `);
        expect(parserErrors.map(e => e.message)).toEqual([]);
        expect(errors).toEqual([]);

        const setStmt = model.World.script!.code[0] as SetStatement;
        const chain = setStmt.target as RefChain;
        const tail = chain.rest[chain.rest.length - 1] as VariableRefItem;
        expect(tail.val.val.ref?.target).toBe('DangerLevel');
    });

    test('an unknown entity ref is a linking error', async () => {
        const { errors } = await buildScript(`
            reference world "MyWorld"
            trigger "No Such Event"
        `);
        expect(errors.length).toBeGreaterThan(0);
    });

    test('remind in a script body is allowed', async () => {
        const { errors } = await buildScript(`
            reference world "MyWorld"
            remind "check the gate" after 1 hour
        `);
        expect(errors.filter(m => m.includes('remind'))).toEqual([]);
    });

    test('a state value from another state is still rejected', async () => {
        const { errors } = await buildScript(`
            reference world "MyWorld"
            set npc "The Captain" . mood = Disposition::Nope
        `);
        expect(errors.length).toBeGreaterThan(0);
    });

});
