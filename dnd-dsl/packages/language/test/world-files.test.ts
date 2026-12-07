import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, URI } from "langium";
import { createDndDslServices, type DndDslServices } from "../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../src/builtin-documents.js";
import { mergeWorldFiles, setWorldName, worldHeader } from "../src/world-files.js";

let services: DndDslServices;
beforeAll(() => { services = createDndDslServices(EmptyFileSystem).DndDsl; });

const FUNCTIONS = `world "W"\nfunction f\n    print 1\n`;
const TOWN = `world "W"\nlocation "Town"\n    let Alarm = 0\n`;

/** Builds a source as the server does and returns the error messages with the line they are on. */
async function errorsOf(source: string): Promise<{ line: number; message: string }[]> {
    const created = createDndDslServices(EmptyFileSystem);
    const workspace = created.shared.workspace;
    const document = workspace.LangiumDocumentFactory.fromString(source, URI.parse("memory://merged/w.dnd"));
    workspace.LangiumDocuments.addDocument(document);
    await registerBuiltinDocument(created.shared);
    await workspace.DocumentBuilder.build([document], { validation: true });
    return [
        ...document.parseResult.parserErrors.map(e => ({ line: e.token?.startLine ?? 0, message: e.message })),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => ({ line: d.range.start.line + 1, message: d.message })),
    ];
}

describe("the header of a world file", () => {
    test("gives the name, where the quoted name sits, and whether it is a script", () => {
        const text = `// intro\nworld "Big Realm"  \nlocation "Town"\n`;
        const header = worldHeader(services, text)!;
        expect(header).toMatchObject({ name: "Big Realm", isReference: false });
        expect(text.slice(header.nameStart, header.end)).toBe('"Big Realm"');
        expect(worldHeader(services, `reference world "W"\nprint 1\n`)).toMatchObject({ name: "W", isReference: true });
    });

    test("is missing from an empty file and from one that starts with something else", () => {
        expect(worldHeader(services, "")).toBeUndefined();
        expect(worldHeader(services, "   \n")).toBeUndefined();
        expect(worldHeader(services, `location "Town"\n`)).toBeUndefined();
    });

    test("is still found when the body of the file has errors", () => {
        expect(worldHeader(services, `world "W"\nlocation\n`)).toMatchObject({ name: "W" });
    });
});

describe("renaming the world in a file", () => {
    test("replaces only the quoted name", () => {
        expect(setWorldName(services, `// a\nworld "Old"   // keep\nlocation "Old"\n`, "New")).toBe(`// a\nworld "New"   // keep\nlocation "Old"\n`);
    });

    test("leaves a file without a header alone", () => {
        expect(setWorldName(services, `location "Town"\n`, "New")).toBe(`location "Town"\n`);
    });
});

describe("gluing the files of a world", () => {
    test("is the files one after the other, each whole", () => {
        const result = mergeWorldFiles(services, "W", [{ file: "a.dnd", text: TOWN }, { file: "b.dnd", text: FUNCTIONS }]);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.merged.text).toBe(`${TOWN}\n${FUNCTIONS}`);
    });

    test("one file is that file", () => {
        const result = mergeWorldFiles(services, "W", [{ file: "a.dnd", text: TOWN }]);
        expect(result.ok && result.merged.text).toBe(TOWN);
    });

    test("finds the file and the line of every line, including a file with comments above its header", () => {
        const third = `// notes\n// more notes\nworld "W"\n\nevent "Wake"\n    print 1\n`;
        const result = mergeWorldFiles(services, "W", [{ file: "a.dnd", text: TOWN }, { file: "b.dnd", text: FUNCTIONS }, { file: "c.dnd", text: third }]);
        if (!result.ok) throw new Error("not merged");
        const { merged } = result;
        const lineOf = (needle: string) => merged.text.split("\n").findIndex(l => l.includes(needle)) + 1;
        expect(merged.fileAt(lineOf('location "Town"'))).toEqual({ file: "a.dnd", line: 2 });
        expect(merged.fileAt(lineOf("function f"))).toEqual({ file: "b.dnd", line: 2 });
        expect(merged.fileAt(lineOf("print 1"))).toEqual({ file: "b.dnd", line: 3 });
        expect(merged.fileAt(lineOf('event "Wake"'))).toEqual({ file: "c.dnd", line: 5 });
    });

    test("reports a file that is not this world, is a script, or has no header, against that file", () => {
        const result = mergeWorldFiles(services, "W", [
            { file: "a.dnd", text: TOWN },
            { file: "other.dnd", text: `world "Other"\n` },
            { file: "script.dnd", text: `reference world "W"\nprint 1\n` },
            { file: "empty.dnd", text: "" },
        ]);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.problems.map(p => p.file)).toEqual(["other.dnd", "script.dnd", "empty.dnd"]);
        expect(result.problems[0].message).toContain('declares world "Other", but this world is "W"');
        expect(result.problems[0].message).toContain('world "W"');
    });

    test("a world without files is a problem", () => {
        const result = mergeWorldFiles(services, "W", []);
        expect(!result.ok && result.problems[0].message).toContain("no .dnd files");
    });
});

describe("the glued source is one world", () => {
    const merged = (...files: string[]) => {
        const result = mergeWorldFiles(services, "W", files.map((text, i) => ({ file: `${i}.dnd`, text })));
        if (!result.ok) throw new Error("not merged");
        return result.merged;
    };

    test("links across the files, and runs the world's own checks over all of them", async () => {
        const source = merged(
            `world "W"\nlet Population = 5\nlocation "Town"\n    exit "Gate" to "Cave"\n    let Alarm = 0\n`,
            `world "W"\nlocation "Cave"\n    exit "Back" to "Town"\nfunction g\n    print world . Population\n    print location "Town" . Alarm\n`,
        );
        expect(await errorsOf(source.text)).toEqual([]);
    });

    test("a world-level `let` or `on` block that starts a file is not taken by the last item of the file before", async () => {
        const first = `world "W"\nlocation "Town"\n    let Alarm = 0\n`;
        const second = `world "W"\nlet Mood = 1\non change location "Town" . Alarm do\n    print 1\nend\nfunction g\n    print world . Mood\n`;
        expect(await errorsOf(merged(first, second).text)).toEqual([]);
        expect(await errorsOf(merged(second, first).text)).toEqual([]);
    });

    test("a file may end in a function body, an event or a quest, however its last statement reads", async () => {
        const endings = [
            `function f\n    print 1\n`,
            `event "E"\n    print 1\n`,
            `function f\n    set world . Mood = 2\n`,
            `function f\n    print world . Mood\n`,
            `quest "Q"\n    objective "O"\n`,
        ];
        for (const ending of endings) {
            const first = `world "W"\nlet Mood = 1\n${ending}`;
            const second = `world "W"\nlocation "Town"\n    let Alarm = 0\nfunction g\n    print world . Mood\n`;
            expect(await errorsOf(merged(first, second).text)).toEqual([]);
        }
    });

    test("a header that names another world is an error in the glued source", async () => {
        const errors = await errorsOf(`world "W"\nlocation "Town"\nworld "Other"\nlocation "Cave"\n`);
        expect(errors.some(e => e.message.includes('says "Other"') && e.message.includes('world "W"'))).toBe(true);
    });

    test("flags a name that two files declare, which neither file shows alone", async () => {
        const a = `world "W"\nlocation "Town"\n`;
        const b = `world "W"\nlocation "Town"\n`;
        expect(await errorsOf(a)).toEqual([]);
        expect(await errorsOf(b)).toEqual([]);
        const errors = await errorsOf(merged(a, b).text);
        expect(errors.some(e => e.message.includes("unique"))).toBe(true);
    });

    test("points an error at the line of the file it is written in", async () => {
        const source = merged(TOWN, `world "W"\n\n\nfunction g\n    print Nope\n`);
        const errors = await errorsOf(source.text);
        expect(errors).toHaveLength(1);
        expect(source.fileAt(errors[0].line)).toEqual({ file: "1.dnd", line: 5 });
    });

    test("an item group split across files keeps each group whole", async () => {
        const source = merged(
            `world "W"\nquest "Q"\n    objective "O"\n`,
            `world "W"\nquest "Q2"\n    objective "O"\n`,
        );
        expect(await errorsOf(source.text)).toEqual([]);
    });
});
