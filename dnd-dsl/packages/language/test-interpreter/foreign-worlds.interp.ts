import { describe, expect, test } from "vitest";
import * as fs from "node:fs";
import { removeFoldersAfterEach, setup } from "./adventure-fixture";

removeFoldersAfterEach();

const UNDER = `world "Under"
npc "Ann"
    let Gold = 7
    let Stats = object
        let Level = 2
    end
quest "Hunt"
    objective "Find"
location "Dungeon"
    sublocations
        location "Gate"
    end
location "Hall"
`;

const HERE = `world "Here"
location "Town"
    exit "Door" to world "Under" -> "Dungeon" -> "Gate"
    let Alarm = 0
event "Peek"
    print world "Under" . npc "Ann" . Gold
    print world "Under" . npc "Ann" . Stats . Level
    print world "Under" . quest "Hunt" . Status
function total
    return world "Under" . npc "Ann" . Gold + 1
`;

function withWorlds(worlds: Record<string, string>) {
    const context = setup();
    for (const [name, text] of Object.entries(worlds)) fs.writeFileSync(context.file("Adv", `${name}.dnd`), text);
    return context;
}

/** The messages a failed load reports. */
async function errorsOf(promise: Promise<unknown>): Promise<string[]> {
    try {
        await promise;
    } catch (e: any) {
        return (e.diagnostics ?? [{ message: e.message }]).map((d: any) => d.message);
    }
    return [];
}

const printed = (response: { events?: { kind: string; value?: unknown }[] }) =>
    (response.events ?? []).filter(e => e.kind === "print").map(e => e.value);

describe("a world reading another world of its adventure", () => {
    test("reads variables, nested variables and a quest's Status in an event, and a variable in a function", async () => {
        const { adventures, commands } = withWorlds({ Under: UNDER, Here: HERE });
        await adventures.open("Adv", "Here");

        const peek = await commands.execute({ type: "TRIGGER_EVENT", eventName: "Peek" });
        expect(printed(peek)).toEqual([7, 2, expect.any(String)]);
        const total = await commands.execute({ type: "CALL_FUNCTION", functionName: "total", args: [] });
        expect(total.result).toBe(8);
    });

    test("reads the other world as it was saved, not as its file declares it", async () => {
        const { adventures, commands } = withWorlds({ Under: UNDER, Here: HERE });
        await adventures.open("Adv", "Under");
        await commands.execute({
            type: "ASSIGN_VARIABLE",
            path: [{ kind: "npc", name: "Ann" }, { kind: "variable", target: "Gold" }] as any,
            newValue: 50,
        });

        await adventures.open("Adv", "Here");
        const peek = await commands.execute({ type: "TRIGGER_EVENT", eventName: "Peek" });
        expect(printed(peek)[0]).toBe(50);
    });

    test("a script may read a world that the loaded one never mentions", async () => {
        const { adventures, commands } = withWorlds({ Under: UNDER });
        await adventures.open("Adv", "W");
        const result = await commands.execute({ type: "RUN_SCRIPT", source: `print world "Under" . npc "Ann" . Gold` });
        expect(printed(result)).toEqual([7]);
    });

    test("a script naming a world that is not there fails with a message, and changes nothing", async () => {
        const { adventures, commands, worldState } = withWorlds({});
        await adventures.open("Adv", "W");
        await expect(commands.execute({ type: "RUN_SCRIPT", source: `print world "Nowhere" . npc "Ann" . Gold` }))
            .rejects.toThrow(/There is no world "Nowhere"/);
        expect(worldState.getOverlay()).toEqual({});
    });

    test("the exit into the other world is served with the world and the path, and no local target", async () => {
        const { adventures, served } = withWorlds({ Under: UNDER, Here: HERE });
        await adventures.open("Adv", "Here");
        const door = served().World.locations[0].exits[0];
        expect(door).toMatchObject({ name: "Door", foreignWorld: "Under", foreignPath: ["Dungeon", "Gate"] });
        expect(door.exit).toBeUndefined();
    });

    test("a world that reads nothing of another needs no other world", async () => {
        const { adventures } = withWorlds({});
        await adventures.open("Adv", "W");
        expect(adventures.active().loaded).toBe(true);
    });
});

describe("loading a world that points into another", () => {
    test("is refused when the other world, the entity, the variable or the exit's location is missing", async () => {
        const text = `world "Here"
location "Town"
    exit "Door" to world "Under" -> "Dungeon" -> "Nope"
    exit "Gone" to world "Nowhere" -> "Hall"
function f
    print world "Under" . npc "Bob" . Gold
    print world "Under" . npc "Ann" . Silver
`;
        const { adventures } = withWorlds({ Under: UNDER, Here: text });
        const errors = await errorsOf(adventures.open("Adv", "Here"));
        expect(errors).toEqual([
            `Here.dnd:3: World "Under" has no location "Dungeon" -> "Nope".`,
            `Here.dnd:4: There is no world "Nowhere" in the adventure "Adv".`,
            `Here.dnd:6: World "Under" has no npc "Bob".`,
            `Here.dnd:7: The npc "Ann" of world "Under" has no variable Silver.`,
        ]);
        expect(adventures.active().loaded).toBe(false);
    });

    test("is refused when the other world cannot be read itself, saying why", async () => {
        const { adventures } = withWorlds({ Under: `world "Under"\nlocation\n`, Here: HERE });
        const errors = await errorsOf(adventures.open("Adv", "Here"));
        expect(errors.some(m => m.includes(`The world "Under" cannot be read:`))).toBe(true);
    });

    test("is refused when the other world names this world", async () => {
        const { adventures } = withWorlds({ Here: `world "Here"\nfunction f\n    print world "Here" . npc "Ann" . Gold\n` });
        const errors = await errorsOf(adventures.open("Adv", "Here"));
        expect(errors.some(m => m.includes("That is this world"))).toBe(true);
    });

    test("refuses writing it, watching it, and reading it inside a variable's value", async () => {
        const text = `world "Here"
location "Town"
    let computed Rich = world "Under" . npc "Ann" . Gold > 5
    on change world "Under" . npc "Ann" . Gold do
        print 1
    end
function f
    set world "Under" . npc "Ann" . Gold = 1
`;
        const { adventures } = withWorlds({ Under: UNDER, Here: text });
        const errors = await errorsOf(adventures.open("Adv", "Here"));
        expect(errors.filter(m => m.includes("can only be read"))).toHaveLength(3);
    });

    test("an open world stays open when a later one is refused", async () => {
        const { adventures } = withWorlds({ Here: `world "Here"\nfunction f\n    print world "Nowhere" . npc "A" . B\n` });
        await adventures.open("Adv", "W");
        await errorsOf(adventures.open("Adv", "Here"));
        expect(adventures.active()).toMatchObject({ world: "W", loaded: true });
    });
});
