import { describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model, RefChain } from "../../src/generated/ast.js";
import { isLocationRefItem, isObjectiveRefItem, isPrintStatement, isRefChain } from "../../src/generated/ast.js";
import { chainHead, unwrapExpression } from "../../src/evaluation/dnd-dsl-state-path.js";
import { createDndDslServices } from "../../src/dnd-dsl-module.js";
import { registerBuiltinDocument } from "../../src/builtin-documents.js";

// Fresh services per case: an objective is not in its document's local scope, so its name is
// resolved through the global index, where an earlier case's document would shadow this one.
async function open(source: string) {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    return parseHelper<Model>(created.DndDsl)(source, { validation: true });
}

async function errorsFor(source: string): Promise<string[]> {
    const document = await open(source);
    return [
        ...document.parseResult.parserErrors.map(e => e.message),
        ...(document.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message),
    ];
}

const WORLD = `
    world "T"

    location "Dungeon"
        entry "Level 1"
        sublocations
            location "Level 1"
                sublocations
                    location "Entrance"
                        let Torches = 3
                end
            location "Level 2"
        end

    location "Elsewhere"

    quest "Q"
        objective "O"
        objective "P"
            let Notes = [1, 2]

    quest "R"
        objective "Z"
`;

/** The chain of each print statement of the event "E". */
async function chainsOf(source: string): Promise<RefChain[]> {
    const document = await open(source);
    const event = document.parseResult.value.World.events.find(e => e.name === "E");
    expect(event).toBeDefined();
    return event!.codeBlock!.code
        .filter(isPrintStatement)
        .map(p => unwrapExpression(p.value))
        .filter(isRefChain);
}

describe("stepping down to a child", () => {
    test("the arrow and the selector parse and link, alone and mixed", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print location "Dungeon" -> "Level 1" -> "Entrance"
                print location "Dungeon" . sublocations "Level 1" . sublocations "Entrance"
                print location "Dungeon" . sublocations "Level 1" -> "Entrance"
                print location "Dungeon" -> "Level 1" . sublocations "Entrance"
                print quest "Q" -> "O"
                print quest "Q" . objectives "O"
        `)).toEqual([]);
    });

    test("both spellings denote the very entity the plain head denotes", async () => {
        const chains = await chainsOf(`${WORLD}
            event "E"
                print location "Entrance"
                print location "Dungeon" -> "Level 1" -> "Entrance"
                print location "Dungeon" . sublocations "Level 1" . sublocations "Entrance"
                print objective "O"
                print quest "Q" -> "O"
                print quest "Q" . objectives "O"
        `);
        // Compared by identity, but reported by name: a failing `toBe` on two AST nodes would print the whole tree.
        const target = (chain: RefChain) => {
            const head = chainHead(chain);
            return isLocationRefItem(head) || isObjectiveRefItem(head) ? head.val.val.ref : undefined;
        };
        const same = (a: RefChain, b: RefChain) => {
            expect(target(a)?.name).toBeDefined();
            expect(target(a)?.name).toBe(target(b)?.name);
            expect(target(a) === target(b)).toBe(true);
        };
        same(chains[0], chains[1]);
        same(chains[0], chains[2]);
        same(chains[3], chains[4]);
        same(chains[3], chains[5]);
        expect(target(chains[0])?.name).toBe("Entrance");
        expect(target(chains[3])?.name).toBe("O");
    });

    test("members, fields and indexes continue after the step", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print location "Dungeon" -> "Level 1" -> "Entrance" . Torches
                print quest "Q" -> "P" . Status
                print quest "Q" . objectives "P" . Notes[1]
                print quest "Q" -> "P" . name
                print location "Dungeon" -> "Level 1" . sublocations[0] . name
                print location "Dungeon" . sublocations "Level 1" . sublocations["Entrance"] . Torches
        `)).toEqual([]);
    });

    test("`. sublocations` and `. objectives` with no name after them are still the collection", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                for s in location "Dungeon" . sublocations do
                    print s . name
                end
                for o in quest "Q" . objectives do
                    print o . Status
                end
                print location "Dungeon" . sublocations[0] . name
        `)).toEqual([]);
    });

    test("`set`, an alias, a handler target and a variable's value take a step like any head", async () => {
        expect(await errorsFor(`${WORLD}
            location "Other"
                let Watched = quest "Q" -> "O" . Status
                on change quest "Q" -> "O" . Status to "Completed" do
                    print 1
                end
            event "E"
                set quest "Q" -> "O" . Status = "Completed"
                set location "Dungeon" -> "Level 1" -> "Entrance" . Torches = 2
                let o = quest "Q" -> "P"
                print o . Notes
        `)).toEqual([]);
    });
});

describe("a name that is not a child", () => {
    test("is a linking error, although the name exists elsewhere", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                print location "Dungeon" -> "Elsewhere"
                print location "Dungeon" -> "Entrance"
                print quest "Q" -> "Z"
                print quest "Q" . objectives "Z"
        `);
        expect(errors).toEqual([
            '"Elsewhere" is not a sublocation of location "Dungeon". Available: Level 1, Level 2.',
            '"Entrance" is not a sublocation of location "Dungeon". Available: Level 1, Level 2.',
            '"Z" is not an objective of quest "Q". Available: O, P.',
            '"Z" is not an objective of quest "Q". Available: O, P.',
        ]);
    });

    test("says so when the parent has no children at all", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print location "Elsewhere" -> "Entrance"
        `)).toEqual(['"Entrance" is not a sublocation of location "Elsewhere". It has none.']);
    });

    test("a name that exists nowhere gets the same message", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                print location "Dungeon" -> "Nope"
        `)).toEqual(['"Nope" is not a sublocation of location "Dungeon". Available: Level 1, Level 2.']);
    });

    test("does not pile a second error on a parent that is itself wrong", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                print location "Nowhere" -> "Entrance"
        `);
        expect(errors.filter(e => e.includes("Could not resolve reference"))).toHaveLength(1);
        expect(errors[0]).toContain("Nowhere");
    });
});

describe("what is not a step", () => {
    test("an arrow after an npc, `world`, or a variable does not parse", async () => {
        const world = `${WORLD}
            npc "Aria"
        `;
        for (const bad of [`npc "Aria" -> "x"`, `world -> "x"`]) {
            const errors = await errorsFor(`${world}
                event "E"
                    print ${bad}
            `);
            expect(errors.length, bad).toBeGreaterThan(0);
        }
    });

    test("a quest takes one step, since an objective has no objectives", async () => {
        const errors = await errorsFor(`${WORLD}
            event "E"
                print quest "Q" -> "O" -> "P"
        `);
        expect(errors.length).toBeGreaterThan(0);
    });

    test("a minus and a greater-than elsewhere are not an arrow", async () => {
        expect(await errorsFor(`${WORLD}
            event "E"
                let a = 5
                print a - 3
                print a > 3
                print a -3 > 1
        `)).toEqual([]);
    });
});

describe("`entry` names one of the owner's own sublocations", () => {
    test("a sublocation links", async () => {
        const document = await open(WORLD);
        expect(document.parseResult.parserErrors).toEqual([]);
        expect((document.diagnostics ?? []).filter(d => d.severity === 1)).toEqual([]);
        expect(document.parseResult.value.World.locations[0].entry?.entry.ref?.name).toBe("Level 1");
    });

    test("another location, or a deeper one, is an error", async () => {
        for (const target of ["Elsewhere", "Entrance"]) {
            const errors = await errorsFor(WORLD.replace('entry "Level 1"', `entry "${target}"`));
            expect(errors, target).toEqual([`"${target}" is not a sublocation of location "Dungeon". Available: Level 1, Level 2.`]);
        }
    });

    test("a location with no sublocations has nothing to enter", async () => {
        const errors = await errorsFor(`
            world "T"
            location "A"
                entry "B"
            location "B"
        `);
        expect(errors).toEqual(['"B" is not a sublocation of location "A". It has none.']);
    });
});

interface Offered {
    label: string;
    newText: string | undefined;
    /** The text the edit replaces, so a bare name is told from a quoted one by what is left on the line. */
    replaced: string;
}

async function offeredAt(marked: string): Promise<Offered[]> {
    const created = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(created.shared);
    const offset = marked.indexOf("<|>");
    const document = await parseHelper<Model>(created.DndDsl)(marked.replace("<|>", ""), { validation: false });
    const td = document.textDocument;
    const list = await created.DndDsl.lsp.CompletionProvider!.getCompletion(document, {
        textDocument: { uri: td.uri },
        position: td.positionAt(offset),
    });
    return (list?.items ?? []).map(i => {
        const edit = i.textEdit && "range" in i.textEdit ? i.textEdit : undefined;
        return {
            label: i.label,
            newText: edit?.newText,
            replaced: edit ? td.getText(edit.range) : "",
        };
    });
}

async function labelsAt(marked: string): Promise<string[]> {
    return (await offeredAt(marked)).map(i => i.label);
}

describe("completion offers only the children the step may name", () => {
    const at = (line: string) => labelsAt(`${WORLD}\n    event "E"\n        ${line}`);

    test("after an arrow, with the quote open, closed or half typed", async () => {
        expect(await at('print location "Dungeon" -> "<|>')).toEqual(["Level 1", "Level 2"]);
        expect(await at('print location "Dungeon" -> "<|>"')).toEqual(["Level 1", "Level 2"]);
        expect(await at('print location "Dungeon" -> "Level 2<|>')).toEqual(["Level 2"]);
    });

    test("after the selector, and one step deeper", async () => {
        expect(await at('print location "Dungeon" . sublocations "<|>')).toEqual(["Level 1", "Level 2"]);
        expect(await at('print location "Dungeon" -> "Level 1" -> "<|>')).toEqual(["Entrance"]);
        expect(await at('print location "Dungeon" . sublocations "Level 1" . sublocations "<|>')).toEqual(["Entrance"]);
    });

    test("a quest's objectives, and not another quest's", async () => {
        expect(await at('print quest "Q" -> "<|>')).toEqual(["O", "P"]);
        expect(await at('print quest "Q" . objectives "<|>')).toEqual(["O", "P"]);
        expect(await at('print quest "R" -> "<|>')).toEqual(["Z"]);
    });

    test("nothing for a collection the head does not have", async () => {
        expect(await at('print quest "Q" . sublocations "<|>')).toEqual([]);
        expect(await at('print location "Nowhere" -> "<|>')).toEqual([]);
    });

    test("`entry` offers the sublocations of the location it sits in", async () => {
        expect(await labelsAt(`
            world "T"
            location "Fresh"
                entry "<|>"
                sublocations
                    location "A1"
                    location "A2"
                end
            location "Other"
        `)).toEqual(["A1", "A2"]);
    });

    test("a plain `location \"` still offers every location", async () => {
        expect(await at('print location "<|>')).toEqual(expect.arrayContaining(["Dungeon", "Elsewhere", "Level 1", "Entrance"]));
    });
});

describe("completion of a step whose opening quote is not typed yet", () => {
    const WORDY = `${WORLD}
    quest "Rising Dead"
        objective "Geather Bone Fragments"
        objective "Burn The Crypt"
    event "E"
        `;
    const at = (line: string) => offeredAt(`${WORDY}${line}`);

    test("inserts the quoted name after an arrow, never the bare one", async () => {
        const offered = await at('print quest "Rising Dead" -> <|>');
        expect(offered.map(i => i.label)).toEqual(["Geather Bone Fragments", "Burn The Crypt"]);
        expect(offered.map(i => i.newText)).toEqual(['"Geather Bone Fragments"', '"Burn The Crypt"']);
    });

    test("replaces only what is typed of the name", async () => {
        const offered = await at('print quest "Rising Dead" -> Ge<|>');
        expect(offered.map(i => i.label)).toEqual(["Geather Bone Fragments"]);
        expect(offered[0].newText).toBe('"Geather Bone Fragments"');
        expect(offered[0].replaced).toBe("Ge");
    });

    test("works after the selector and one step deeper", async () => {
        expect((await at('print quest "Rising Dead" . objectives <|>')).map(i => i.newText)).toEqual(['"Geather Bone Fragments"', '"Burn The Crypt"']);
        expect((await at('print location "Dungeon" -> "Level 1" -> <|>')).map(i => i.newText)).toEqual(['"Entrance"']);
        expect((await at('print location "Dungeon" -> L<|>')).map(i => i.newText)).toEqual(['"Level 1"', '"Level 2"']);
    });

    test("with the quote typed the edit still adds only the name and the closing quote", async () => {
        const offered = await at('print quest "Rising Dead" -> "Ge<|>');
        expect(offered.map(i => i.newText)).toEqual(['Geather Bone Fragments"']);
    });

    test("`entry` does the same", async () => {
        const offered = await offeredAt(`
            world "T"
            location "Fresh"
                entry <|>
                sublocations
                    location "A 1"
                    location "A 2"
                end
        `);
        expect(offered.map(i => i.newText)).toEqual(['"A 1"', '"A 2"']);
    });

    test("an expression after a step is not taken for a name", async () => {
        expect(await labelsAt(`${WORDY}if quest "Rising Dead" -> "Burn The Crypt" == <|>`)).not.toContain("Geather Bone Fragments");
    });
});

describe("chainHead", () => {
    test("is the last step, else the first head, and tolerates a serialized chain with no steps", () => {
        expect(chainHead({ first: "head" })).toBe("head");
        expect(chainHead({ first: "head", steps: [] })).toBe("head");
        expect(chainHead({ first: "head", steps: ["a", "b"] })).toBe("b");
    });
});
