import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { interpreter, variableOf } from "./harness";
import { WorldStateService } from "../../../../dnd-dsl-backend/src/world-state/world-state.service";
import { CommandService } from "../../../../dnd-dsl-backend/src/command/command.service";

// The UI's own commands (ASSIGN_VARIABLE, TRIGGER_EVENT) fire `on change` / `on trigger` handlers
// the same way a script does, and the handlers' writes fold into the command's single history entry.

const WORLD = `
    world "T"

    location "Town"
        let Gold = 0
        let Alarm = 0
        let Rang = 0
        on change location "Town" . Gold to 5 do
            set this.Alarm = 1
        end
        on trigger "Ring" do
            set this.Rang = 1
        end

    event "Ring"
        print 1
`;

const GOLD = [{ kind: "location", name: "Town" }, { kind: "variable", target: "Gold" }] as const;
const CLIENT = "test-client";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-ui-handlers-"));
    dirs.push(dir);
    const dnd = path.join(dir, "World.dnd");
    fs.writeFileSync(dnd, WORLD);
    const worldState = new WorldStateService(interpreter);
    await worldState.loadFromFile(dnd, path.join(dir, "World.state.json"));
    const gateway = { broadcastState: () => undefined, isController: () => true };
    const commands = new CommandService(worldState, interpreter, gateway as any);
    const town = (name: string) => variableOf(worldState.getWorldState(), "Town", name);
    return { commands, town };
}

describe("a UI write", () => {
    test("fires `on change`, only on the edge, and undo reverts the handler's write in the same step", async () => {
        const { commands, town } = await setup();

        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GOLD] as any, newValue: 3 });
        expect(town("Alarm")).toBe(0); // Gold did not become 5

        await commands.execute({ type: "ASSIGN_VARIABLE", path: [...GOLD] as any, newValue: 5 });
        expect(town("Alarm")).toBe(1);

        commands.undo(CLIENT);
        expect(town("Gold")).toBe(3);
        expect(town("Alarm")).toBe(0);
    });
});

// TRIGGER_EVENT "Ring" must run the `on trigger "Ring"` handler (Rang becomes 1),
// and one undo must revert it. Check how many history entries the command left behind.
describe("a UI event", () => {
    test("fires `on trigger`, and undo reverts the handler's write in the same step", async () => {
        const { commands, town } = await setup();

        await commands.execute({ type: "TRIGGER_EVENT", eventName: "Ring" });
        expect(town("Rang")).toBe(1);

        commands.undo(CLIENT);
        expect(town("Rang")).toBe(0);
    });
});
