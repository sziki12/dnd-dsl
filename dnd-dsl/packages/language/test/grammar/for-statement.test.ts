import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { parseHelper } from "langium/test";
import type { ForStatement, Model, PrintStatement } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

function errors(diagnostics: { severity?: number; message: string }[] | undefined) {
    return (diagnostics ?? []).filter(d => d.severity === 1);
}

const FIXTURE = `
    world "T"

    location "Keep"
        exit "gate" to "Village"
        let danger = 1
        sublocations
            location "Cell"
        end

    location "Village"

    quest "Rising Dead"
        let progress = 0
        objective "Find the tomb"

    npc "Aria"
        let trust = 3

    npc "Bram"
        let trust = 7

    state Disposition { Hostile, Neutral, Friendly }
`;

describe('ForStatement grammar - collection kinds parse and link cleanly', () => {

    test('world . npcs (entity collection)', async () => {
        const doc = await parse(`${FIXTURE}\nfunction f\nfor n in world . npcs do\n  print n\nend`, { validation: true });
        expect(errors(doc.diagnostics)).toHaveLength(0);
        const stmt = doc.parseResult.value.World.functions[0].codeBlock!.code[0] as ForStatement;
        expect(stmt.$type).toBe('ForStatement');
        expect(stmt.source?.field).toBe('npcs');
    });

    test('location "X" . sublocations (entity collection)', async () => {
        const doc = await parse(`${FIXTURE}\nfunction f\nfor r in location "Keep" . sublocations do\n  print r\nend`, { validation: true });
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

    test('quest "X" . objectives (entity collection)', async () => {
        const doc = await parse(`${FIXTURE}\nfunction f\nfor o in quest "Rising Dead" . objectives do\n  print o\nend`, { validation: true });
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

    test('state Name . values (record collection, requires the state keyword)', async () => {
        const doc = await parse(`${FIXTURE}\nfunction f\nfor v in state Disposition . values do\n  print v\nend`, { validation: true });
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

    test('location "X" . exits (record collection)', async () => {
        const doc = await parse(`${FIXTURE}\nfunction f\nfor e in location "Keep" . exits do\n  print e\nend`, { validation: true });
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

    test('world . variables (record collection)', async () => {
        const doc = await parse(`world "T"\nlet x = 1\nfunction f\nfor v in world . variables do\n  print v\nend`, { validation: true });
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

});

describe('ForStatement grammar - member access through the loop variable', () => {

    test('x.member on an entity-collection loop variable resolves (the central risk)', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor n in world . npcs do\n  print n . trust\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

    test('set x.member = value on an entity-collection loop variable resolves', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor n in world . npcs do\n  set n . trust = 99\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics)).toHaveLength(0);
    });

    test('x.member on a record-collection loop variable is still a real linking error', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor v in state Disposition . values do\n  print v . anything\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics).length).toBeGreaterThan(0);
    });

    test('a second dot through a loop variable (x.a.b) is a linking error - only one level is supported', async () => {
        const doc = await parse(
            `${FIXTURE}\nfunction f\nfor n in world . npcs do\n  print n . trust . anything\nend`,
            { validation: true },
        );
        expect(errors(doc.diagnostics).length).toBeGreaterThan(0);
    });

});

describe('ForStatement grammar - checkCollectionField validation', () => {

    test('a field that exists on some kind but not this one gives a readable error naming the valid options', async () => {
        // 'sublocations' is a real field (on Location), just not on Npc.
        const doc = await parse(`${FIXTURE}\nfunction f\nfor x in npc "Aria" . sublocations do\n  print x\nend`, { validation: true });
        const found = errors(doc.diagnostics);
        expect(found.some(d => /'sublocations' is not a field on \w+\. Valid options: variables/.test(d.message))).toBe(true);
    });

    test('a word that is not a collection keyword is read as a list-variable member and fails to link', async () => {
        // Since `for x in <list variable>` exists, `npc "Aria" . bogus` is a member chain,
        // not a bad field keyword: still an error, reported by the linker.
        const doc = await parse(`${FIXTURE}\nfunction f\nfor x in npc "Aria" . bogus do\n  print x\nend`, { validation: true });
        expect(doc.parseResult.parserErrors).toEqual([]);
        expect(errors(doc.diagnostics).some(d => /Could not resolve reference.*'bogus'/.test(d.message))).toBe(true);
    });

    test('an unsupported head kind is rejected', async () => {
        const doc = await parse(
            `${FIXTURE}\nevent "Bell"\nfunction f\nfor x in event "Bell" . variables do\n  print x\nend`,
            { validation: true },
        );
        const found = errors(doc.diagnostics);
        expect(found.length).toBeGreaterThan(0);
        expect(found[0].message).toMatch(/needs a location\/npc\/quest\/world\/state\/this\/parent head/);
    });

});

describe('ForStatement grammar - works in a reference-world script body', () => {

    test('for loops inside a script, and links against the separately-parsed world doc', async () => {
        const ws = services.shared.workspace;
        const worldDoc = ws.LangiumDocumentFactory.fromString(FIXTURE, URI.parse('memory://fs/world.dnd'));
        const scriptDoc = ws.LangiumDocumentFactory.fromString(
            `reference world "T"\nfor n in world . npcs do\n  print n . trust\nend`,
            URI.parse('memory://fs/script.dnd'),
        );
        ws.LangiumDocuments.addDocument(worldDoc);
        ws.LangiumDocuments.addDocument(scriptDoc);
        await ws.DocumentBuilder.build([worldDoc, scriptDoc], { validation: true });
        const scriptErrors = errors(scriptDoc.diagnostics);
        await ws.LangiumDocuments.deleteDocument(worldDoc.uri);
        await ws.LangiumDocuments.deleteDocument(scriptDoc.uri);

        expect(scriptDoc.parseResult.parserErrors).toEqual([]);
        expect(scriptErrors).toEqual([]);
        const code = (scriptDoc.parseResult.value as Model).World.script!.code;
        expect(code[0].$type).toBe('ForStatement');
        const printStmt = (code[0] as ForStatement).body[0].code[0] as PrintStatement;
        expect(printStmt.$type).toBe('PrintStatement');
    });

});
