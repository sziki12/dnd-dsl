import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { flush, interpreter, loadWorld, newCtx, variableOf, writesOf } from "./harness";
import { WorldStateService } from "../../../../dnd-dsl-backend/src/world-state/world-state.service";
import { CommandService } from "../../../../dnd-dsl-backend/src/command/command.service";

const WORLD = `
    world "T"

    location "Town"
        let Alarm = 0
        on change faction "Guards" . Reputation do
            set this.Alarm = 1
        end

    faction "Guards"
        let Reputation = 1
        let computed Double = this.Reputation * 2

    faction "Thieves"
        let Reputation = 5

    event "Read"
        print faction "Guards" . Reputation

    event "ReadComputed"
        print faction "Guards" . Double

    event "Write"
        set faction "Guards" . Reputation = 4
        print faction "Guards" . Reputation

    event "Loop"
        for f in world . factions do
            print f . Reputation
        end

    event "LoopWrite"
        for f in world . factions do
            set f . Reputation = 9
        end
`;

const GUARDS_REPUTATION = [{ kind: "faction", name: "Guards" }, { kind: "variable", target: "Reputation" }] as const;
const CLIENT = "test-client";

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

const factionVariable = (worldState: any, faction: string, variable: string) =>
    evaluateSerializedExpression(
        worldState,
        worldState.World.factions.find((f: any) => f.name === faction).variables.find((v: any) => v.target === variable).value,
    );

async function run(name: string, worldState?: any, model?: any) {
    const loaded = worldState ? { worldState, model } : await loadWorld(WORLD);
    const ctx = newCtx(loaded.model, loaded.worldState);
    interpreter.triggerEventByName(loaded.model, name, ctx);
    return { ...loaded, ctx };
}

describe("a faction behaves like an npc", () => {
    test("reads a variable and a computed value", async () => {
        expect(printed((await run("Read")).ctx)).toEqual([1]);
        expect(printed((await run("ReadComputed")).ctx)).toEqual([2]);
    });

    test("a write goes to the faction's state path and is read back in the same event", async () => {
        const { ctx } = await run("Write");
        expect(ctx.pendingOverlayWrites).toEqual([{ path: [...GUARDS_REPUTATION], value: 4 }]);
        expect(printed(ctx)).toEqual([4]);
    });

    test("after the write is flushed a computed value and a later event see it", async () => {
        const { ctx, model, worldState } = await run("Write");
        flush(ctx, worldState);
        expect(factionVariable(worldState, "Guards", "Reputation")).toBe(4);
        expect(printed((await run("ReadComputed", worldState, model)).ctx)).toEqual([8]);
    });

    test("`for f in world . factions` reads every faction", async () => {
        expect(printed((await run("Loop")).ctx)).toEqual([1, 5]);
    });

    test("a loop variable's member reads the same way for npcs (it read nothing before the placeholder fix)", async () => {
        const { model, worldState } = await loadWorld(`
            world "T"
            npc "A"
                let Reputation = 1
            npc "B"
                let Reputation = 5
            event "LoopNpc"
                for n in world . npcs do
                    print n . Reputation
                end
        `);
        const ctx = newCtx(model, worldState);
        interpreter.triggerEventByName(model, "LoopNpc", ctx);
        expect(printed(ctx)).toEqual([1, 5]);
    });

    test("a write through the loop variable lands on each faction's own path", async () => {
        const { ctx } = await run("LoopWrite");
        expect(writesOf(ctx)).toEqual(["faction Guards.Reputation=9", "faction Thieves.Reputation=9"]);
    });
});

describe("a faction through the real command stack", () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

    async function setup() {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-faction-"));
        dirs.push(dir);
        const dnd = path.join(dir, "World.dnd");
        const state = path.join(dir, "World.state.json");
        fs.writeFileSync(dnd, WORLD);
        const worldState = new WorldStateService(interpreter);
        await worldState.loadFromFile(dnd, state);
        const gateway = { broadcastState: () => undefined, isController: () => true };
        const commands = new CommandService(worldState, interpreter, gateway as any);
        const served = () => worldState.getWorldState();
        return { worldState, commands, served, stateFile: state };
    }

    test("assigning a faction variable updates the served state, is stored by name and undoes", async () => {
        const { commands, served, worldState, stateFile } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GUARDS_REPUTATION], newValue: 7 });

        expect(factionVariable(served(), "Guards", "Reputation")).toBe(7);
        expect(Object.keys(worldState.getOverlay()).map(k => JSON.parse(k).map((s: any) => s.target ?? s.name).join("."))).toEqual(["Guards.Reputation", "Town.Alarm"]); // the `on change` handler ran too
        expect(JSON.parse(fs.readFileSync(stateFile, "utf8")).entries).toBeDefined();

        commands.undo(CLIENT);
        expect(factionVariable(served(), "Guards", "Reputation")).toBe(1);
        expect(worldState.getOverlay()).toEqual({});
    });

    test("a script write fires a handler that watches the faction, in one history step", async () => {
        const { commands, served } = await setup();
        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Write" });

        expect(factionVariable(served(), "Guards", "Reputation")).toBe(4);
        expect(variableOf(served(), "Town", "Alarm")).toBe(1);

        commands.undo(CLIENT);
        expect(factionVariable(served(), "Guards", "Reputation")).toBe(1);
        expect(variableOf(served(), "Town", "Alarm")).toBe(0);
    });

    test("the faction value survives a reparse of the same file", async () => {
        const { commands, worldState, served, stateFile } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GUARDS_REPUTATION], newValue: 7 });
        await worldState.loadFromFile(path.join(path.dirname(stateFile), "World.dnd"), stateFile);
        expect(factionVariable(served(), "Guards", "Reputation")).toBe(7);
    });
});
