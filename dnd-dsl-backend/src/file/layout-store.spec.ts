import fs from 'fs';
import os from 'os';
import path from 'path';
import { readLayout, writeLayout } from './layout-store';

describe('layout store', () => {
    let dir: string;
    let file: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'));
        file = path.join(dir, 'World.layout.json');
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const TOWN = { Inn: { x: 0.2, y: 0.3 } };

    it('has nothing for a world that was never saved', () => {
        expect(readLayout(file, 'Town')).toEqual({});
        expect(fs.existsSync(file)).toBe(false);
    });

    it('returns what was saved for a map', () => {
        writeLayout(file, 'Town', TOWN);
        expect(readLayout(file, 'Town')).toEqual(TOWN);
    });

    it('the world map is kept apart from a location', () => {
        writeLayout(file, 'Town', TOWN);
        writeLayout(file, '$world', { Town: { x: 0.5, y: 0.5 } });
        expect(readLayout(file, '$world')).toEqual({ Town: { x: 0.5, y: 0.5 } });
        expect(readLayout(file, 'Town')).toEqual(TOWN);
    });

    it('saving one map leaves the others', () => {
        writeLayout(file, 'Town', TOWN);
        writeLayout(file, 'Castle', { Keep: { x: 0.1, y: 0.1 } });
        writeLayout(file, 'Town', { Inn: { x: 0.9, y: 0.9 } });
        expect(readLayout(file, 'Castle')).toEqual({ Keep: { x: 0.1, y: 0.1 } });
        expect(readLayout(file, 'Town')).toEqual({ Inn: { x: 0.9, y: 0.9 } });
    });

    it('a location called __proto__ or constructor is an ordinary key', () => {
        writeLayout(file, '__proto__', TOWN);
        writeLayout(file, 'constructor', { Gate: { x: 0.4, y: 0.4 } });
        expect(readLayout(file, '__proto__')).toEqual(TOWN);
        expect(readLayout(file, 'constructor')).toEqual({ Gate: { x: 0.4, y: 0.4 } });
        expect(readLayout(file, 'toString')).toEqual({});
        expect(({} as Record<string, unknown>).Inn).toBeUndefined();
    });

    it('a layout that was never saved for this name does not read the prototype', () => {
        writeLayout(file, 'Town', TOWN);
        expect(readLayout(file, 'constructor')).toEqual({});
        expect(readLayout(file, '__proto__')).toEqual({});
    });

    it('a broken file reads as empty and the next save replaces it', () => {
        fs.writeFileSync(file, '{ not json', 'utf-8');
        expect(readLayout(file, 'Town')).toEqual({});
        writeLayout(file, 'Town', TOWN);
        expect(readLayout(file, 'Town')).toEqual(TOWN);
    });

    it('a request without a location is empty, not an error', () => {
        writeLayout(file, 'Town', TOWN);
        expect(readLayout(file, undefined as unknown as string)).toEqual({});
    });
});
