import fs from 'fs';
import os from 'os';
import path from 'path';
import { readSettings, settingsFilePath, writeSettings } from './settings-store';

describe('settings file location', () => {
    const home = path.join(os.tmpdir(), 'someone');

    it('is the DND_DSL_SETTINGS file when that is set', () => {
        expect(settingsFilePath({ DND_DSL_SETTINGS: '/x/s.json', APPDATA: '/roaming' }, 'win32', home)).toBe('/x/s.json');
    });

    it('is under APPDATA on Windows, or the profile\'s AppData\\Roaming without it', () => {
        expect(settingsFilePath({ APPDATA: path.join(home, 'roaming') }, 'win32', home)).toBe(path.join(home, 'roaming', 'dnd-dsl', 'settings.json'));
        expect(settingsFilePath({}, 'win32', home)).toBe(path.join(home, 'AppData', 'Roaming', 'dnd-dsl', 'settings.json'));
    });

    it('is under Application Support on macOS', () => {
        expect(settingsFilePath({}, 'darwin', home)).toBe(path.join(home, 'Library', 'Application Support', 'dnd-dsl', 'settings.json'));
    });

    it('is under XDG_CONFIG_HOME, or ~/.config, elsewhere', () => {
        expect(settingsFilePath({ XDG_CONFIG_HOME: path.join(home, 'xdg') }, 'linux', home)).toBe(path.join(home, 'xdg', 'dnd-dsl', 'settings.json'));
        expect(settingsFilePath({}, 'linux', home)).toBe(path.join(home, '.config', 'dnd-dsl', 'settings.json'));
    });
});

describe('settings file', () => {
    let dir: string;
    let file: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-'));
        file = path.join(dir, 'nested', 'settings.json');
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    const raw = (text: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    };

    it('is empty when it was never written or cannot be read as JSON', () => {
        expect(readSettings(file)).toEqual({});
        raw('{not json');
        expect(readSettings(file)).toEqual({});
        raw('5');
        expect(readSettings(file)).toEqual({});
        raw('null');
        expect(readSettings(file)).toEqual({});
    });

    it('keeps only the parts that have the right shape', () => {
        raw(JSON.stringify({ sourceFolder: 7, lastWorld: { adventure: 'A' }, extra: true }));
        expect(readSettings(file)).toEqual({});
        raw(JSON.stringify({ sourceFolder: '', lastWorld: 'A' }));
        expect(readSettings(file)).toEqual({});
        raw(JSON.stringify({ sourceFolder: '/saves', lastWorld: { adventure: 'A', world: 'W', more: 1 } }));
        expect(readSettings(file)).toEqual({ sourceFolder: '/saves', lastWorld: { adventure: 'A', world: 'W' } });
    });

    it('is written with its folders made, read back, replaced, and leaves no temporary file', () => {
        writeSettings(file, { sourceFolder: '/one' });
        expect(readSettings(file)).toEqual({ sourceFolder: '/one' });
        writeSettings(file, { sourceFolder: '/two', lastWorld: { adventure: 'A', world: 'W' } });
        expect(readSettings(file)).toEqual({ sourceFolder: '/two', lastWorld: { adventure: 'A', world: 'W' } });
        expect(fs.readdirSync(path.dirname(file))).toEqual(['settings.json']);
    });
});
