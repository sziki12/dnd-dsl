import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../../src/dnd-dsl-module.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

describe('let slots on quest / objective / npc / world', () => {

    test('parses and serializes a world with variables on every entity kind', async () => {
        const document = await parse(`
            world "Test"
            let campaignPhase = "Act1"
            npc "Aria"
                let hp = 10
            quest "Rising Dead"
                let progress = 0
                objective "Find the tomb"
                    let clue = "none"
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);

        const model = document.parseResult.value;
        expect(model.World.variables[0].target).toBe('campaignPhase');
        expect(model.World.npcs[0].variables[0].target).toBe('hp');
        expect(model.World.quests[0].variables[0].target).toBe('progress');
        expect(model.World.quests[0].objectives[0].variables[0].target).toBe('clue');

        const worldState = JSON.parse(services.serializer.JsonSerializer.serialize(model));
        expect(worldState.World.quests[0].variables[0].target).toBe('progress');
        expect(worldState.World.quests[0].objectives[0].variables[0].target).toBe('clue');
    });

    test('a quest variable placed after an on-completed handler is still owned by the quest, not the handler body', async () => {
        const document = await parse(`
            world "Test"
            quest "Q"
                let progress = 0
                on completed
                    let done = true
                objective "O"
        `, { validation: true });
        expect(document.parseResult.parserErrors).toHaveLength(0);
        // `Status` is the built-in one every quest gets, after the declared ones.
        expect(document.parseResult.value.World.quests[0].variables.map(v => v.target)).toEqual(['progress', 'Status']);
    });

});
