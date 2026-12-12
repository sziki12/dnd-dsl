import { describe, expect, test } from "vitest";
import * as fs from "node:fs";
import { variableOf } from "./harness";
import { removeFoldersAfterEach, setup, WORLD } from "./adventure-fixture";

removeFoldersAfterEach();

const FIRST = `world "Split"\nlet Mood = 1\nlocation "Town"\n    exit "Gate" to "Cave"\n    let Alarm = 0\n`;
const PLAIN = `world "Split"\nlet Mood = 1\nlocation "Town"\n    let Alarm = 0\n`;
const SECOND = `world "Split"\nlocation "Cave"\n    exit "Back" to "Town"\nfunction bump\n    set location "Town" . Alarm = location "Town" . Alarm + 1\n`;

function setupSplit(files: Record<string, string> = { "a-map.dnd": FIRST, "b-code.dnd": SECOND }) {
    const context = setup();
    fs.mkdirSync(context.file("Adv", "Split"), { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(context.file("Adv", "Split", name), text);
    return context;
}

/** The messages a failed load reports: one per problem for a world that does not check out. */
async function errorsOf(promise: Promise<unknown>): Promise<string[]> {
    try {
        await promise;
    } catch (e: any) {
        return (e.diagnostics ?? [{ message: e.message }]).map((d: any) => d.message);
    }
    return [];
}

describe("a world of several files", () => {
    test("loads as one world, with its source glued, and its state kept beside the folder", async () => {
        const { adventures, served, worldState, commands, file } = setupSplit();
        await adventures.open("Adv", "Split");
        expect(served().World.locations.map((l: any) => l.name)).toEqual(["Town", "Cave"]);
        expect(served().World.name).toBe("Split");
        expect(worldState.getWorldSource()).toBe(`${FIRST}\n${SECOND}`);

        await commands.execute({ type: "CALL_FUNCTION", functionName: "bump", args: [] });
        expect(variableOf(served(), "Town", "Alarm")).toBe(1);
        expect(fs.existsSync(file("Adv", "Split.state.json"))).toBe(true);
        expect(fs.existsSync(file("Adv", "Split", "Split.state.json"))).toBe(false);
    });

    test("is listed with the other worlds", () => {
        const { adventures } = setupSplit();
        expect(adventures.list()[0].worlds).toEqual(["Other", "Split", "W"]);
    });

    test("the order of the files does not change what the world is", async () => {
        const forward = setupSplit({ "a.dnd": FIRST, "b.dnd": SECOND });
        await forward.adventures.open("Adv", "Split");
        const backward = setupSplit({ "a.dnd": SECOND, "b.dnd": FIRST });
        await backward.adventures.open("Adv", "Split");
        const names = (c: typeof forward) => c.served().World.locations.map((l: any) => l.name).sort();
        expect(names(backward)).toEqual(names(forward));
        expect(variableOf(backward.served(), "Town", "Alarm")).toBe(0);
    });

    test("a name declared in two files is refused, naming the file and line of each", async () => {
        const { adventures } = setupSplit({ "a.dnd": PLAIN, "b.dnd": `world "Split"\nlocation "Town"\n` });
        const errors = await errorsOf(adventures.open("Adv", "Split"));
        expect(errors.some(m => m.startsWith("a.dnd:3:") && m.includes("unique"))).toBe(true);
        expect(errors.some(m => m.startsWith("b.dnd:2:") && m.includes("unique"))).toBe(true);
        expect(adventures.active().loaded).toBe(false);
    });

    test("a mistake in the second file is reported at its own line", async () => {
        const { adventures } = setupSplit({ "a.dnd": PLAIN, "b.dnd": `world "Split"\n\nfunction broken\n    print Nope\n` });
        const errors = await errorsOf(adventures.open("Adv", "Split"));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^b\.dnd:4: /);
    });

    test("a file that names another world is refused, with the line to write", async () => {
        const { adventures } = setupSplit({ "a.dnd": FIRST, "b.dnd": `world "WorldName"\n` });
        const errors = await errorsOf(adventures.open("Adv", "Split"));
        expect(errors).toEqual([`b.dnd: The file declares world "WorldName", but this world is "Split". Change the line to: world "Split"`]);
    });

    test("a one-file world has to name itself the same way", async () => {
        const { adventures, file } = setup();
        fs.writeFileSync(file("Adv", "Wrong.dnd"), `world "WorldName"\n`);
        const errors = await errorsOf(adventures.open("Adv", "Wrong"));
        expect(errors[0]).toContain(`Wrong.dnd: The file declares world "WorldName", but this world is "Wrong"`);
    });

    test("a script file or an empty file in the folder is refused", async () => {
        const { adventures } = setupSplit({ "a.dnd": FIRST, "b.dnd": `reference world "Split"\nprint 1\n`, "c.dnd": "" });
        const errors = await errorsOf(adventures.open("Adv", "Split"));
        expect(errors.map(m => m.split(":")[0])).toEqual(["b.dnd", "c.dnd"]);
    });

    test("a file that starts with a world-level `let` is not taken by the location that ends the file before", async () => {
        const { adventures, served } = setupSplit({
            "a.dnd": `world "Split"\nlocation "Town"\n    let Alarm = 0\n`,
            "b.dnd": `world "Split"\nlet Mood = 3\nfunction f\n    print world . Mood\n`,
        });
        await adventures.open("Adv", "Split");
        expect(served().World.variables.map((v: any) => v.target)).toContain("Mood");
        expect(served().World.locations[0].variables.map((v: any) => v.target)).toEqual(["Alarm"]);
    });

    test("Save As copies every file with its own world line, and the copy is a world of its own", async () => {
        const { adventures, served, file } = setupSplit();
        await adventures.open("Adv", "Split");
        await adventures.saveAs({ adventure: "Adv", world: "Twin" });
        expect(fs.readFileSync(file("Adv", "Twin", "a-map.dnd"), "utf-8").startsWith(`world "Twin"`)).toBe(true);
        expect(fs.readFileSync(file("Adv", "Twin", "b-code.dnd"), "utf-8").startsWith(`world "Twin"`)).toBe(true);
        expect(fs.readFileSync(file("Adv", "Split", "a-map.dnd"), "utf-8")).toBe(FIRST);
        expect(served().World.name).toBe("Twin");
        expect(served().World.locations).toHaveLength(2);
    });

    test("Save As of a one-file world rewrites its world line", async () => {
        const { adventures, served, file } = setup();
        await adventures.open("Adv", "W");
        await adventures.saveAs({ adventure: "Adv", world: "Copy" });
        expect(fs.readFileSync(file("Adv", "Copy.dnd"), "utf-8").startsWith(`world "Copy"`)).toBe(true);
        expect(served().World.name).toBe("Copy");
    });

    test("a new file turns a one-file world into a folder, and the world, its state and its other files carry on", async () => {
        const { adventures, files, alarm, setAlarm, file, served } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);

        expect(files.addWorldFile("Adv", "W", "extra")).toBe("extra.dnd");
        expect(fs.existsSync(file("Adv", "W.dnd"))).toBe(false);
        expect(fs.existsSync(file("Adv", "W", "W.dnd"))).toBe(true);

        fs.appendFileSync(file("Adv", "W", "extra.dnd"), `location "Annex"\n`);
        await adventures.open("Adv", "W");
        // The files are read in the order of their names ("extra.dnd" comes before "W.dnd").
        expect(served().World.locations.map((l: any) => l.name)).toEqual(["Annex", "Town"]);
        expect(alarm()).toBe(5);
    });

    test("the world source is the glued text, and a one-file world's source is its file", async () => {
        const { adventures, worldState } = setup();
        await adventures.open("Adv", "W");
        expect(worldState.getWorldSource()).toBe(WORLD);
    });
});
