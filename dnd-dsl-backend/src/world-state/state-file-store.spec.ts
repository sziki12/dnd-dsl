import fs from 'fs';
import os from 'os';
import path from 'path';
import { deleteStateFile, readStateFile, writeStateFile } from './state-file-store';

describe('state file store', () => {
    let file: string;

    beforeEach(() => {
        file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'statefile-')), 'W.state.json');
    });

    afterEach(() => {
        fs.rmSync(path.dirname(file), { recursive: true, force: true });
    });

    it('reads nothing when there is no file', () => {
        expect(readStateFile(file)).toBeUndefined();
    });

    it('writes a state and reads the same one back', () => {
        const state = { version: 1 as const, entries: { 'npc:Ann/Gold': 5 }, clock: 12 };
        writeStateFile(file, state);
        expect(readStateFile(file)).toEqual(state);
    });

    it('deletes the file, and deleting a missing one is fine', () => {
        writeStateFile(file, { version: 1, entries: {} });
        deleteStateFile(file);
        expect(fs.existsSync(file)).toBe(false);
        expect(() => deleteStateFile(file)).not.toThrow();
    });
});
