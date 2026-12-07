import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    addWorldFile, adventureDir, AdventureError, copyWorld, sidecarPath, createWorld, listAdventures, listNamedStates, readNamedState, saveNamedState, statesDir,
    readAdventureFiles, readWorldFile, worldFilePath, worldFiles, writeWorldFile,
} from './adventure-store';

describe('adventure store', () => {
    let root: string;
    const write = (...parts: string[]) => {
        const content = parts.pop()!;
        const file = path.join(root, ...parts);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
    };
    const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf-8');
    const exists = (...parts: string[]) => fs.existsSync(path.join(root, ...parts));

    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'adventure-')); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    describe('reading and writing a world file', () => {
        it('reads a file with its name and writes it back, by name or as the only file', () => {
            write('A', 'W.dnd', 'world "W"');
            const ref = { adventure: 'A', world: 'W' };
            expect(readWorldFile(root, ref, undefined)).toEqual({ name: 'W.dnd', content: 'world "W"' });
            writeWorldFile(root, ref, 'W.dnd', 'changed');
            expect(read('A', 'W.dnd')).toBe('changed');
        });

        it('refuses a file the world does not have, so nothing is created', () => {
            write('A', 'W.dnd', '');
            expect(() => writeWorldFile(root, { adventure: 'A', world: 'W' }, 'Other.dnd', 'x')).toThrow(AdventureError);
            expect(exists('A', 'Other.dnd')).toBe(false);
        });
    });

    describe('listing', () => {
        it('lists adventures with their worlds, sorted, ignoring other files and hidden folders', () => {
            write('B', 'Two.dnd', '');
            write('B', 'One.dnd', '');
            write('B', 'One.state.json', '{}');
            write('A', 'Only.dnd', '');
            write('.hidden', 'X.dnd', '');
            write('notes.txt', '');
            expect(listAdventures(root)).toEqual([
                { name: 'A', worlds: ['Only'] },
                { name: 'B', worlds: ['One', 'Two'] },
            ]);
        });

        it('an adventure without worlds is listed empty; a missing root is an empty list', () => {
            fs.mkdirSync(path.join(root, 'Empty'));
            expect(listAdventures(root)).toEqual([{ name: 'Empty', worlds: [] }]);
            expect(listAdventures(path.join(root, 'nope'))).toEqual([]);
        });
    });

    describe('paths under the source folder', () => {
        it('builds sidecar and adventure paths from checked names', () => {
            expect(adventureDir(root, 'A')).toBe(path.join(root, 'A'));
            expect(sidecarPath(root, { adventure: 'A', world: 'W' }, 'state')).toBe(path.join(root, 'A', 'W.state.json'));
            expect(sidecarPath(root, { adventure: 'A', world: 'W' }, 'layout')).toBe(path.join(root, 'A', 'W.layout.json'));
            expect(sidecarPath(root, { adventure: 'A', world: 'W' }, 'mapview')).toBe(path.join(root, 'A', 'W.mapview.json'));
        });

        it('refuses a name that would leave the folder or is not a usable folder name', () => {
            for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', 'x\0y', 'CON', undefined, 3]) {
                expect(() => adventureDir(root, bad)).toThrow(AdventureError);
                expect(() => sidecarPath(root, { adventure: bad as string, world: 'W' }, 'state')).toThrow(AdventureError);
                expect(() => sidecarPath(root, { adventure: 'A', world: bad as string }, 'layout')).toThrow(AdventureError);
            }
        });
    });

    describe('creating', () => {
        it('writes a starter file and makes the adventure folder', () => {
            createWorld(root, { adventure: 'New', world: 'Realm' });
            expect(read('New', 'Realm.dnd')).toBe('world "Realm"\n');
        });

        it('refuses an existing world and unusable names', () => {
            write('A', 'W.dnd', 'keep');
            expect(() => createWorld(root, { adventure: 'A', world: 'W' })).toThrow(AdventureError);
            expect(read('A', 'W.dnd')).toBe('keep');
            for (const bad of ['', '..', 'a/b', 'a\\b', 'x:', 'trailing.', 'CON']) {
                expect(() => createWorld(root, { adventure: bad, world: 'W' })).toThrow(AdventureError);
                expect(() => createWorld(root, { adventure: 'A', world: bad })).toThrow(AdventureError);
            }
        });
    });

    describe('copying', () => {
        const seed = () => {
            write('A', 'W.dnd', 'source');
            write('A', 'W.state.json', 'state');
            write('A', 'W.layout.json', 'layout');
            write('A', 'W.mapview.json', 'view');
            write('A', 'W.states', 'Before.json', 'saved');
            write('A', 'Maps.json', '{"Town":"town.png"}');
            write('A', 'Maps', 'Town', 'town.png', 'png');
            write('A', 'Other.dnd', 'other world');
        };

        it('to another world of the same adventure copies the world, not the shared maps', () => {
            seed();
            copyWorld(root, { adventure: 'A', world: 'W' }, { adventure: 'A', world: 'Copy' });
            expect(read('A', 'Copy.dnd')).toBe('source');
            expect(read('A', 'Copy.state.json')).toBe('state');
            expect(read('A', 'Copy.layout.json')).toBe('layout');
            expect(read('A', 'Copy.mapview.json')).toBe('view');
            expect(read('A', 'Copy.states', 'Before.json')).toBe('saved');
            expect(read('A', 'W.dnd')).toBe('source');
        });

        it('to a new adventure brings the maps along', () => {
            seed();
            copyWorld(root, { adventure: 'A', world: 'W' }, { adventure: 'B', world: 'W' });
            expect(read('B', 'W.dnd')).toBe('source');
            expect(read('B', 'Maps.json')).toBe('{"Town":"town.png"}');
            expect(read('B', 'Maps', 'Town', 'town.png')).toBe('png');
            expect(exists('B', 'Other.dnd')).toBe(false);
        });

        it('to an existing adventure keeps that adventure\'s own maps', () => {
            seed();
            write('B', 'Mine.dnd', '');
            write('B', 'Maps.json', '{"mine":true}');
            copyWorld(root, { adventure: 'A', world: 'W' }, { adventure: 'B', world: 'W' });
            expect(read('B', 'Maps.json')).toBe('{"mine":true}');
            expect(exists('B', 'Maps')).toBe(false);
        });

        it('skips sidecars the world does not have', () => {
            write('A', 'W.dnd', 'source');
            copyWorld(root, { adventure: 'A', world: 'W' }, { adventure: 'A', world: 'Copy' });
            expect(exists('A', 'Copy.state.json')).toBe(false);
            expect(exists('A', 'Copy.states')).toBe(false);
        });

        it('refuses a missing source, an existing target and unusable names', () => {
            seed();
            expect(() => copyWorld(root, { adventure: 'A', world: 'Gone' }, { adventure: 'A', world: 'X' })).toThrow(AdventureError);
            expect(() => copyWorld(root, { adventure: 'A', world: 'W' }, { adventure: 'A', world: 'Other' })).toThrow(AdventureError);
            expect(() => copyWorld(root, { adventure: 'A', world: 'W' }, { adventure: '..', world: 'X' })).toThrow(AdventureError);
            expect(read('A', 'Other.dnd')).toBe('other world');
        });
    });

    describe('worlds of several files', () => {
        const ref = { adventure: 'A', world: 'W' };

        it('is its one file, or the .dnd files of its folder in name order, and nothing else of the folder', () => {
            write('A', 'One.dnd', 'one');
            expect(worldFiles(root, { adventure: 'A', world: 'One' })).toEqual({ kind: 'file', files: [path.join(root, 'A', 'One.dnd')] });

            write('A', 'W', 'b-events.dnd', '');
            write('A', 'W', 'a-functions.dnd', '');
            write('A', 'W', 'notes.txt', '');
            write('A', 'W', 'inner', 'deep.dnd', '');
            expect(worldFiles(root, ref)).toEqual({
                kind: 'folder',
                files: [path.join(root, 'A', 'W', 'a-functions.dnd'), path.join(root, 'A', 'W', 'b-events.dnd')],
            });
        });

        it('a folder without a .dnd file is not a world, and a name that is both a file and a folder is refused', () => {
            fs.mkdirSync(path.join(root, 'A', 'W'), { recursive: true });
            expect(() => worldFiles(root, ref)).toThrow('does not exist');
            write('A', 'W.dnd', 'file');
            write('A', 'W', 'part.dnd', '');
            expect(() => worldFiles(root, ref)).toThrow('both a file');
            expect(() => worldFiles(root, { adventure: '..', world: 'W' })).toThrow(AdventureError);
        });

        it('lists a folder world once, next to the one-file worlds, and not the map or state folders', () => {
            write('A', 'Single.dnd', '');
            write('A', 'Split', 'x.dnd', '');
            write('A', 'Split.states', 'S.json', '{}');
            write('A', 'Maps', 'Town', 'map.png', 'png');
            write('A', 'Both.dnd', '');
            write('A', 'Both', 'y.dnd', '');
            expect(listAdventures(root)).toEqual([{ name: 'A', worlds: ['Both', 'Single', 'Split'] }]);
        });

        it('finds one of the files by name, or the only one, and cannot be led out of the world', () => {
            write('A', 'W', 'a.dnd', '');
            write('A', 'W', 'b.dnd', '');
            expect(worldFilePath(root, ref, 'b.dnd')).toBe(path.join(root, 'A', 'W', 'b.dnd'));
            expect(() => worldFilePath(root, ref, undefined)).toThrow('2 files');
            expect(() => worldFilePath(root, ref, 'c.dnd')).toThrow('no file');
            expect(() => worldFilePath(root, ref, '../../secret.dnd')).toThrow('no file');
            write('A', 'Single.dnd', '');
            expect(worldFilePath(root, { adventure: 'A', world: 'Single' }, undefined)).toBe(path.join(root, 'A', 'Single.dnd'));
        });

        it('a new file joins a folder world with the world header', () => {
            write('A', 'W', 'a.dnd', 'world "W"\n');
            expect(addWorldFile(root, ref, 'events')).toBe('events.dnd');
            expect(read('A', 'W', 'events.dnd')).toBe('world "W"\n');
            expect(addWorldFile(root, ref, 'more.dnd')).toBe('more.dnd');
            expect(() => addWorldFile(root, ref, 'events')).toThrow('already has');
        });

        it('a new file turns a one-file world into a folder, keeping its file and the files beside it', () => {
            write('A', 'W.dnd', 'world "W"\nlocation "Town"\n');
            write('A', 'W.state.json', 'state');
            expect(addWorldFile(root, ref, 'events')).toBe('events.dnd');
            expect(exists('A', 'W.dnd')).toBe(false);
            expect(read('A', 'W', 'W.dnd')).toBe('world "W"\nlocation "Town"\n');
            expect(read('A', 'W', 'events.dnd')).toBe('world "W"\n');
            expect(read('A', 'W.state.json')).toBe('state');
            expect(worldFiles(root, ref).kind).toBe('folder');
        });

        it('refuses a new file that would replace the world\'s own, and unusable names, without changing anything', () => {
            write('A', 'W.dnd', 'world "W"\n');
            expect(() => addWorldFile(root, ref, 'W')).toThrow('already has');
            expect(() => addWorldFile(root, ref, '../x')).toThrow(AdventureError);
            expect(() => addWorldFile(root, ref, '')).toThrow(AdventureError);
            expect(read('A', 'W.dnd')).toBe('world "W"\n');
            expect(exists('A', 'W')).toBe(false);
        });

        it('copying a folder world copies every file, each rewritten, and the files beside it', () => {
            write('A', 'W', 'a.dnd', 'world "W"\nA');
            write('A', 'W', 'b.dnd', 'world "W"\nB');
            write('A', 'W.state.json', 'state');
            copyWorld(root, ref, { adventure: 'A', world: 'Copy' }, text => text.replace('"W"', '"Copy"'));
            expect(read('A', 'Copy', 'a.dnd')).toBe('world "Copy"\nA');
            expect(read('A', 'Copy', 'b.dnd')).toBe('world "Copy"\nB');
            expect(read('A', 'Copy.state.json')).toBe('state');
            expect(read('A', 'W', 'a.dnd')).toBe('world "W"\nA');
        });

        it('copying a one-file world rewrites its file too, and an existing folder world is not overwritten', () => {
            write('A', 'W.dnd', 'world "W"\n');
            copyWorld(root, ref, { adventure: 'A', world: 'Copy' }, text => text.replace('"W"', '"Copy"'));
            expect(read('A', 'Copy.dnd')).toBe('world "Copy"\n');
            write('A', 'Taken', 'x.dnd', '');
            expect(() => copyWorld(root, ref, { adventure: 'A', world: 'Taken' })).toThrow('already exists');
        });
    });

    describe('every world of an adventure', () => {
        it('has the text of each file, folder worlds and one-file worlds alike, in name order', () => {
            write('A', 'Zed.dnd', 'zed');
            write('A', 'Map', 'b.dnd', 'b');
            write('A', 'Map', 'a.dnd', 'a');
            write('A', 'Map', 'notes.txt', 'not a world file');
            write('B', 'Other.dnd', 'other');
            expect(readAdventureFiles(root, 'A')).toEqual([
                { world: 'Map', files: [{ name: 'a.dnd', content: 'a' }, { name: 'b.dnd', content: 'b' }] },
                { world: 'Zed', files: [{ name: 'Zed.dnd', content: 'zed' }] },
            ]);
        });

        it('reports a world that cannot be told and still gives the others', () => {
            write('A', 'Both.dnd', 'file');
            write('A', 'Both', 'part.dnd', 'part');
            write('A', 'Fine.dnd', 'fine');
            const worlds = readAdventureFiles(root, 'A');
            expect(worlds.map(w => w.world)).toEqual(['Both', 'Fine']);
            expect(worlds[0].files).toEqual([]);
            expect(worlds[0].problem).toContain('both a file');
            expect(worlds[1].files).toEqual([{ name: 'Fine.dnd', content: 'fine' }]);
        });

        it('refuses an adventure that is not there, and an unusable name', () => {
            expect(() => readAdventureFiles(root, 'Nope')).toThrow('There is no adventure');
            expect(() => readAdventureFiles(root, '..')).toThrow(AdventureError);
        });

        it('an adventure without worlds is an empty list', () => {
            fs.mkdirSync(path.join(root, 'Empty'));
            expect(readAdventureFiles(root, 'Empty')).toEqual([]);
        });
    });

    describe('named states', () => {
        const dir = () => statesDir(root, { adventure: 'A', world: 'W' });

        it('lists nothing when none were saved', () => {
            expect(listNamedStates(dir())).toEqual([]);
        });

        it('stores a state under its name and reads it back', () => {
            const state = { version: 1, entries: { a: 1 }, clock: 5 };
            saveNamedState(dir(), 'Before the dragon', state);
            expect(readNamedState(dir(), 'Before the dragon')).toEqual(state);
            expect(listNamedStates(dir()).map(s => s.name)).toEqual(['Before the dragon']);
        });

        it('saving under an existing name replaces it; the newest comes first', () => {
            saveNamedState(dir(), 'Old', { n: 1 });
            fs.utimesSync(path.join(dir(), 'Old.json'), new Date(2020, 0, 1), new Date(2020, 0, 1));
            saveNamedState(dir(), 'New', { n: 2 });
            saveNamedState(dir(), 'Old', { n: 3 });
            fs.utimesSync(path.join(dir(), 'Old.json'), new Date(2020, 0, 1), new Date(2020, 0, 1));
            expect(readNamedState(dir(), 'Old')).toEqual({ n: 3 });
            expect(listNamedStates(dir()).map(s => s.name)).toEqual(['New', 'Old']);
        });

        it('refuses unusable names, a missing state and a broken file', () => {
            expect(() => saveNamedState(dir(), '../escape', {})).toThrow(AdventureError);
            expect(() => saveNamedState(dir(), '', {})).toThrow(AdventureError);
            expect(() => readNamedState(dir(), 'Nope')).toThrow(AdventureError);
            write('A', 'W.states', 'Broken.json', '{not json');
            expect(() => readNamedState(dir(), 'Broken')).toThrow(AdventureError);
        });
    });
});
