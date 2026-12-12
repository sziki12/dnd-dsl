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
        on change party "Heroes" . Gold do
            set this.Alarm = 1
        end

    party "Heroes"
        let Gold = 1
        let computed Double = this.Gold * 2

    party "Rogues"
        let Gold = 5

    event "Read"
        print party "Heroes" . Gold

    event "ReadComputed"
        print party "Heroes" . Double

    event "Write"
        set party "Heroes" . Gold = 4
        print party "Heroes" . Gold

    event "Loop"
        for p in world . parties do
            print p . Gold
        end

    event "LoopWrite"
        for p in world . parties do
            set p . Gold = 9
        end
`;

const HEROES_GOLD = [{ kind: "party", name: "Heroes" }, { kind: "variable", target: "Gold" }] as const;
const CLIENT = "test-client";

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

const partyVariable = (worldState: any, party: string, variable: string) =>
    evaluateSerializedExpression(
        worldState,
        worldState.World.parties.find((p: any) => p.name === party).variables.find((v: any) => v.target === variable).value,
    );

async function run(name: string, worldState?: any, model?: any) {
    const loaded = worldState ? { worldState, model } : await loadWorld(WORLD);
    const ctx = newCtx(loaded.model, loaded.worldState);
    interpreter.triggerEventByName(loaded.model, name, ctx);
    return { ...loaded, ctx };
}

describe("a party behaves like an npc", () => {
    test("reads a variable and a computed value", async () => {
        expect(printed((await run("Read")).ctx)).toEqual([1]);
        expect(printed((await run("ReadComputed")).ctx)).toEqual([2]);
    });

    test("a write goes to the party's state path and is read back in the same event", async () => {
        const { ctx } = await run("Write");
        expect(ctx.pendingOverlayWrites).toEqual([{ path: [...HEROES_GOLD], value: 4 }]);
        expect(printed(ctx)).toEqual([4]);
    });

    test("after the write is flushed a computed value and a later event see it", async () => {
        const { ctx, model, worldState } = await run("Write");
        flush(ctx, worldState);
        expect(partyVariable(worldState, "Heroes", "Gold")).toBe(4);
        expect(printed((await run("ReadComputed", worldState, model)).ctx)).toEqual([8]);
    });

    test("`for p in world . parties` reads every party", async () => {
        expect(printed((await run("Loop")).ctx)).toEqual([1, 5]);
    });

    test("a write through the loop variable lands on each party's own path", async () => {
        const { ctx } = await run("LoopWrite");
        expect(writesOf(ctx)).toEqual(["party Heroes.Gold=9", "party Rogues.Gold=9"]);
    });
});

describe("a party through the real command stack", () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

    async function setup() {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-party-"));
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

    test("assigning a party variable updates the served state, is stored by name and undoes", async () => {
        const { commands, served, worldState } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...HEROES_GOLD], newValue: 7 });

        expect(partyVariable(served(), "Heroes", "Gold")).toBe(7);
        expect(Object.keys(worldState.getOverlay()).map(k => JSON.parse(k).map((s: any) => s.target ?? s.name).join("."))).toEqual(["Heroes.Gold", "Town.Alarm"]); // the `on change` handler ran too

        commands.undo(CLIENT);
        expect(partyVariable(served(), "Heroes", "Gold")).toBe(1);
        expect(worldState.getOverlay()).toEqual({});
    });

    test("a script write fires a handler that watches the party, in one history step", async () => {
        const { commands, served } = await setup();
        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Write" });

        expect(partyVariable(served(), "Heroes", "Gold")).toBe(4);
        expect(variableOf(served(), "Town", "Alarm")).toBe(1);

        commands.undo(CLIENT);
        expect(partyVariable(served(), "Heroes", "Gold")).toBe(1);
        expect(variableOf(served(), "Town", "Alarm")).toBe(0);
    });

    test("the party value survives a reparse of the same file", async () => {
        const { commands, worldState, served, stateFile } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...HEROES_GOLD], newValue: 7 });
        await worldState.loadFromFile(path.join(path.dirname(stateFile), "World.dnd"), stateFile);
        expect(partyVariable(served(), "Heroes", "Gold")).toBe(7);
    });
});
