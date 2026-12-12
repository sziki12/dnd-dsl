import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { CURRENT_PARTY_VARIABLE, currentPartyPath } from "@dnd-language/evaluation/dnd-dsl-party.js";
import { interpreter, loadWorld, newCtx, variableOf, writesOf } from "./harness";
import { WorldStateService } from "../../../../dnd-dsl-backend/src/world-state/world-state.service";
import { CommandService } from "../../../../dnd-dsl-backend/src/command/command.service";

const WORLD = `
    world "T"

    location "Town"
        let Alarm = 0
        let computed Purse = party . Gold
        on change party . current do
            set this.Alarm = this.Alarm + 1
        end

    party "Heroes"
        let Gold = 100
        let Stats = object
            let Level = 2
        end

    party "Rogues"
        let Gold = 50

    quest "Pay the toll"
        enabled on party . Gold > 150
        objective "Hand it over"

    function GoldNow
        return party . Gold

    event "Read"
        print party . Gold
        print party . current

    event "Switch"
        set party . current to party "Rogues"
        print party . current
        print party . Gold

    event "WriteGold"
        set party . Gold = 7
        print party . Gold

    event "WriteNested"
        print party . Stats . Level
        set party . Stats . Level = 9

    event "CallFunction"
        print call GoldNow
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);
const CLIENT = "test-client";

async function run(name: string) {
    const loaded = await loadWorld(WORLD);
    const ctx = newCtx(loaded.model, loaded.worldState);
    interpreter.triggerEventByName(loaded.model, name, ctx);
    return { ...loaded, ctx };
}

describe("a bare party at run time", () => {
    test("reads the first party until something switches it", async () => {
        expect(printed((await run("Read")).ctx)).toEqual([100, "Heroes"]);
    });

    test("a switch is seen by the reads after it in the same event", async () => {
        const { ctx } = await run("Switch");
        expect(printed(ctx)).toEqual(["Rogues", 50]);
        expect(ctx.pendingOverlayWrites).toEqual([{ path: currentPartyPath(), value: "Rogues" }]);
    });

    test("a write lands on whichever party is current", async () => {
        const { ctx } = await run("WriteGold");
        expect(writesOf(ctx)).toEqual(["party Heroes.Gold=7"]);
        expect(printed(ctx)).toEqual([7]);
    });

    test("members of an object on the party are read and written by name", async () => {
        const { ctx } = await run("WriteNested");
        expect(printed(ctx)).toEqual([2]);
        expect(ctx.pendingOverlayWrites[0].path).toEqual([
            { kind: "party", name: "Heroes" }, { kind: "variable", target: "Stats" }, { kind: "variable", target: "Level" },
        ]);
    });

    test("a world function can use it (it is not limited to scripts)", async () => {
        expect(printed((await run("CallFunction")).ctx)).toEqual([100]);
    });

    test("a stale stored name falls back to the first party", async () => {
        const { model, worldState } = await loadWorld(WORLD);
        worldState.World.variables.find((v: any) => v.target === CURRENT_PARTY_VARIABLE).value = "Deleted";
        const ctx = newCtx(model, worldState);
        interpreter.triggerEventByName(model, "Read", ctx);
        expect(printed(ctx)).toEqual([100, "Heroes"]);
    });
});

describe("a bare party through the real command stack", () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

    async function setup() {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-party-current-"));
        dirs.push(dir);
        const dnd = path.join(dir, "World.dnd");
        const state = path.join(dir, "World.state.json");
        fs.writeFileSync(dnd, WORLD);
        const worldState = new WorldStateService(interpreter);
        await worldState.loadFromFile(dnd, state);
        const gateway = { broadcastState: () => undefined, isController: () => true };
        const commands = new CommandService(worldState, interpreter, gateway as any);
        const served = () => worldState.getWorldState();
        const current = () => evaluateSerializedExpression(served(), served().World.variables.find((v: any) => v.target === CURRENT_PARTY_VARIABLE).value);
        const questStatus = () => evaluateSerializedExpression(served(), served().World.quests[0].variables.find((v: any) => v.target === "Status").value);
        return { worldState, commands, served, current, questStatus, dnd, state };
    }

    test("a script switches the party; undo puts it back; the alarm handler fired once, in the same step", async () => {
        const { commands, current, served } = await setup();
        expect(current()).toBe("Heroes");

        await commands.execute({ type: "RUN_SCRIPT", source: 'set party . current to party "Rogues"\nprint party . Gold' });
        expect(current()).toBe("Rogues");
        expect(variableOf(served(), "Town", "Alarm")).toBe(1);

        commands.undo(CLIENT);
        expect(current()).toBe("Heroes");
        expect(variableOf(served(), "Town", "Alarm")).toBe(0);
    });

    test("a script links `party . Gold` against the world's parties (the script declares none)", async () => {
        const { commands, current } = await setup();
        const result = await commands.execute({ type: "RUN_SCRIPT", source: "print party . Gold\nreturn party . current" });
        expect(result.events?.filter(e => e.kind === "print").map(e => (e as any).value)).toEqual([100]);
        expect(result.scriptResult?.returnValue).toBe("Heroes");
        expect(current()).toBe("Heroes");
    });

    test("a script typo in a member is refused and commits nothing", async () => {
        const { commands, worldState } = await setup();
        await expect(commands.execute({ type: "RUN_SCRIPT", source: "print party . Glod" })).rejects.toThrow();
        expect(worldState.getOverlay()).toEqual({});
    });

    test("the UI can switch the party with ASSIGN_VARIABLE, and undo reverts it", async () => {
        const { commands, current } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: currentPartyPath(), newValue: "Rogues" });
        expect(current()).toBe("Rogues");
        commands.undo(CLIENT);
        expect(current()).toBe("Heroes");
    });

    test("a quest condition on the current party's gold follows both the gold and the party", async () => {
        const { commands, questStatus } = await setup();
        expect(questStatus()).toBe("Unavailable");

        await commands.execute({ type: "ASSIGN_VARIABLE", path: [{ kind: "party", name: "Rogues" }, { kind: "variable", target: "Gold" }], newValue: 200 });
        expect(questStatus()).toBe("Unavailable"); // Rogues are rich, but Heroes are the current party

        await commands.execute({ type: "ASSIGN_VARIABLE", path: currentPartyPath(), newValue: "Rogues" });
        expect(questStatus()).toBe("Available");
    });

    test("a computed value on the world reads the current party", async () => {
        const { commands, served } = await setup();
        const purse = () => evaluateSerializedExpression(served(), served().World.locations[0].variables.find((v: any) => v.target === "Purse").value);
        expect(purse()).toBe(100);
        await commands.execute({ type: "ASSIGN_VARIABLE", path: currentPartyPath(), newValue: "Rogues" });
        expect(purse()).toBe(50);
    });

    test("the chosen party survives a reparse", async () => {
        const { commands, worldState, current, dnd, state } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: currentPartyPath(), newValue: "Rogues" });
        await worldState.loadFromFile(dnd, state);
        expect(current()).toBe("Rogues");
    });

    test("the merged-text view shows the choice under the world", async () => {
        const { commands, worldState } = await setup();
        await commands.execute({ type: "ASSIGN_VARIABLE", path: currentPartyPath(), newValue: "Rogues" });
        expect(worldState.getRenderedWorld().text).toContain('// current party = "Rogues"');
    });
});
