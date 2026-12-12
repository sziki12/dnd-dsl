import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type AstNode } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";
import {
    canonicalStatePath,
    findLocationByPath,
    nodeToStatePath,
    resolveVariableContainer,
    statePathToNode,
    unwrapExpression,
    type StatePath,
} from "../../src/evaluation/dnd-dsl-state-path.js";
import { canonicalOverlayEntries, canonicalReminder } from "../../src/evaluation/dnd-dsl-state-migration.js";
import { encodeStatePath } from "../../src/evaluation/dnd-dsl-state-path.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

async function parseModel(input: string): Promise<Model> {
    const document = await parse(input, { validation: true });
    const errors = (document.diagnostics ?? []).filter(d => d.severity === 1);
    if (errors.length > 0) throw new Error("Unexpected validation errors: " + errors.map(e => e.message).join(", "));
    return document.parseResult.value;
}

// Two dungeons that each have an Entrance with its own Torches, a deeper Hall, and a Barrel whose name is used once.
const WORLD = `
    world "T"

    location "Dungeon 1"
        sublocations
            location "Entrance"
                let Torches = 1
                sublocations
                    location "Hall"
                        let Torches = 10
                end
        end

    location "Dungeon 2"
        sublocations
            location "Entrance"
                let Torches = 2
        end

    location "Cellar"
        sublocations
            location "Barrel"
                let Water = 5
        end
`;

const loc = (...names: string[]): StatePath => names.map(name => ({ kind: "location" as const, name }));
const variable = (target: string) => ({ kind: "variable" as const, target });

/** The variable a path addresses, as `value`, so a failing comparison never prints an AST. */
function valueAt(model: Model, path: StatePath): unknown {
    const node = statePathToNode(model, path) as { value?: unknown } | undefined;
    const value = node?.value;
    // A declared value is an expression node; one written over it (the overlay) is the plain value.
    if (typeof value !== "object" || value === null) return value;
    return (unwrapExpression(value as AstNode) as { val?: unknown } | undefined)?.val;
}

describe("a sublocation is addressed through its parents", () => {
    test("the path of a variable runs from the top-level location down", async () => {
        const model = await parseModel(WORLD);
        const [d1, d2] = model.World.locations;
        expect(nodeToStatePath(d1.sublocations[0].variables[0])).toEqual([...loc("Dungeon 1", "Entrance"), variable("Torches")]);
        expect(nodeToStatePath(d2.sublocations[0].variables[0])).toEqual([...loc("Dungeon 2", "Entrance"), variable("Torches")]);
        expect(nodeToStatePath(d1.sublocations[0].sublocations[0].variables[0])).toEqual([...loc("Dungeon 1", "Entrance", "Hall"), variable("Torches")]);
        expect(nodeToStatePath(d1.sublocations[0])).toEqual(loc("Dungeon 1", "Entrance"));
        expect(nodeToStatePath(d1)).toEqual(loc("Dungeon 1"));
    });

    test("two sublocations of the same name resolve to their own variables", async () => {
        const model = await parseModel(WORLD);
        expect(valueAt(model, [...loc("Dungeon 1", "Entrance"), variable("Torches")])).toBe(1);
        expect(valueAt(model, [...loc("Dungeon 2", "Entrance"), variable("Torches")])).toBe(2);
        expect(valueAt(model, [...loc("Dungeon 1", "Entrance", "Hall"), variable("Torches")])).toBe(10);
    });

    test("every path round-trips to the very node it came from", async () => {
        const model = await parseModel(WORLD);
        const [d1, d2] = model.World.locations;
        for (const decl of [d1.sublocations[0].variables[0], d2.sublocations[0].variables[0], d1.sublocations[0].sublocations[0].variables[0]]) {
            const path = nodeToStatePath(decl)!;
            expect(statePathToNode(model, path) === decl).toBe(true);
        }
    });

    test("a path through the wrong parent does not resolve", async () => {
        const model = await parseModel(WORLD);
        expect(statePathToNode(model, [...loc("Dungeon 2", "Hall"), variable("Torches")])).toBeUndefined();
        expect(statePathToNode(model, [...loc("Dungeon 2", "Entrance", "Hall"), variable("Torches")])).toBeUndefined();
        expect(statePathToNode(model, [...loc("Nowhere", "Entrance"), variable("Torches")])).toBeUndefined();
    });

    test("only a single name may be an old-style address: a longer path must start at a top-level location", async () => {
        const model = await parseModel(WORLD);
        // "Barrel" is the only one of its name, but a path that goes on past it from there is not an old-style address.
        expect(statePathToNode(model, [...loc("Barrel", "Nope"), variable("Water")])).toBeUndefined();
        expect(statePathToNode(model, [...loc("Hall", "Entrance"), variable("Torches")])).toBeUndefined();
        expect(canonicalStatePath(model, [...loc("Barrel", "Nope"), variable("Water")])).toBeUndefined();
    });

    test("the served JSON resolves the same way, and writing one leaves the other alone", async () => {
        const model = await parseModel(WORLD);
        const served = JSON.parse(services.serializer.JsonSerializer.serialize(model)) as Model;
        const first = statePathToNode(served, [...loc("Dungeon 1", "Entrance"), variable("Torches")]) as unknown as { value: unknown };
        first.value = 99;
        expect(valueAt(served, [...loc("Dungeon 1", "Entrance"), variable("Torches")])).toBe(99);
        expect(valueAt(served, [...loc("Dungeon 2", "Entrance"), variable("Torches")])).toBe(2);
    });

    test("a variable that does not exist yet has a container to be created in", async () => {
        const model = await parseModel(WORLD);
        const found = resolveVariableContainer(model, [...loc("Dungeon 2", "Entrance"), variable("Fresh")])!;
        expect(found.target).toBe("Fresh");
        expect(found.variables.map(v => v.target)).toEqual(["Torches"]);
        expect(found.variables === model.World.locations[1].sublocations[0].variables).toBe(true);
    });
});

describe("an old-style address (the sublocation's own name alone)", () => {
    test("resolves while exactly one location has the name", async () => {
        const model = await parseModel(WORLD);
        expect(valueAt(model, [...loc("Barrel"), variable("Water")])).toBe(5);
        expect(valueAt(model, [...loc("Hall"), variable("Torches")])).toBe(10);
    });

    test("does not resolve when more than one location has the name", async () => {
        const model = await parseModel(WORLD);
        expect(statePathToNode(model, [...loc("Entrance"), variable("Torches")])).toBeUndefined();
    });

    test("a top-level location of that name is the one meant", async () => {
        const model = await parseModel(`
            world "T"
            location "Dungeon"
                sublocations
                    location "Entrance"
                        let Torches = 8
                end
            location "Entrance"
                let Torches = 7
        `);
        expect(valueAt(model, [...loc("Entrance"), variable("Torches")])).toBe(7);
        expect(valueAt(model, [...loc("Dungeon", "Entrance"), variable("Torches")])).toBe(8);
    });

    test("findLocationByPath needs a name", async () => {
        const model = await parseModel(WORLD);
        expect(findLocationByPath(model.World.locations, [])).toBeUndefined();
    });
});

describe("canonicalStatePath", () => {
    test("writes an old-style address with its parents, keeping what follows", async () => {
        const model = await parseModel(WORLD);
        expect(canonicalStatePath(model, [...loc("Barrel"), variable("Water")])).toEqual([...loc("Cellar", "Barrel"), variable("Water")]);
        expect(canonicalStatePath(model, [...loc("Hall"), variable("Torches")])).toEqual([...loc("Dungeon 1", "Entrance", "Hall"), variable("Torches")]);
    });

    test("leaves a full path alone, whether or not its variable exists yet", async () => {
        const model = await parseModel(WORLD);
        const full = [...loc("Dungeon 2", "Entrance"), variable("Torches")];
        expect(canonicalStatePath(model, full)).toEqual(full);
        expect(canonicalStatePath(model, [...loc("Barrel"), variable("Brand New")])).toEqual([...loc("Cellar", "Barrel"), variable("Brand New")]);
    });

    test("is nothing when the location does not resolve or the name is shared", async () => {
        const model = await parseModel(WORLD);
        expect(canonicalStatePath(model, [...loc("Entrance"), variable("Torches")])).toBeUndefined();
        expect(canonicalStatePath(model, [...loc("Nowhere"), variable("Torches")])).toBeUndefined();
        expect(canonicalStatePath(model, [...loc("Dungeon 2", "Hall"), variable("Torches")])).toBeUndefined();
    });

    test("a path that does not start with a location is returned as it is", async () => {
        const model = await parseModel(WORLD);
        const quest: StatePath = [{ kind: "quest", name: "Q" }, variable("Status")];
        expect(canonicalStatePath(model, quest)).toEqual(quest);
        expect(canonicalStatePath(model, [{ kind: "world" }, variable("X")])).toEqual([{ kind: "world" }, variable("X")]);
    });
});

describe("state saved with old-style addresses", () => {
    test("overlay keys are rewritten, unresolvable ones kept, and a new key beats an old one for the same variable", async () => {
        const model = await parseModel(WORLD);
        const key = (path: StatePath) => encodeStatePath(path);
        const result = canonicalOverlayEntries(model, {
            [key([...loc("Barrel"), variable("Water")])]: 6,
            [key([...loc("Hall"), variable("Torches")])]: 11,
            [key([...loc("Hall"), variable("Gone")])]: 0,
            [key([...loc("Cellar", "Barrel"), variable("Water")])]: 7,
            [key([...loc("Entrance"), variable("Torches")])]: 3,
            [key([{ kind: "quest", name: "Q" }, variable("Status")])]: "Started",
            "not json": 1,
        });
        expect(result).toEqual({
            [key([...loc("Cellar", "Barrel"), variable("Water")])]: 7,
            [key([...loc("Dungeon 1", "Entrance", "Hall"), variable("Torches")])]: 11,
            [key([...loc("Dungeon 1", "Entrance", "Hall"), variable("Gone")])]: 0,
            [key([...loc("Entrance"), variable("Torches")])]: 3,
            [key([{ kind: "quest", name: "Q" }, variable("Status")])]: "Started",
            "not json": 1,
        });
    });

    test("an overlay that is already current comes back equal", async () => {
        const model = await parseModel(WORLD);
        const entries = { [encodeStatePath([...loc("Dungeon 2", "Entrance"), variable("Torches")])]: 4 };
        expect(canonicalOverlayEntries(model, entries)).toEqual(entries);
    });

    test("a reminder's pin is rewritten; one without a pin, or an unresolvable one, is as it was", async () => {
        const model = await parseModel(WORLD);
        const reminder = { id: "r1", pin: [...loc("Barrel")] as StatePath };
        expect(canonicalReminder(model, reminder)).toEqual({ id: "r1", pin: loc("Cellar", "Barrel") });

        const plain = { id: "r2" } as { id: string; pin?: StatePath };
        expect(canonicalReminder(model, plain) === plain).toBe(true);

        const lost = { id: "r3", pin: [...loc("Entrance")] as StatePath };
        expect(canonicalReminder(model, lost) === lost).toBe(true);
    });
});
