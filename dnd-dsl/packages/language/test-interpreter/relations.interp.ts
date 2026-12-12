import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { flush, interpreter, loadWorld, newCtx, variableOf } from "./harness";
import { WorldStateService } from "../../../../dnd-dsl-backend/src/world-state/world-state.service";
import { CommandService } from "../../../../dnd-dsl-backend/src/command/command.service";

const FACT = `relation npc "Ann" "Member of" faction "Guards"`;

const WORLD = `
    world "T"

    location "Town"
        let Alarm = 0
        on change ${FACT} . Standing do
            set this.Alarm = 1
        end

    faction "Guards"
        let Reputation = 0

    faction "Thieves"

    npc "Ann"
        let Rank = 1
        "Member of" faction "Guards"
            let Standing = 2
            on change this.Standing do
                set parent.Rank = 9
            end

    npc "Bob"

    event "Exists"
        print ${FACT}
        print relation npc "Bob" "Member of" faction "Guards"
        print relation npc "Ann" "Member of" faction "Thieves"

    event "Read"
        print ${FACT} . Standing

    event "Write"
        set ${FACT} . Standing = 5
        print ${FACT} . Standing
`;

const STANDING = [
    { kind: "npc", name: "Ann" },
    { kind: "relation", predicate: "Member of", targetKind: "faction", targetName: "Guards" },
    { kind: "variable", target: "Standing" },
] as const;
const CLIENT = "test-client";

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

const standingOf = (worldState: any) => {
    const fact = worldState.World.npcs.find((n: any) => n.name === "Ann").relations[0];
    return evaluateSerializedExpression(worldState, fact.variables.find((v: any) => v.target === "Standing").value);
};

const rankOf = (worldState: any) =>
    evaluateSerializedExpression(worldState, worldState.World.npcs.find((n: any) => n.name === "Ann").variables.find((v: any) => v.target === "Rank").value);

async function run(name: string, worldState?: any, model?: any) {
    const loaded = worldState ? { worldState, model } : await loadWorld(WORLD);
    const ctx = newCtx(loaded.model, loaded.worldState);
    interpreter.triggerEventByName(loaded.model, name, ctx);
    return { ...loaded, ctx };
}

describe("a relation query reads the world", () => {
    test("a written fact is true, any other is false", async () => {
        expect(printed((await run("Exists")).ctx)).toEqual([true, false, false]);
    });

    test("a fact's variable is read through the query head", async () => {
        expect(printed((await run("Read")).ctx)).toEqual([2]);
    });

    test("a write goes to the fact's state path and is read back in the same event", async () => {
        const { ctx } = await run("Write");
        expect(ctx.pendingOverlayWrites).toEqual([{ path: [...STANDING], value: 5 }]);
        expect(printed(ctx)).toEqual([5]);
    });

    test("once flushed, a later event sees the new value", async () => {
        const { ctx, model, worldState } = await run("Write");
        flush(ctx, worldState);
        expect(standingOf(worldState)).toBe(5);
        expect(printed((await run("Read", worldState, model)).ctx)).toEqual([5]);
    });
});

describe("a relation through the real command stack", () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

    async function setup(source = WORLD) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-relation-"));
        dirs.push(dir);
        const dnd = path.join(dir, "World.dnd");
        const state = path.join(dir, "World.state.json");
        fs.writeFileSync(dnd, source);
        const worldState = new WorldStateService(interpreter);
        await worldState.loadFromFile(dnd, state);
        const gateway = { broadcastState: () => undefined, isController: () => true };
        const commands = new CommandService(worldState, interpreter, gateway as any);
        return { worldState, commands, served: () => worldState.getWorldState(), dnd, state };
    }

    test("assigning a fact variable updates the served state, is stored by name and undoes", async () => {
        const { commands, served, worldState } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...STANDING], newValue: 7 });

        expect(standingOf(served())).toBe(7);
        expect(Object.keys(worldState.getOverlay()).map(k => JSON.parse(k).map((s: any) => s.target ?? s.targetName ?? s.name).join("."))).toEqual(["Ann.Guards.Standing", "Town.Alarm", "Ann.Rank"]); // both `on change` handlers ran too

        commands.undo(CLIENT);
        expect(standingOf(served())).toBe(2);
        expect(worldState.getOverlay()).toEqual({});
    });

    test("one write fires both the handler that watches the fact and the one inside it, in one history step", async () => {
        const { commands, served } = await setup();
        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Write" });

        expect(standingOf(served())).toBe(5);
        expect(variableOf(served(), "Town", "Alarm")).toBe(1);
        expect(rankOf(served())).toBe(9);

        commands.undo(CLIENT);
        expect(standingOf(served())).toBe(2);
        expect(variableOf(served(), "Town", "Alarm")).toBe(0);
        expect(rankOf(served())).toBe(1);
    });

    test("the value survives a reparse of the same file", async () => {
        const { commands, worldState, served, dnd, state } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...STANDING], newValue: 7 });
        await worldState.loadFromFile(dnd, state);
        expect(standingOf(served())).toBe(7);
    });

    test("dropping the fact from the source leaves its overlay entry stale instead of crashing", async () => {
        const { commands, worldState, served, dnd, state } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...STANDING], newValue: 7 });

        const without = WORLD
            .replace(/\s+"Member of" faction "Guards"\s+let Standing = 2\s+on change this\.Standing do\s+set parent\.Rank = 9\s+end/, "")
            .replace(/\s+on change relation[^\n]*\n\s+set this\.Alarm = 1\n\s+end/, "")
            .replace(/\s+event "Read"[\s\S]*$/, "");
        fs.writeFileSync(dnd, without);
        await worldState.loadFromFile(dnd, state);

        expect(served().World.npcs.find((n: any) => n.name === "Ann").relations).toEqual([]);
        expect(worldState.getStaleOverlayEntries().map(path => JSON.stringify(path))).toEqual([JSON.stringify([...STANDING])]);
    });
});
