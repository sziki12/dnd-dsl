import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Model } from "../src/generated/ast.js";
import { createDndDslServices, type DndDslServices } from "../src/dnd-dsl-module.js";

let services: DndDslServices;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(async () => {
    services = createDndDslServices(EmptyFileSystem).DndDsl;
    parse = parseHelper<Model>(services);
});

/** Labels the LSP would offer at `<|>` in `text` (the marker is stripped before parsing). */
async function completionLabelsAt(text: string): Promise<string[]> {
    const offset = text.indexOf('<|>');
    const source = text.replace('<|>', '');
    const document = await parse(source, { validation: false });
    const td = document.textDocument;
    const list = await services.lsp.CompletionProvider!.getCompletion(document, {
        textDocument: { uri: td.uri },
        position: td.positionAt(offset),
    });
    return (list?.items ?? []).map(i => i.label);
}

describe('StateName::Value completion', () => {

    test('after `Disposition::` the state value names are offered', async () => {
        const labels = await completionLabelsAt(
            `world "T"\nstate Disposition { Hostile, Neutral, Friendly }\nnpc "Aria"\n    let mood: Disposition = Disposition::<|>`,
        );
        expect(labels).toEqual(expect.arrayContaining(['Hostile', 'Neutral', 'Friendly']));
    });

    test('a second state\'s values are not offered', async () => {
        const labels = await completionLabelsAt(
            `world "T"\nstate Disposition { Hostile, Neutral, Friendly }\nstate Alarm { Green, Red }\nnpc "Aria"\n    let mood: Disposition = Disposition::<|>`,
        );
        expect(labels).not.toContain('Green');
        expect(labels).not.toContain('Red');
    });

    test('completion works in an `is` comparison RHS', async () => {
        const labels = await completionLabelsAt(
            `world "T"\nstate Disposition { Hostile, Neutral, Friendly }\nfunction f return 1 is Disposition::<|>`,
        );
        expect(labels).toEqual(expect.arrayContaining(['Hostile', 'Neutral', 'Friendly']));
    });

});

describe('RefChain . member completion', () => {

    const WORLD = [
        'world "T"',
        'location "High Castle"',
        '    let Resources = object',
        '        let Gold = 2000',
        '    end',
        '    let Danger = 5',
        'location "Barracks"',
        '    let Danger = 9',
        'npc "Aria"',
        '    let trust = 3',
    ].join('\n');

    test('after `location "X" . ` the location\'s own variables are offered', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f return location "High Castle" . <|>`);
        // Also offers the built-in fields (sublocations/exits/variables/name/description) -
        // covered separately in the 'RefChain . field completion' block below.
        expect(labels).toEqual(expect.arrayContaining(['Danger', 'Resources']));
    });

    test('a same-named variable on another location is not offered', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f return location "High Castle" . <|>`);
        expect(labels).not.toContain('trust');
        // "Danger" appears once (this location's), not duplicated from "Barracks"
        expect(labels.filter(l => l === 'Danger')).toHaveLength(1);
    });

    test('after `npc "X" . ` the npc\'s variables are offered', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f return npc "Aria" . <|>`);
        // Also offers the built-in fields (variables/name/description) - see below.
        expect(labels).toEqual(expect.arrayContaining(['trust']));
    });

    test('a deeper segment resolves against the preceding member (`object` fields)', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f return location "High Castle" . Resources . <|>`);
        expect(labels).toEqual(['Gold']);
    });

    test('a half-typed member is fuzzy-filtered', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f return location "High Castle" . Res<|>`);
        expect(labels).toContain('Resources');
        expect(labels).not.toContain('Danger');
    });

    test('member completion fires on a `set` target too', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\nset npc "Aria" . <|> = 1`);
        expect(labels).toEqual(['trust']);
    });

    test('the first chain segment is not treated as a member (global names still offered)', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\n    let local = 1\n    return l<|>`);
        expect(labels).toContain('local');
    });

    test('an unknown preceding entity yields no member candidates', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f return location "Nowhere" . <|>`);
        expect(labels).not.toContain('Danger');
        expect(labels).not.toContain('Resources');
    });

});

describe('RefChain . field completion', () => {

    const WORLD = [
        'world "T"',
        'location "High Castle"',
        '    exit "gate" to "Barracks"',
        '    let Resources = object',
        '        let Gold = 2000',
        '    end',
        '    sublocations',
        '        location "Dungeon"',
        '    end',
        'location "Barracks"',
    ].join('\n');

    test('bare dot offers the built-in fields alongside real variables', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\n    print location "High Castle" . <|>`);
        expect(labels).toEqual(expect.arrayContaining(
            ['Resources', 'sublocations', 'exits', 'variables', 'name', 'description']));
    });

    test('a half-typed field name is fuzzy-filtered', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\n    print location "High Castle" . sub<|>`);
        expect(labels).toEqual(['sublocations']);
    });

    test('fields are not offered after an existing member segment', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\n    print location "High Castle" . Resources . <|>`);
        expect(labels).toEqual(['Gold']);
    });

    test('fields are not offered on a `set` target - they are read-only', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\n    set location "High Castle" . <|> = 1`);
        // Resources (a real variable) is still a legal set target; the built-in
        // fields (sublocations/exits/variables/name/description) are not.
        expect(labels).toEqual(['Resources']);
    });

    test('a `for ... in` source still offers collection fields', async () => {
        const labels = await completionLabelsAt(`${WORLD}\nfunction f\n    for x in world . <|>`);
        expect(labels).toEqual(expect.arrayContaining(['npcs', 'locations', 'quests']));
    });

});

describe('entity-name completion', () => {

    // Own services instance - `IndexManager.allElements` is workspace-global, so a
    // shared workspace would leak entity names from other describe blocks' fixtures.
    let ownServices: DndDslServices;
    let ownParse: ReturnType<typeof parseHelper<Model>>;
    beforeAll(async () => {
        ownServices = createDndDslServices(EmptyFileSystem).DndDsl;
        ownParse = parseHelper<Model>(ownServices);
    });

    const WORLD = [
        'world "T"',
        'location "Forest Of The Damned"',
        '    let Danger = 5',
        'location "Location"',
        'npc "First NPC"',
        '    let health = 100',
        'quest "Rising Dead"',
        '    objective "o"',
        'event "The Bell"',
    ].join('\n');

    async function editAt(text: string): Promise<{ label: string; newText?: string; detail?: string }[]> {
        const offset = text.indexOf('<|>');
        const source = text.replace('<|>', '');
        const document = await ownParse(source, { validation: false });
        const td = document.textDocument;
        const list = await ownServices.lsp.CompletionProvider!.getCompletion(document, {
            textDocument: { uri: td.uri },
            position: td.positionAt(offset),
        });
        return (list?.items ?? []).map(i => ({
            label: i.label,
            newText: (i.textEdit as { newText?: string } | undefined)?.newText,
            detail: i.detail,
        }));
    }

    test('after `location "` all location names are offered', async () => {
        const items = await editAt(`${WORLD}\nfunction f return location "<|>`);
        expect(items.map(i => i.label).sort()).toEqual(['Forest Of The Damned', 'Location']);
        // opening quote already typed -> edit adds only the name + closing quote
        expect(items.find(i => i.label === 'Location')?.newText).toBe('Location"');
    });

    test('before the opening quote the edit inserts both quotes', async () => {
        const items = await editAt(`${WORLD}\nfunction f return location <|>`);
        expect(items.find(i => i.label === 'Location')?.newText).toBe('"Location"');
    });

    test('a multi-word name still completes after the space (base drops this)', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f return location "Forest Of<|>`)).map(i => i.label);
        expect(labels).toEqual(['Forest Of The Damned']);
    });

    test('`npc "` offers npc names', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f return npc "<|>`)).map(i => i.label);
        expect(labels).toEqual(['First NPC']);
    });

    test('`quest "` offers quest names (base fails here)', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f return quest "<|>`)).map(i => i.label);
        expect(labels).toContain('Rising Dead');
    });

    test('`trigger "` offers event names', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f\ntrigger "<|>`)).map(i => i.label);
        expect(labels).toEqual(['The Bell']);
    });

    test('fires on a `set` target', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f\nset location "<|> = 1`)).map(i => i.label);
        expect(labels.sort()).toEqual(['Forest Of The Damned', 'Location']);
    });

    test('a non-matching prefix yields nothing (falls through)', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f return location "Zzz<|>`)).map(i => i.label);
        expect(labels).not.toContain('Forest Of The Damned');
        expect(labels).not.toContain('Location');
    });

    test('an objective name two quests share is offered once per quest, with the quest as detail', async () => {
        const items = await editAt([
            'world "T"',
            'quest "A"',
            '    objective "Report back"',
            '    objective "Only A"',
            'quest "B"',
            '    objective "Report back"',
            'event "E"',
            '    print objective "<|>',
        ].join('\n'));
        const shared =items.filter(i => i.label === 'Report back').map(i => i.detail).sort();
        expect(shared).toEqual(['Objective of A', 'Objective of B']);
        expect(items.filter(i => i.label === 'Only A').map(i => i.detail)).toEqual(['Objective']);
    });

    test('an existing closing quote is consumed by the edit', async () => {
        const items = await editAt(`${WORLD}\nfunction f return npc "<|>"`);
        const item = items.find(i => i.label === 'First NPC');
        expect(item?.newText).toBe('First NPC"');
    });

    test('inside a plain string nothing is offered, no keywords and no names', async () => {
        const labels = (await editAt(`${WORLD}\nfunction f\nprint "the Loc<|>`)).map(i => i.label);
        expect(labels).toEqual([]);
    });

    describe.each(['complete', 'fail'])('`%s objective from quest "Q" -> "O"`', verb => {
        test('after `objective` the only thing to write is `from`, not an objective name', async () => {
            const labels = (await editAt(`${WORLD}\nfunction f\n${verb} objective <|>`)).map(i => i.label);
            expect(labels).toContain('from');
            expect(labels).not.toContain('o');
        });

        test('a half-typed `from` is still offered', async () => {
            const labels = (await editAt(`${WORLD}\nfunction f\n${verb} objective fr<|>`)).map(i => i.label);
            expect(labels).toContain('from');
        });

        test('`from` is followed by `quest`', async () => {
            const labels = (await editAt(`${WORLD}\nfunction f\n${verb} objective from <|>`)).map(i => i.label);
            expect(labels).toContain('quest');
        });

        test('the quest name is offered with its quotes', async () => {
            const items = await editAt(`${WORLD}\nfunction f\n${verb} objective from quest <|>`);
            expect(items.find(i => i.label === 'Rising Dead')?.newText).toBe('"Rising Dead"');
        });

        test('a finished quest name is followed by `->`', async () => {
            const labels = (await editAt(`${WORLD}\nfunction f\n${verb} objective from quest "Rising Dead" <|>`)).map(i => i.label);
            expect(labels).toContain('->');
        });

        test('the objective after `->` is offered with its quotes', async () => {
            const items = await editAt(`${WORLD}\nfunction f\n${verb} objective from quest "Rising Dead" -> <|>`);
            expect(items.find(i => i.label === 'o')?.newText).toBe('"o"');
        });
    });

});

describe('completion trigger characters', () => {

    test('the provider advertises `.` and `"`', () => {
        expect(services.lsp.CompletionProvider!.completionOptions?.triggerCharacters?.sort()).toEqual(['"', '.']);
    });

});
