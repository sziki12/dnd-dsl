import { describe, expect, test } from "vitest";
import { flush, interpreter, loadWorld, newCtx } from "./harness";

const WORLD = `
    world "T"

    faction "Guards"
        let Reputation = 10

    faction "Thieves"
        let Reputation = 20

    npc "Ann"
        let Rank = 1
        "Member of" faction "Guards"
            let Standing = 2
        "Member of" faction "Thieves"
            let Standing = 7

    npc "Bob"
        let Rank = 2
        "Member of" faction "Guards"
            let Standing = 4

    npc "Cid"
        let Rank = 3

    event "Members"
        for n in relation npc "Member of" faction "Guards" do
            print n . Rank
        end

    event "Factions"
        for f in relation npc "Ann" "Member of" faction do
            print f . Reputation
        end

    event "Standings"
        for n in relation npc "Member of" faction "Guards" do
            print relation npc n "Member of" faction "Guards" . Standing
        end

    event "Raise"
        for n in relation npc "Member of" faction "Guards" do
            set relation npc n "Member of" faction "Guards" . Standing = 9
        end

    event "Check"
        for n in world . npcs do
            print relation npc n "Member of" faction "Thieves"
        end

    event "Alias"
        let ann = npc "Ann"
        print relation npc ann "Member of" faction "Thieves" . Standing

    event "NotMember"
        for n in world . npcs do
            print relation npc n "Member of" faction "Thieves" . Standing
        end

    event "Names"
        for n in relation npc "Member of" faction "Guards"
        do
            print n.name
        end
        for f in relation npc "Ann" "Member of" faction do
            print f.name
        end

    event "Nobody"
        for n in relation npc "Member of" faction "Guards" do
            for f in relation npc n "Member of" faction do
                print f . Reputation
            end
        end
`;

const printed = (ctx: any) => ctx.events.filter((e: any) => e.kind === "print").map((e: any) => e.value);

async function run(name: string) {
    const { model, worldState } = await loadWorld(WORLD);
    const ctx = newCtx(model, worldState);
    interpreter.triggerEventByName(model, name, ctx);
    return { ctx, worldState };
}

const standing = (npc: string, faction: string) => [
    { kind: "npc", name: npc },
    { kind: "relation", predicate: "Member of", targetKind: "faction", targetName: faction },
    { kind: "variable", target: "Standing" },
];

describe("a relation query with an open end", () => {
    test("an open subject lists who points at the target, in source order", async () => {
        expect(printed((await run("Members")).ctx)).toEqual([1, 2]);
    });

    test("an open target lists what the subject points at", async () => {
        expect(printed((await run("Factions")).ctx)).toEqual([10, 20]);
    });

    test("the loop variable reads the entity's name", async () => {
        expect(printed((await run("Names")).ctx)).toEqual(["Ann", "Bob", "Guards", "Thieves"]);
    });

    test("it nests, an inner loop reading the outer loop variable", async () => {
        expect(printed((await run("Nobody")).ctx)).toEqual([10, 20, 10]);
    });
});

describe("a loop variable as a query end", () => {
    test("reads the fact variable of each member", async () => {
        expect(printed((await run("Standings")).ctx)).toEqual([2, 4]);
    });

    test("writes the fact variable of each member", async () => {
        const { ctx } = await run("Raise");
        expect(ctx.pendingOverlayWrites).toEqual([
            { path: standing("Ann", "Guards"), value: 9 },
            { path: standing("Bob", "Guards"), value: 9 },
        ]);
    });

    test("a write is read back after it is flushed", async () => {
        const { ctx, worldState, } = await run("Raise");
        flush(ctx, worldState);
        const ann = worldState.World.npcs.find((n: any) => n.name === "Ann").relations[0];
        expect(ann.variables.find((v: any) => v.target === "Standing").value).toBe(9);
    });

    test("a bare query with a loop variable is the existence of that fact", async () => {
        expect(printed((await run("Check")).ctx)).toEqual([true, false, false]);
    });

    test("an alias of an entity works as an end too", async () => {
        expect(printed((await run("Alias")).ctx)).toEqual([7]);
    });

    test("reading a fact variable of a fact that is not written is an error", async () => {
        await expect(run("NotMember")).rejects.toThrow(/No "Member of" relation/);
    });
});
