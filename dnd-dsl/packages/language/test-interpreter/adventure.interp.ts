import { describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AdventureError } from "../../../../dnd-dsl-backend/src/adventure/adventure-store";
import { CLIENT, removeFoldersAfterEach, seed, setup, trackFolder, WORLD } from "./adventure-fixture";

removeFoldersAfterEach();

describe("opening a world", () => {
    test("is nothing until something is loaded, then the loaded one", async () => {
        const { adventures, root } = setup();
        expect(adventures.active()).toEqual({ adventure: undefined, world: undefined, loaded: false, sourceFolder: root });
        await adventures.open("Adv", "Other");
        expect(adventures.active()).toEqual({ adventure: "Adv", world: "Other", loaded: true, sourceFolder: root });
    });

    test("switches the served world, tells the pages which one before its state, and forgets the history", async () => {
        const { adventures, commands, served, alarm, setAlarm, sent } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);
        sent.length = 0;

        await adventures.open("Adv", "Other");
        expect(served().World.name).toBe("Other");
        expect(alarm()).toBe(100);
        expect(sent).toEqual(["active Adv/Other", "state"]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
        expect(alarm()).toBe(100);
    });

    test("keeps each world's own saved state", async () => {
        const { adventures, alarm, setAlarm } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);
        await adventures.open("Adv", "Other");
        await adventures.open("Adv", "W");
        expect(alarm()).toBe(5);
    });

    test("a world with an error changes nothing", async () => {
        const { adventures, file, served } = setup();
        await adventures.open("Adv", "W");
        fs.writeFileSync(file("Adv", "Broken.dnd"), "world \"Broken\"\nlocation");
        await expect(adventures.open("Adv", "Broken")).rejects.toThrow();
        expect(adventures.active().world).toBe("W");
        expect(served().World.name).toBe("W");
    });

    test("refuses a missing world and unusable names", async () => {
        const { adventures } = setup();
        await expect(adventures.open("Adv", "Nope")).rejects.toThrow(AdventureError);
        await expect(adventures.open("..", "W")).rejects.toThrow(AdventureError);
    });
});

describe("a new world", () => {
    test("starts as an empty world that parses, in a new or an existing adventure", async () => {
        const { adventures, served, file } = setup();
        await adventures.create({ adventure: "Fresh", world: "Realm" });
        expect(adventures.active()).toMatchObject({ adventure: "Fresh", world: "Realm", loaded: true });
        expect(served().World.name).toBe("Realm");
        expect(fs.existsSync(file("Fresh", "Realm.dnd"))).toBe(true);

        await adventures.create({ adventure: "Adv", world: "Third" });
        expect(served().World.name).toBe("Third");
        expect(adventures.list().find(a => a.name === "Adv")!.worlds).toEqual(["Other", "Third", "W"]);
    });

    test("is refused when the world exists", async () => {
        const { adventures } = setup();
        await expect(adventures.create({ adventure: "Adv", world: "W" })).rejects.toThrow(AdventureError);
    });
});

describe("saving as", () => {
    test("copies the open world with its state, opens the copy, and leaves the original alone", async () => {
        const { adventures, alarm, setAlarm, file } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);

        await adventures.saveAs({ adventure: "Adv", world: "Copy" });
        expect(adventures.active()).toMatchObject({ world: "Copy", loaded: true });
        expect(alarm()).toBe(5);

        await setAlarm(9);
        expect(JSON.parse(fs.readFileSync(file("Adv", "Copy.state.json"), "utf-8")).entries).not.toEqual(
            JSON.parse(fs.readFileSync(file("Adv", "W.state.json"), "utf-8")).entries);
        await adventures.open("Adv", "W");
        expect(alarm()).toBe(5);
    });

    test("needs an open world and a free name", async () => {
        const { adventures } = setup();
        await expect(adventures.saveAs({ adventure: "Adv", world: "Copy" })).rejects.toThrow(AdventureError);
        await adventures.open("Adv", "W");
        await expect(adventures.saveAs({ adventure: "Adv", world: "Other" })).rejects.toThrow(AdventureError);
    });
});

describe("named states", () => {
    test("loading one restores the state it was saved with, persists it, and forgets the history", async () => {
        const { adventures, commands, alarm, setAlarm, sent, file } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);
        adventures.saveState("Five");
        await setAlarm(9);
        await setAlarm(11);
        expect(commands.undo(CLIENT).canUndo).toBe(true);
        await setAlarm(11);
        sent.length = 0;

        adventures.loadState("Five");
        expect(alarm()).toBe(5);
        expect(sent).toEqual(["state"]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
        expect(alarm()).toBe(5);
        const onDisk = JSON.parse(fs.readFileSync(file("Adv", "W.state.json"), "utf-8"));
        expect(Object.values(onDisk.entries)).toContain(5);
    });

    test("a state keeps the clock and the reminders as well", async () => {
        const { adventures, commands, worldState } = setup();
        await adventures.open("Adv", "W");
        await commands.execute({ type: "ADVANCE_TIME", amount: 7, unit: "rounds" });
        adventures.saveState("Seven");
        await commands.execute({ type: "ADVANCE_TIME", amount: 3, unit: "rounds" });
        expect(worldState.clock.now).toBe(10);
        adventures.loadState("Seven");
        expect(worldState.clock.now).toBe(7);
    });

    test("a state saved before a reset brings the old values back", async () => {
        const { adventures, alarm, setAlarm, worldState } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);
        adventures.saveState("Five");
        worldState.resetOverlay();
        expect(alarm()).toBe(0);
        adventures.loadState("Five");
        expect(alarm()).toBe(5);
    });

    test("are listed newest first, kept per world, and replaced when saved under the same name", async () => {
        const { adventures, setAlarm, alarm, file } = setup();
        await adventures.open("Adv", "W");
        adventures.saveState("A");
        await setAlarm(3);
        adventures.saveState("A");
        expect(adventures.listStates().map(s => s.name)).toEqual(["A"]);
        expect(fs.existsSync(file("Adv", "W.states", "A.json"))).toBe(true);

        await adventures.open("Adv", "Other");
        expect(adventures.listStates()).toEqual([]);
        await adventures.open("Adv", "W");
        adventures.loadState("A");
        expect(alarm()).toBe(3);
    });

    test("refuse a missing state, a file that is not a state, and an unusable name", async () => {
        const { adventures, file } = setup();
        await adventures.open("Adv", "W");
        expect(() => adventures.loadState("Nope")).toThrow(AdventureError);
        fs.mkdirSync(file("Adv", "W.states"), { recursive: true });
        fs.writeFileSync(file("Adv", "W.states", "Odd.json"), "[]");
        fs.writeFileSync(file("Adv", "W.states", "Null.json"), "null");
        expect(() => adventures.loadState("Odd")).toThrow(AdventureError);
        expect(() => adventures.loadState("Null")).toThrow(AdventureError);
        expect(() => adventures.saveState("../x")).toThrow(AdventureError);
    });

    test("need an open world", () => {
        const { adventures } = setup();
        expect(() => adventures.saveState("A")).toThrow(AdventureError);
        expect(() => adventures.loadState("A")).toThrow(AdventureError);
        expect(() => adventures.listStates()).toThrow(AdventureError);
    });
});

describe("the source folder", () => {
    test("the world that was open is reopened by a new server, with its state", async () => {
        const first = setup();
        await first.adventures.open("Adv", "W");
        await first.setAlarm(5);

        const second = first.restart();
        expect(second.adventures.active()).toMatchObject({ adventure: "Adv", world: "W", loaded: false });
        await second.adventures.onApplicationBootstrap();
        expect(second.adventures.active()).toMatchObject({ adventure: "Adv", world: "W", loaded: true });
        expect(second.alarm()).toBe(5);
    });

    test("a /parse of a world is remembered like an open", async () => {
        const first = setup();
        await first.adventures.reload("Adv", "Other");
        expect(first.restart().adventures.active()).toMatchObject({ adventure: "Adv", world: "Other" });
    });

    test("a restart with nothing remembered, or with the world gone, stays empty and does not fail", async () => {
        const fresh = setup();
        await fresh.adventures.onApplicationBootstrap();
        expect(fresh.adventures.active().loaded).toBe(false);

        const first = setup();
        await first.adventures.open("Adv", "W");
        fs.rmSync(first.file("Adv", "W.dnd"));
        const second = first.restart();
        await second.adventures.onApplicationBootstrap();
        expect(second.adventures.active().loaded).toBe(false);
    });

    test("with no folder chosen nothing can be listed or opened, and the files have no place", async () => {
        const { adventures, files } = setup({ chooseFolder: false });
        expect(adventures.active()).toEqual({ adventure: undefined, world: undefined, loaded: false, sourceFolder: null });
        expect(() => adventures.list()).toThrow("No source folder");
        await expect(adventures.open("Adv", "W")).rejects.toThrow("No source folder");
        expect(() => files.getStateFilePath("Adv", "W")).toThrow("No source folder");
    });

    test("a remembered folder that has been deleted counts as none", () => {
        const { adventures, root } = setup();
        fs.rmSync(root, { recursive: true, force: true });
        expect(adventures.active().sourceFolder).toBeNull();
        expect(() => adventures.list()).toThrow("No source folder");
    });

    test("another folder unloads the world, forgets it, clears the history and tells the pages", async () => {
        const { adventures, worldState, commands, served, setAlarm, sent, files, file, restart } = setup();
        await adventures.open("Adv", "W");
        await setAlarm(5);
        const stateFile = file("Adv", "W.state.json");
        const before = fs.readFileSync(stateFile, "utf-8");
        const other = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-other-"));
        trackFolder(other);
        sent.length = 0;

        adventures.setSourceFolder(other, false);

        expect(sent).toEqual([`source ${other}`]);
        expect(adventures.active()).toEqual({ adventure: undefined, world: undefined, loaded: false, sourceFolder: other });
        expect(worldState.getModel()).toBeUndefined();
        expect(served().World).toBeUndefined();
        expect(commands.undo(CLIENT).canUndo).toBe(false);
        worldState.persistOverlay();
        expect(fs.readFileSync(stateFile, "utf-8")).toBe(before);
        expect(files.getStateFilePath("Adv", "W")).toBe(path.join(other, "Adv", "W.state.json"));
        expect(adventures.list()).toEqual([]);
        expect(restart().adventures.active()).toEqual({ adventure: undefined, world: undefined, loaded: false, sourceFolder: other });
    });

    test("worlds of the new folder can then be opened", async () => {
        const { adventures, alarm, root } = setup();
        const other = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-other-"));
        trackFolder(other);
        seed(other);
        fs.writeFileSync(path.join(other, "Adv", "W.dnd"), `world "W"
location "Town"
    let Alarm = 77
`);
        await adventures.open("Adv", "W");
        expect(alarm()).toBe(0);

        adventures.setSourceFolder(other, false);
        await adventures.open("Adv", "W");
        expect(alarm()).toBe(77);
        expect(fs.existsSync(path.join(root, "Adv", "W.state.json"))).toBe(false);
    });

    test("choosing the folder that is already chosen changes nothing", async () => {
        const { adventures, root, sent } = setup();
        await adventures.open("Adv", "W");
        sent.length = 0;
        adventures.setSourceFolder(root, false);
        expect(adventures.active().loaded).toBe(true);
        expect(sent).toEqual([]);
    });

    test("refuses a relative path, a file and a missing folder, and creates the missing one when asked", () => {
        const { adventures, root, file } = setup();
        expect(() => adventures.setSourceFolder("relative/folder", false)).toThrow(AdventureError);
        expect(() => adventures.setSourceFolder(undefined as any, false)).toThrow(AdventureError);
        expect(() => adventures.setSourceFolder(file("Adv", "W.dnd"), false)).toThrow(AdventureError);
        const missing = path.join(root, "not", "yet");
        expect(() => adventures.setSourceFolder(missing, false)).toThrow(AdventureError);
        expect(adventures.active().sourceFolder).toBe(root);

        adventures.setSourceFolder(missing, true);
        expect(fs.statSync(missing).isDirectory()).toBe(true);
        expect(adventures.active().sourceFolder).toBe(missing);
    });

    test("lists the folders of a path for the folder browser", () => {
        const { adventures, root } = setup();
        expect(adventures.folders(root)).toMatchObject({ path: root, exists: true, folders: ["Adv"] });
    });
});
