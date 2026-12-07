import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model, RemindStatement } from "../../src/generated/ast.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    const services = createDndDslServices(EmptyFileSystem);
    parse = parseHelper<Model>(services.DndDsl);
});

describe('RemindStatement grammar', () => {

    test('minimal form: label and delay only', async () => {
        const document = await parse(`
            world "Test"
            function calc
            remind "The potion wears off" after 1 hour
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors).toHaveLength(0);

        const stmt = document.parseResult.value.World.functions[0].codeBlock!.code[0] as RemindStatement;
        expect(stmt.$type).toBe('RemindStatement');
        expect(stmt.label).toBe('The potion wears off');
        expect(stmt.delay?.amount.$type).toBeDefined();
        expect(stmt.delay?.unit).toBe('hour');
        expect(stmt.severity).toBeUndefined();
        expect(stmt.pin).toBeUndefined();
        expect(stmt.body).toBeUndefined();
    });

    test('no `after` clause: delay is undefined (fires immediately)', async () => {
        const document = await parse(`
            world "Test"
            function calc
            remind "Gather the party"
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors).toHaveLength(0);

        const stmt = document.parseResult.value.World.functions[0].codeBlock!.code[0] as RemindStatement;
        expect(stmt.label).toBe('Gather the party');
        expect(stmt.delay).toBeUndefined();
    });

    test('no `after`, with severity and an effect body', async () => {
        const document = await parse(`
            world "Test"
            function calc
            remind "Roll initiative" severity urgent do
                let x = 1
            end
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors).toHaveLength(0);

        const stmt = document.parseResult.value.World.functions[0].codeBlock!.code[0] as RemindStatement;
        expect(stmt.delay).toBeUndefined();
        expect(stmt.severity).toBe('urgent');
        expect(stmt.body?.code[0].$type).toBe('VariableDeclaration');
    });

    test('full form: severity, pin, and effect body', async () => {
        const document = await parse(`
            world "Test"
            location "High Castle"
                let Gold = 100
            function calc
            remind "The King expects the party" after 2 days
                severity urgent
                show on location "High Castle"
                do
                    let x = 1
                end
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors).toHaveLength(0);

        const stmt = document.parseResult.value.World.functions[0].codeBlock!.code[0] as RemindStatement;
        expect(stmt.severity).toBe('urgent');
        expect(stmt.pin?.first.$type).toBe('LocationRefItem');
        expect(stmt.body?.code).toHaveLength(1);
    });

    test('placement error: remind inside a Quest objective handler', async () => {
        const document = await parse(`
            world "Test"
            quest "Rising Dead"
                objective "Find the tomb"
                    on completed
                        remind "Too late" after 1 round
        `, { validation: true });
        const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
        expect(errors.some(e => e.message.includes("can only be used inside a function, event, or script body"))).toBe(true);
    });

    test('a bare top-level remind is already a parse error', async () => {
        const document = await parse(`
            world "Test"
            remind "Nope" after 1 round
        `, { validation: true });
        expect(document.parseResult.parserErrors.length).toBeGreaterThan(0);
    });

});
