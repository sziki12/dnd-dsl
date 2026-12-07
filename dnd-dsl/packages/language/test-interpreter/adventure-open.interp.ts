import { describe, expect, test } from "vitest";
import * as fs from "node:fs";
import { AdventureError } from "../../../../dnd-dsl-backend/src/adventure/adventure-store";
import { removeFoldersAfterEach, setup } from "./adventure-fixture";

removeFoldersAfterEach();

describe("opening an adventure", () => {
    test("opens the world that was open last when it is of that adventure", async () => {
        const first = setup();
        await first.adventures.open("Adv", "W");
        const second = first.restart();
        await second.adventures.open("Adv");
        expect(second.adventures.active()).toMatchObject({ adventure: "Adv", world: "W", loaded: true });
    });

    test("opens the first world by name when none was open in it", async () => {
        const { adventures, file } = setup();
        fs.mkdirSync(file("Fresh"));
        fs.writeFileSync(file("Fresh", "Zed.dnd"), `world "Zed"\n`);
        fs.writeFileSync(file("Fresh", "Alpha.dnd"), `world "Alpha"\n`);
        await adventures.open("Adv", "Other");
        await adventures.open("Fresh");
        expect(adventures.active()).toMatchObject({ adventure: "Fresh", world: "Alpha" });
    });

    test("falls back to the first world when the remembered one is gone", async () => {
        const { adventures, file } = setup();
        await adventures.open("Adv", "W");
        fs.rmSync(file("Adv", "W.dnd"));
        expect(adventures.defaultWorld("Adv")).toBe("Other");
    });

    test("naming a world still opens that one, in the same adventure, whatever is open", async () => {
        const { adventures, setAlarm, alarm } = setup();
        await adventures.open("Adv");
        await adventures.open("Adv", "Other");
        expect(adventures.active().world).toBe("Other");
        await setAlarm(7);
        await adventures.open("Adv", "W");
        await adventures.open("Adv", "Other");
        expect(alarm()).toBe(7);
    });

    test("refuses an adventure that is not there or has no worlds", async () => {
        const { adventures, file } = setup();
        fs.mkdirSync(file("Empty"));
        await expect(adventures.open("Nope")).rejects.toThrow(AdventureError);
        await expect(adventures.open("Empty")).rejects.toThrow("has no worlds yet");
        await expect(adventures.open("..")).rejects.toThrow(AdventureError);
    });
});

describe("the locations of the other worlds", () => {
    const withLocations = (context: ReturnType<typeof setup>) => {
        fs.writeFileSync(context.file("Adv", "Deep.dnd"), `world "Deep"
location "Dungeon"
    sublocations
        location "Gate"
        location "Hall"
    end
location "Town"
`);
        fs.mkdirSync(context.file("Adv", "Split"));
        fs.writeFileSync(context.file("Adv", "Split", "a.dnd"), `world "Split"\nlocation "North"\n`);
        fs.writeFileSync(context.file("Adv", "Split", "b.dnd"), `world "Split"\n\nlocation "South"\n`);
        return context;
    };

    test("are listed with the file and line of each, nested as written, leaving out the one that is skipped", async () => {
        const context = withLocations(setup());
        const outline = await context.adventures.outline("Adv", "W");
        const by = Object.fromEntries(outline.map(w => [w.world, w]));
        expect(Object.keys(by)).toEqual(["Deep", "Other", "Split"]);
        expect(by.Deep.locations).toEqual([
            { name: "Dungeon", file: "Deep.dnd", line: 2, children: [
                { name: "Gate", file: "Deep.dnd", line: 4, children: [] },
                { name: "Hall", file: "Deep.dnd", line: 5, children: [] },
            ] },
            { name: "Town", file: "Deep.dnd", line: 7, children: [] },
        ]);
        expect(by.Split.locations.map(l => [l.name, l.file, l.line])).toEqual([["North", "a.dnd", 2], ["South", "b.dnd", 3]]);
    });

    test("says why a world has none when it cannot be read, and still gives the others", async () => {
        const context = withLocations(setup());
        fs.writeFileSync(context.file("Adv", "Broken.dnd"), `world "Broken"\nlocation\n`);
        const outline = await context.adventures.outline("Adv", undefined);
        const broken = outline.find(w => w.world === "Broken")!;
        expect(broken.locations).toEqual([]);
        expect(broken.problem).toBeTruthy();
        expect(outline.find(w => w.world === "Deep")!.locations).toHaveLength(2);
    });

    test("refuses an adventure that is not there", async () => {
        const { adventures } = setup();
        await expect(adventures.outline("Nope", undefined)).rejects.toThrow(AdventureError);
    });
});

describe("the files of every world", () => {
    test("come with their text, from the file service the editor asks", () => {
        const { files } = setup();
        const worlds = files.readAdventureFiles("Adv");
        expect(worlds.map(w => w.world)).toEqual(["Other", "W"]);
        expect(worlds[1].files[0]).toMatchObject({ name: "W.dnd" });
        expect(worlds[1].files[0].content).toContain('world "W"');
    });
});
