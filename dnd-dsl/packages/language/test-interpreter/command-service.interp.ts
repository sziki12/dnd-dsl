import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { interpreter, variableOf } from "./harness";
import { WorldStateService } from "../../../../dnd-dsl-backend/src/world-state/world-state.service";
import { CommandService } from "../../../../dnd-dsl-backend/src/command/command.service";

// The real WorldStateService + CommandService + interpreter over a temp world file: checks
// that every command path runs the automatic quest pass and folds it into ONE history entry.

const WORLD = `
world "T"

location "Town"
    let Gold = 0

function ping
return 1

event "Begin"
    accept quest "Auto"

quest "Unlock"
    enabled on location "Town" . Gold >= 10
    objective "UO"

quest "Auto"
    requirement true
    on completed
        set location "Town" . Gold = 7
    objective "AO"
`;

const CHAIN_WORLD = `
world "T"

location "Town"
    let Gold = 0

quest "A"
    enabled on location "Town" . Gold >= 1
    requirement true
    on completed
        set location "Town" . Gold = 5
    objective "A1"

quest "B"
    enabled on quest completed "A"
    objective "B1"
`;

const WATCH_WORLD = `
world "T"

location "Town"
    let Gold = 0

quest "A"
    on change quest "A" . Status to "Completed" do
        set location "Town" . Gold = 42
    end
    requirement true
    objective "A1"
`;

const ACCESS_WORLD = `
world "T"

location "Town"
    let Items = [10, 20, 30]

location "Hall"
    on change objective "O" . Status to "Completed" do
        set location "Town" . Items[0] = 42
    end

quest "Q"
    objective "O"
        requirement true
`;

const PATH_WORLD = `
world "T"

location "Town"
    let Items = [10, 20, 30]

location "Hall"
    on change quest "Q" -> "O" . Status to "Completed" do
        set location "Town" . Items[0] = 42
    end
    on change quest "Q" . objectives "P" . Status to "Completed" do
        set location "Town" . Items[1] = 43
    end

quest "Q"
    objective "O"
    objective "P"
`;

const SHARED_WORLD = `
world "T"

location "Town"
    let Items = [10, 20, 30]
    let AFlag = false
    let BFlag = false
    let computed ADone = objective completed quest "A" -> "Report back"
    let computed BDone = objective completed quest "B" -> "Report back"

location "Hall"
    on change quest "A" -> "Report back" . Status to "Completed" do
        set location "Town" . Items[0] = 42
    end
    on change quest "B" -> "Report back" . Status to "Completed" do
        set location "Town" . Items[1] = 43
    end

quest "A"
    on completed
        fail objective from quest "A" -> "Report back"
    objective "Report back"

quest "B"
    objective "Report back"
`;

const SUBLOCATION_WORLD = `
world "T"

location "Dungeon 1"
    sublocations
        location "Entrance"
            let Torches = 1
    end

location "Dungeon 2"
    sublocations
        location "Entrance"
            let Torches = 2
    end

location "Barrel Room"
    sublocations
        location "Barrel"
            let Water = 5
    end

location "Watch"
    let Log = [0, 0]
    on change location "Dungeon 1" -> "Entrance" . Torches to 5 do
        set location "Watch" . Log[0] = 1
    end
    on change location "Dungeon 2" -> "Entrance" . Torches to 5 do
        set location "Watch" . Log[1] = 1
    end
`;

const GOLD = [{ kind: "location", name: "Town" }, { kind: "variable", target: "Gold" }] as const;
const CLIENT = "test-client";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function setup(world = WORLD, savedState?: unknown) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-cmd-"));
    dirs.push(dir);
    const dnd = path.join(dir, "World.dnd");
    const state = path.join(dir, "World.state.json");
    fs.writeFileSync(dnd, world);
    if (savedState !== undefined) fs.writeFileSync(state, JSON.stringify(savedState));

    const worldState = new WorldStateService(interpreter);
    await worldState.loadFromFile(dnd, state);
    const gateway = { broadcastState: () => undefined, isController: () => true };
    const commands = new CommandService(worldState, interpreter, gateway as any);

    const questStatus = (name: string) =>
        evaluateSerializedExpression(worldState.getWorldState(), worldState.getWorldState().World.quests.find((q: any) => q.name === name).variables.find((v: any) => v.target === "Status").value);
    const gold = () => variableOf(worldState.getWorldState(), "Town", "Gold");
    const overlayKeys = () => Object.keys(worldState.getOverlay()).map(k => JSON.parse(k).map((s: any) => s.target ?? s.name).join("."));
    return { worldState, commands, questStatus, gold, overlayKeys, stateFile: state };
}

describe("the status defaults are derived, not stored", () => {
    test("nothing is in the overlay or on disk until something actually changes", async () => {
        const { worldState, questStatus, stateFile } = await setup();
        expect(questStatus("Auto")).toBe("Unavailable");
        expect(questStatus("Unlock")).toBe("Unavailable");
        expect(worldState.getOverlay()).toEqual({});
        expect(fs.existsSync(stateFile)).toBe(false);
    });
});

describe("a plain write", () => {
    test("unlocks quests in the same command and undo/redo treat it as one step", async () => {
        const { commands, questStatus, gold, overlayKeys } = await setup();

        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GOLD] as any, newValue: 10 });
        expect(gold()).toBe(10);
        expect(questStatus("Unlock")).toBe("Available"); // Gold >= 10
        expect(questStatus("Auto")).toBe("Available");   // no `enabled` clause
        expect(overlayKeys().sort()).toEqual(["Auto.Status", "Town.Gold", "Unlock.Status"]);

        const undone = commands.undo(CLIENT);
        expect(undone.canUndo).toBe(false); // exactly one history entry for all of it
        expect(gold()).toBe(0);
        expect(questStatus("Unlock")).toBe("Unavailable");
        expect(questStatus("Auto")).toBe("Unavailable");

        commands.redo(CLIENT);
        expect(gold()).toBe(10);
        expect(questStatus("Unlock")).toBe("Available");
    });

    test("only real transitions reach the overlay and the state file", async () => {
        const { commands, overlayKeys, stateFile } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GOLD] as any, newValue: 3 });

        // Gold changed, Auto unlocked (no `enabled`), Unlock did not (Gold < 10).
        expect(overlayKeys().sort()).toEqual(["Auto.Status", "Town.Gold"]);
        const onDisk = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
        expect(Object.keys(onDisk.entries)).toHaveLength(2);
    });
});

describe("an event that starts a quest", () => {
    test("the quest starts, completes and runs its block inside the one command, and undo reverts it as one", async () => {
        const { commands, questStatus, gold } = await setup();
        await commands.execute({ type: "ASSIGN_RUNTIME_VARIABLE", variableName: "x", newValue: 1 }); // Auto -> Available
        expect(questStatus("Auto")).toBe("Available");

        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Begin" });
        expect(questStatus("Auto")).toBe("Completed"); // accept -> Started, then `requirement true` finishes it
        expect(gold()).toBe(7);                         // its `on completed` block ran

        commands.undo(CLIENT);
        expect(questStatus("Auto")).toBe("Available");
        expect(gold()).toBe(0);

        commands.redo(CLIENT);
        expect(questStatus("Auto")).toBe("Completed");
        expect(gold()).toBe(7);

        commands.undo(CLIENT);
        const first = commands.undo(CLIENT);
        expect(first.canUndo).toBe(false);
        expect(questStatus("Auto")).toBe("Unavailable");
    });
});

describe("a quest chain", () => {
    test("accepting A completes it and unlocks B in one command, and undo reverts all of it as one step", async () => {
        const { commands, questStatus, gold } = await setup(CHAIN_WORLD);

        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GOLD] as any, newValue: 1 }); // A -> Available
        expect(questStatus("A")).toBe("Available");
        expect(questStatus("B")).toBe("Unavailable");

        await commands.execute({ type: "RUN_SCRIPT", source: 'accept quest "A"' });
        expect(questStatus("A")).toBe("Completed"); // accepted, then `requirement true` finished it
        expect(gold()).toBe(5);                     // its `on completed` block ran
        expect(questStatus("B")).toBe("Available"); // `enabled on quest completed "A"`

        const undone = commands.undo(CLIENT);
        expect(undone.canUndo).toBe(true); // only the script was undone, not the Gold write
        expect(questStatus("A")).toBe("Available");
        expect(questStatus("B")).toBe("Unavailable");
        expect(gold()).toBe(1);

        commands.redo(CLIENT);
        expect(questStatus("A")).toBe("Completed");
        expect(questStatus("B")).toBe("Available");
    });
});

describe("set on Status", () => {
    const UNLOCK_STATUS = [{ kind: "quest", name: "Unlock" }, { kind: "variable", target: "Status" }] as const;

    test("a script can force a status, and undo puts it back", async () => {
        const { commands, questStatus } = await setup();
        await commands.execute({ type: "RUN_SCRIPT", source: 'set quest "Unlock" . Status = "Started"' });
        expect(questStatus("Unlock")).toBe("Started");

        const undone = commands.undo(CLIENT);
        expect(undone.canUndo).toBe(false);
        expect(questStatus("Unlock")).toBe("Unavailable");
    });

    test("an invalid value in a script is refused and commits nothing", async () => {
        const { commands, questStatus, overlayKeys } = await setup();
        await expect(commands.execute({ type: "RUN_SCRIPT", source: 'set quest "Unlock" . Status = "Bogus"' })).rejects.toThrow(/not a quest status/);
        expect(questStatus("Unlock")).toBe("Unavailable");
        expect(overlayKeys()).toEqual([]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
    });

    test("the UI's ASSIGN_VARIABLE takes a valid status and refuses an invalid one", async () => {
        const { commands, questStatus } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...UNLOCK_STATUS] as any, newValue: "Available" });
        expect(questStatus("Unlock")).toBe("Available");

        await expect(commands.execute({ type: "ASSIGN_VARIABLE", path: [...UNLOCK_STATUS] as any, newValue: "Bogus" })).rejects.toThrow(/not a quest status/);
        expect(questStatus("Unlock")).toBe("Available");
        expect(commands.undo(CLIENT).canUndo).toBe(false); // only the first write made an entry
    });

    test("`on change quest \"A\" . Status` fires when the automatic pass finishes the quest, inside the one command", async () => {
        const { commands, questStatus, gold } = await setup(WATCH_WORLD);
        await commands.execute({ type: "ASSIGN_RUNTIME_VARIABLE", variableName: "x", newValue: 1 }); // A -> Available
        expect(gold()).toBe(0);

        await commands.execute({ type: "RUN_SCRIPT", source: 'accept quest "A"' });
        expect(questStatus("A")).toBe("Completed");
        expect(gold()).toBe(42);

        commands.undo(CLIENT);
        expect(questStatus("A")).toBe("Available");
        expect(gold()).toBe(0);
    });

    test("forcing A to Completed runs its block and unlocks the quest waiting on it, as one undoable step", async () => {
        const { commands, questStatus, gold } = await setup(CHAIN_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set quest "A" . Status = "Completed"' });
        expect(questStatus("A")).toBe("Completed");
        expect(gold()).toBe(5);                     // A's `on completed` block ran
        expect(questStatus("B")).toBe("Available"); // `enabled on quest completed "A"`

        const undone = commands.undo(CLIENT);
        expect(undone.canUndo).toBe(false);
        expect(questStatus("A")).toBe("Unavailable");
        expect(questStatus("B")).toBe("Unavailable");
        expect(gold()).toBe(0);
    });

    test("and when a script sets it directly", async () => {
        const { commands, questStatus, gold } = await setup(WATCH_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set quest "A" . Status = "Completed"' });
        expect(questStatus("A")).toBe("Completed");
        expect(gold()).toBe(42);
    });
});

describe("collection access", () => {
    const items = (worldState: any) => variableOf(worldState.getWorldState(), "Town", "Items");

    test("`set list[i]` is one history entry, and undo puts the list back", async () => {
        const { commands, worldState } = await setup(ACCESS_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set location "Town" . Items[1] = 77' });
        expect(items(worldState)).toEqual([10, 77, 30]);

        const undone = commands.undo(CLIENT);
        expect(undone.canUndo).toBe(false);
        expect(items(worldState)).toEqual([10, 20, 30]);

        commands.redo(CLIENT);
        expect(items(worldState)).toEqual([10, 77, 30]);
    });

    test("an index outside the list fails the script and commits nothing", async () => {
        const { commands, worldState, overlayKeys } = await setup(ACCESS_WORLD);
        await expect(commands.execute({ type: "RUN_SCRIPT", source: 'set location "Town" . Items[7] = 1' })).rejects.toThrow(/outside the list/);
        expect(items(worldState)).toEqual([10, 20, 30]);
        expect(overlayKeys()).toEqual([]);
    });

    test("`on change objective \"O\" . Status` fires when the automatic pass completes the objective", async () => {
        const { commands, worldState } = await setup(ACCESS_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: "print 1" }); // Q becomes Available
        await commands.execute({ type: "RUN_SCRIPT", source: 'accept quest "Q"' });
        expect(items(worldState)).toEqual([42, 20, 30]);

        commands.undo(CLIENT);
        expect(items(worldState)).toEqual([10, 20, 30]);
    });

    test("and when a script reaches the objective through its quest by position or by name", async () => {
        for (const source of ['set quest "Q" . objectives[0] . Status = "Completed"', 'set quest "Q" . objectives["O"] . Status = "Completed"']) {
            const { commands, worldState } = await setup(ACCESS_WORLD);
            await commands.execute({ type: "RUN_SCRIPT", source });
            expect(items(worldState)).toEqual([42, 20, 30]);

            const undone = commands.undo(CLIENT);
            expect(undone.canUndo).toBe(false);
            expect(items(worldState)).toEqual([10, 20, 30]);
        }
    });

    test("a name that is not there fails the script with the names that are, and commits nothing", async () => {
        const { commands, overlayKeys } = await setup(ACCESS_WORLD);
        await expect(commands.execute({ type: "RUN_SCRIPT", source: 'let wanted = "Nope"\nprint quest "Q" . objectives[wanted]' }))
            .rejects.toThrow(/There is no item named "Nope" in '\.objectives'\. Available: O/);
        expect(overlayKeys()).toEqual([]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
    });

    test("and when a script sets the objective's status directly", async () => {
        const { commands, worldState } = await setup(ACCESS_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set objective "O" . Status = "Completed"' });
        expect(items(worldState)).toEqual([42, 20, 30]);
    });
});

describe("a step down to a child", () => {
    const items = (worldState: any) => variableOf(worldState.getWorldState(), "Town", "Items");

    test("a handler declared on a stepped target fires however the objective is reached", async () => {
        const reaches = [
            'set objective "O" . Status = "Completed"',
            'set quest "Q" -> "O" . Status = "Completed"',
            'set quest "Q" . objectives "O" . Status = "Completed"',
            'set quest "Q" . objectives[0] . Status = "Completed"',
            'set quest "Q" . objectives["O"] . Status = "Completed"',
        ];
        for (const source of reaches) {
            const { commands, worldState } = await setup(PATH_WORLD);
            await commands.execute({ type: "RUN_SCRIPT", source });
            expect(items(worldState), source).toEqual([42, 20, 30]);

            const undone = commands.undo(CLIENT);
            expect(undone.canUndo, source).toBe(false);
            expect(items(worldState), source).toEqual([10, 20, 30]);
        }
    });

    test("the selector spelling of the other objective reaches its own handler", async () => {
        const { commands, worldState } = await setup(PATH_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set quest "Q" -> "P" . Status = "Completed"' });
        expect(items(worldState)).toEqual([10, 43, 30]);
    });

    test("a name that is not a child of the head fails before anything runs", async () => {
        const { commands, overlayKeys } = await setup(PATH_WORLD);
        await expect(commands.execute({ type: "RUN_SCRIPT", source: 'print location "Town" -> "Hall"' })).rejects.toThrow();
        expect(overlayKeys()).toEqual([]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
    });
});

describe("objectives that share a name", () => {
    const state = (worldState: any, quest: string) =>
        evaluateSerializedExpression(worldState.getWorldState(), worldState.getWorldState().World.quests.find((q: any) => q.name === quest)
            .objectives[0].variables.find((v: any) => v.target === "Status").value);
    const items = (worldState: any) => variableOf(worldState.getWorldState(), "Town", "Items");
    const flag = (worldState: any, name: string) => variableOf(worldState.getWorldState(), "Town", name);
    // Only the objectives' own entries: the quests' automatic Available and the handlers' writes are in the overlay too.
    const overlayOwners = (worldState: any) =>
        Object.keys(worldState.getOverlay()).map(key => JSON.parse(key)[0]).filter((owner: any) => owner.kind === "objective")
            .map((owner: any) => `${owner.questName}/${owner.name}`);

    test("completing one quest's objective leaves the other's alone, runs only its own handler, and undo puts it back", async () => {
        const { commands, worldState } = await setup(SHARED_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'complete objective from quest "B" -> "Report back"' });
        expect([state(worldState, "A"), state(worldState, "B")]).toEqual(["Incomplete", "Completed"]);
        expect(items(worldState)).toEqual([10, 43, 30]);
        expect(overlayOwners(worldState)).toEqual(["B/Report back"]);

        const undone = commands.undo(CLIENT);
        expect(undone.canUndo).toBe(false);
        expect([state(worldState, "A"), state(worldState, "B")]).toEqual(["Incomplete", "Incomplete"]);
        expect(items(worldState)).toEqual([10, 20, 30]);
    });

    test("fail and a forced Status take the quest in front too", async () => {
        const { commands, worldState } = await setup(SHARED_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'fail objective from quest "B" -> "Report back"' });
        expect([state(worldState, "A"), state(worldState, "B")]).toEqual(["Incomplete", "Failed"]);

        await commands.execute({ type: "RUN_SCRIPT", source: 'set quest "A" -> "Report back" . Status = "Completed"' });
        expect([state(worldState, "A"), state(worldState, "B")]).toEqual(["Completed", "Failed"]);
        expect(items(worldState)).toEqual([42, 20, 30]);
    });

    test("an expression with its quest reads that quest's objective, in the interpreter and in the served state", async () => {
        const { commands, worldState } = await setup(SHARED_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'complete objective from quest "A" -> "Report back"' });
        await commands.execute({
            type: "RUN_SCRIPT",
            source: 'set location "Town" . AFlag = objective completed quest "A" -> "Report back"\nset location "Town" . BFlag = objective completed quest "B" -> "Report back"',
        });
        expect([flag(worldState, "AFlag"), flag(worldState, "BFlag")]).toEqual([true, false]);
        expect([flag(worldState, "ADone"), flag(worldState, "BDone")]).toEqual([true, false]);
    });

    test("a block that names its quest touches only that quest's objective", async () => {
        const { commands, worldState } = await setup(SHARED_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set quest "A" . Status = "Completed"' });
        // A's `on completed` fails A's "Report back"; B has one of that name too and is not touched.
        expect([state(worldState, "A"), state(worldState, "B")]).toEqual(["Failed", "Incomplete"]);
    });

    test("a bare name a script cannot place fails before anything runs", async () => {
        const { commands, overlayKeys } = await setup(SHARED_WORLD);
        await expect(commands.execute({ type: "RUN_SCRIPT", source: 'print objective "Report back"' })).rejects.toThrow(/more than one quest/);
        expect(overlayKeys()).toEqual([]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
    });
});

describe("sublocations that share a name", () => {
    const loc = (...names: string[]) => names.map(name => ({ kind: "location", name }));
    const variable = (target: string) => ({ kind: "variable", target });
    const key = (...segments: object[]) => JSON.stringify(segments);

    const torches = (worldState: any, dungeon: string) => {
        const entrance = worldState.getWorldState().World.locations.find((l: any) => l.name === dungeon).sublocations[0];
        return evaluateSerializedExpression(worldState.getWorldState(), entrance.variables.find((v: any) => v.target === "Torches").value);
    };
    const watchLog = (worldState: any) => variableOf(worldState.getWorldState(), "Watch", "Log");
    const water = (worldState: any) => {
        const barrel = worldState.getWorldState().World.locations.find((l: any) => l.name === "Barrel Room").sublocations[0];
        return evaluateSerializedExpression(worldState.getWorldState(), barrel.variables.find((v: any) => v.target === "Water").value);
    };

    test("a script sets and reads each one's own variable, under the full path, and undo and redo keep them apart", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set location "Dungeon 2" -> "Entrance" . Torches = 20' });
        expect([torches(worldState, "Dungeon 1"), torches(worldState, "Dungeon 2")]).toEqual([1, 20]);
        expect(Object.keys(worldState.getOverlay())).toEqual([key(...loc("Dungeon 2", "Entrance"), variable("Torches"))]);

        const response = await commands.execute({
            type: "RUN_SCRIPT",
            source: 'print location "Dungeon 1" -> "Entrance" . Torches\nprint location "Dungeon 2" . sublocations "Entrance" . Torches',
        });
        expect(response.events?.filter(e => e.kind === "print").map(e => (e as any).value)).toEqual([1, 20]);

        commands.undo(CLIENT); // the read-only script is its own history entry
        commands.undo(CLIENT);
        expect([torches(worldState, "Dungeon 1"), torches(worldState, "Dungeon 2")]).toEqual([1, 2]);
        commands.redo(CLIENT);
        commands.redo(CLIENT);
        expect([torches(worldState, "Dungeon 1"), torches(worldState, "Dungeon 2")]).toEqual([1, 20]);
    });

    test("printing one of them shows its own variables, with the writes of the same command", async () => {
        const { commands } = await setup(SUBLOCATION_WORLD);
        const response = await commands.execute({
            type: "RUN_SCRIPT",
            source: 'set location "Dungeon 2" -> "Entrance" . Torches = 20\nprint location "Dungeon 1" -> "Entrance"\nprint location "Dungeon 2" -> "Entrance"',
        });
        expect(response.events?.filter(e => e.kind === "print").map(e => (e as any).value)).toEqual([
            { name: "Entrance", Torches: 1 },
            { name: "Entrance", Torches: 20 },
        ]);
    });

    test("a handler on one of them fires only for it", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set location "Dungeon 1" -> "Entrance" . Torches = 5' });
        expect(watchLog(worldState)).toEqual([1, 0]);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set location "Dungeon 2" -> "Entrance" . Torches = 5' });
        expect(watchLog(worldState)).toEqual([1, 1]);
        commands.undo(CLIENT);
        expect(watchLog(worldState)).toEqual([1, 0]);
        expect([torches(worldState, "Dungeon 1"), torches(worldState, "Dungeon 2")]).toEqual([5, 2]);
    });

    test("a loop over one parent's sublocations writes only there", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'for room in location "Dungeon 2" . sublocations do\n    set room . Torches = 9\nend' });
        expect([torches(worldState, "Dungeon 1"), torches(worldState, "Dungeon 2")]).toEqual([1, 9]);
    });

    test("a name used once still works bare, and is stored under its full path", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await commands.execute({ type: "RUN_SCRIPT", source: 'set location "Barrel" . Water = 7' });
        expect(water(worldState)).toBe(7);
        expect(Object.keys(worldState.getOverlay())).toEqual([key(...loc("Barrel Room", "Barrel"), variable("Water"))]);
    });

    test("a name two have is refused in a script before anything runs", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await expect(commands.execute({ type: "RUN_SCRIPT", source: 'set location "Entrance" . Torches = 3' })).rejects.toThrow(/more than one location/);
        expect(Object.keys(worldState.getOverlay())).toEqual([]);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
    });

    test("a client that still sends a sublocation by its own name alone is stored under the full path", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...loc("Barrel"), variable("Water")] as any, newValue: 8 });
        expect(water(worldState)).toBe(8);
        expect(Object.keys(worldState.getOverlay())).toEqual([key(...loc("Barrel Room", "Barrel"), variable("Water"))]);

        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...loc("Dungeon 1", "Entrance"), variable("Torches")] as any, newValue: 4 });
        expect(torches(worldState, "Dungeon 1")).toBe(4);
    });

    test("an own-name-only path that two sublocations have is refused, and so is a wrong parent", async () => {
        const { commands, worldState } = await setup(SUBLOCATION_WORLD);
        await expect(commands.execute({ type: "ASSIGN_VARIABLE", path: [...loc("Entrance"), variable("Torches")] as any, newValue: 1 })).rejects.toThrow(/Unresolved state path/);
        await expect(commands.execute({ type: "ASSIGN_VARIABLE", path: [...loc("Dungeon 2", "Barrel"), variable("Water")] as any, newValue: 1 })).rejects.toThrow(/Unresolved state path/);
        expect(Object.keys(worldState.getOverlay())).toEqual([]);
    });

    test("state saved with own-name-only addresses is read, and rewritten to the full path", async () => {
        const saved = {
            version: 1,
            entries: { [key(...loc("Barrel"), variable("Water"))]: 6 },
            clock: 0,
            reminders: [{ id: "r1", label: "check", severity: "info", createdAtRound: 0, fireAtRound: 10, pin: loc("Barrel") }],
            firedReminders: [],
        };
        const { commands, worldState, stateFile } = await setup(SUBLOCATION_WORLD, saved);
        expect(water(worldState)).toBe(6);
        expect(Object.keys(worldState.getOverlay())).toEqual([key(...loc("Barrel Room", "Barrel"), variable("Water"))]);
        expect(worldState.getStaleOverlayEntries()).toEqual([]);
        expect(worldState.clock.reminders[0].pin).toEqual(loc("Barrel Room", "Barrel"));

        // The next change writes the file in the new form.
        await commands.execute({ type: "RUN_SCRIPT", source: 'set location "Dungeon 1" -> "Entrance" . Torches = 3' });
        const onDisk = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
        expect(Object.keys(onDisk.entries).sort()).toEqual([
            key(...loc("Barrel Room", "Barrel"), variable("Water")),
            key(...loc("Dungeon 1", "Entrance"), variable("Torches")),
        ].sort());
        expect(onDisk.reminders[0].pin).toEqual(loc("Barrel Room", "Barrel"));
    });

    test("saved state for an own-name-only address that two sublocations have is kept and reported as stale, not guessed", async () => {
        const saved = { version: 1, entries: { [key(...loc("Entrance"), variable("Torches"))]: 99 }, clock: 0, reminders: [], firedReminders: [] };
        const { worldState } = await setup(SUBLOCATION_WORLD, saved);
        expect([torches(worldState, "Dungeon 1"), torches(worldState, "Dungeon 2")]).toEqual([1, 2]);
        expect(worldState.getStaleOverlayEntries()).toEqual([[...loc("Entrance"), variable("Torches")]]);
    });
});

describe("every other command path runs the pass too", () => {
    test("ADVANCE_TIME", async () => {
        const { commands, questStatus } = await setup();
        await commands.execute({ type: "ADVANCE_TIME", amount: 1, unit: "hour" });
        expect(questStatus("Auto")).toBe("Available");
    });

    test("CALL_FUNCTION", async () => {
        const { commands, questStatus } = await setup();
        await commands.execute({ type: "CALL_FUNCTION", functionName: "ping", args: [] });
        expect(questStatus("Auto")).toBe("Available");
    });

    test("RUN_SCRIPT", async () => {
        const { commands, questStatus } = await setup();
        await commands.execute({ type: "RUN_SCRIPT", source: "print 1" });
        expect(questStatus("Auto")).toBe("Available");
    });
});

describe("a delayed reminder body keeps the locals it was scheduled with", () => {
    const REMIND = `
world "T"

location "Town"
    let Gold = 0
    let Seen = 0

party "P"
    let Lit = true

function light
    param p: party
    let before = location "Town" . Seen + 5
    remind "out" after 1 hour do
        p . Lit = false
        set location "Town" . Gold = before
    end
    set before = 99

event "Go"
    call light with party "P"
    set location "Town" . Seen = 100
`;

    test("a reference stays live, a value is the one it had, and both survive a reload", async () => {
        const first = await setup(REMIND);
        await first.commands.execute({ type: "TRIGGER_EVENT", eventName: "Go" });

        // A second server on the same files: the locals have to come back from the saved state.
        const saved = JSON.parse(fs.readFileSync(first.stateFile, "utf8"));
        const { commands, gold, worldState } = await setup(REMIND, saved);
        await commands.execute({ type: "ADVANCE_TIME", amount: 1, unit: "hour" });

        expect(gold()).toBe(5);
        const lit = () => evaluateSerializedExpression(worldState.getWorldState(), (worldState.getWorldState().World as any).parties[0].variables[0].value);
        expect(lit()).toBe(false);

        commands.undo(CLIENT);
        expect(lit()).toBe(true);
        commands.redo(CLIENT);
        expect(lit()).toBe(false);
    });
});

describe("a delayed reminder inside a `for`", () => {
    test("each one runs, on the entity of its own iteration", async () => {
        const { worldState, commands } = await setup(`
world "T"

npc "Ann"
    let Gold = 1
npc "Bob"
    let Gold = 2

event "Go"
    for x in world . npcs do
        remind "pay" after 1 hour do
            x . Gold = x . Gold + 10
        end
    end
`);
        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Go" });
        await commands.execute({ type: "ADVANCE_TIME", amount: 1, unit: "hour" });

        const served = worldState.getWorldState();
        expect((served.World as any).npcs.map((n: any) => evaluateSerializedExpression(served, n.variables[0].value))).toEqual([11, 12]);
    });
});

describe("a command that throws leaves nothing behind", () => {
    const BOOM = `
world "T"

location "Town"
    let Gold = 0

event "Boom"
    let marker = 1
    let L = [1]
    set L[5] = 2
`;

    test("TRIGGER_EVENT: its half-run effects are rolled back and no history step is made", async () => {
        const { worldState, commands } = await setup(BOOM);
        await expect(commands.execute({ type: "TRIGGER_EVENT", eventName: "Boom" })).rejects.toThrow("entity variable target");
        expect(worldState.getWorldState().runtimeVariables ?? {}).not.toHaveProperty("marker");
        expect(commands.undo(CLIENT).canUndo).toBe(false);
        expect(commands.redo(CLIENT).canRedo).toBe(false);
    });

    test("a failing script does not undo a command sent while it was parsing", async () => {
        const { commands, gold } = await setup();
        const failing = commands.execute({ type: "RUN_SCRIPT", source: 'set quest "Unlock" . Status = "Bogus"' });
        const write = commands.execute({ type: "ASSIGN_VARIABLE", path: [...GOLD] as any, newValue: 10 });
        await expect(failing).rejects.toThrow(/not a quest status/);
        await write;
        expect(gold()).toBe(10);
        commands.undo(CLIENT);
        expect(gold()).toBe(0);
    });

    test("ADVANCE_TIME goes due round by due round: a reminder a body schedules within the span fires too, at its own time", async () => {
        const { worldState, commands, gold } = await setup(`
world "T"

location "Town"
    let Gold = 0

function tick
    set location "Town" . Gold = location "Town" . Gold + 1
    remind "Tick" after 1 hour do
        call tick
    end

event "Start"
    call tick
`);
        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Start" });
        const res: any = await commands.execute({ type: "ADVANCE_TIME", amount: 5, unit: "hour" });

        expect(gold()).toBe(6);
        expect(res.firedReminders.map((r: any) => r.firedAtRound)).toEqual([600, 1200, 1800, 2400, 3000]);
        expect(worldState.clock.now).toBe(3000);
        expect(worldState.clock.reminders.map(r => r.fireAtRound)).toEqual([3600]);
        commands.undo(CLIENT);
        expect([gold(), worldState.clock.now]).toEqual([1, 0]);
    });

    test("ADVANCE_TIME: a reminder that keeps scheduling itself without delay stops the step and changes nothing", async () => {
        const { worldState, commands, gold } = await setup(`
world "T"

location "Town"
    let Gold = 0

function loop
    set location "Town" . Gold = location "Town" . Gold + 1
    remind "Again" after 0 rounds do
        call loop
    end

event "Start"
    remind "First" after 1 round do
        call loop
    end
`);
        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Start" });
        await expect(commands.execute({ type: "ADVANCE_TIME", amount: 1, unit: "hour" })).rejects.toThrow(/keeps scheduling itself/);
        expect([gold(), worldState.clock.now, worldState.clock.reminders.length]).toEqual([0, 0, 1]);
    });

    test("ADVANCE_TIME: a failure after the clock moved puts the clock back", async () => {
        const { worldState, commands } = await setup();
        const recheck = interpreter.recheckQuestStatuses.bind(interpreter);
        interpreter.recheckQuestStatuses = () => { throw new Error("recheck failed"); };
        try {
            await expect(commands.execute({ type: "ADVANCE_TIME", amount: 1, unit: "hour" })).rejects.toThrow("recheck failed");
        } finally {
            interpreter.recheckQuestStatuses = recheck;
        }
        expect(worldState.clock.now).toBe(0);
        expect(commands.undo(CLIENT).canUndo).toBe(false);
    });
});
