import { BadRequestException, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { contentTypeFor, detectImageType, readBody, resolveMapImage, saveMapImage } from './map-image-store';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([1, 2, 3])]);
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ', 'latin1')]);

describe('detectImageType', () => {
    it('recognises PNG, JPEG, GIF (both versions) and WebP by their first bytes', () => {
        expect(detectImageType(PNG)).toBe('png');
        expect(detectImageType(JPG)).toBe('jpg');
        expect(detectImageType(GIF)).toBe('gif');
        expect(detectImageType(Buffer.concat([Buffer.from('GIF87a', 'latin1'), Buffer.from([0])]))).toBe('gif');
        expect(detectImageType(WEBP)).toBe('webp');
    });

    it('rejects SVG, other files, RIFF that is not WebP, and anything too short', () => {
        expect(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeUndefined();
        expect(detectImageType(Buffer.from('<html></html>'))).toBeUndefined();
        expect(detectImageType(Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([1, 2, 3, 4]), Buffer.from('WAVEfmt ', 'latin1')]))).toBeUndefined();
        expect(detectImageType(Buffer.from([0x89, 0x50]))).toBeUndefined();
        expect(detectImageType(Buffer.alloc(0))).toBeUndefined();
    });
});

describe('contentTypeFor', () => {
    it('maps extensions, case-insensitively, with a safe default', () => {
        expect(contentTypeFor('a.png')).toBe('image/png');
        expect(contentTypeFor('a.JPG')).toBe('image/jpeg');
        expect(contentTypeFor('a.jpeg')).toBe('image/jpeg');
        expect(contentTypeFor('A.WebP')).toBe('image/webp');
        expect(contentTypeFor('a.svg')).toBe('image/svg+xml');
        expect(contentTypeFor('a.tiff')).toBe('application/octet-stream');
        expect(contentTypeFor('noextension')).toBe('application/octet-stream');
    });
});

describe('map image store', () => {
    let adventure: string;

    beforeEach(() => {
        adventure = fs.mkdtempSync(path.join(os.tmpdir(), 'mapimg-'));
    });

    afterEach(() => {
        fs.rmSync(adventure, { recursive: true, force: true });
    });

    const mapping = () => JSON.parse(fs.readFileSync(path.join(adventure, 'Maps.json'), 'utf-8'));
    const imagePath = (location: string, file: string) => path.join(adventure, 'Maps', location, file);

    describe('saveMapImage', () => {
        it('creates the folder, the file and Maps.json for a first image', () => {
            expect(saveMapImage(adventure, 'Town', PNG)).toBe('map.png');
            expect(fs.readFileSync(imagePath('Town', 'map.png'))).toEqual(PNG);
            expect(mapping()).toEqual({ Town: 'map.png' });
        });

        it('keeps the world map image apart from a location of any other name', () => {
            saveMapImage(adventure, 'Town', PNG);
            expect(saveMapImage(adventure, '$world', JPG)).toBe('map.jpg');
            expect(mapping()).toEqual({ Town: 'map.png', $world: 'map.jpg' });
            expect(resolveMapImage(adventure, '$world')?.fileName).toBe('map.jpg');
            expect(resolveMapImage(adventure, 'Town')?.fileName).toBe('map.png');
        });

        it('names the file after what the bytes are, not after anything the client said', () => {
            expect(saveMapImage(adventure, 'A', JPG)).toBe('map.jpg');
            expect(saveMapImage(adventure, 'B', WEBP)).toBe('map.webp');
            expect(saveMapImage(adventure, 'C', GIF)).toBe('map.gif');
        });

        it('replacing with another type deletes the old file and repoints Maps.json', () => {
            saveMapImage(adventure, 'Town', PNG);
            expect(saveMapImage(adventure, 'Town', JPG)).toBe('map.jpg');
            expect(fs.readdirSync(path.join(adventure, 'Maps', 'Town'))).toEqual(['map.jpg']);
            expect(mapping()).toEqual({ Town: 'map.jpg' });
        });

        it('replacing with the same type overwrites in place', () => {
            saveMapImage(adventure, 'Town', PNG);
            const next = Buffer.concat([PNG, Buffer.from([9, 9, 9])]);
            expect(saveMapImage(adventure, 'Town', next)).toBe('map.png');
            expect(fs.readFileSync(imagePath('Town', 'map.png'))).toEqual(next);
            expect(fs.readdirSync(path.join(adventure, 'Maps', 'Town'))).toEqual(['map.png']);
        });

        it('deletes an image that was added by hand under another name', () => {
            fs.mkdirSync(path.join(adventure, 'Maps', 'Town'), { recursive: true });
            fs.writeFileSync(imagePath('Town', 'Town_Map.webp'), 'old');
            fs.writeFileSync(path.join(adventure, 'Maps.json'), JSON.stringify({ Town: 'Town_Map.webp' }));
            saveMapImage(adventure, 'Town', PNG);
            expect(fs.readdirSync(path.join(adventure, 'Maps', 'Town'))).toEqual(['map.png']);
            expect(mapping()).toEqual({ Town: 'map.png' });
        });

        it('leaves other locations, their files and their mappings alone', () => {
            saveMapImage(adventure, 'Town', PNG);
            saveMapImage(adventure, 'Castle', JPG);
            saveMapImage(adventure, 'Town', WEBP);
            expect(mapping()).toEqual({ Town: 'map.webp', Castle: 'map.jpg' });
            expect(fs.readFileSync(imagePath('Castle', 'map.jpg'))).toEqual(JPG);
        });

        it('never deletes outside the location folder, even if Maps.json points there', () => {
            const outside = path.join(adventure, 'precious.txt');
            fs.writeFileSync(outside, 'keep me');
            fs.writeFileSync(path.join(adventure, 'Maps.json'), JSON.stringify({ Town: '../../precious.txt' }));
            expect(saveMapImage(adventure, 'Town', PNG)).toBe('map.png');
            expect(fs.readFileSync(outside, 'utf-8')).toBe('keep me');
            expect(mapping()).toEqual({ Town: 'map.png' });
        });

        it('keeps a Maps.json entry for a location called __proto__ an ordinary key', () => {
            saveMapImage(adventure, '__proto__', PNG);
            expect(JSON.parse(fs.readFileSync(path.join(adventure, 'Maps.json'), 'utf-8')).__proto__).toBe('map.png');
            expect(({} as Record<string, unknown>).map).toBeUndefined();
            expect(resolveMapImage(adventure, '__proto__')?.fileName).toBe('map.png');
        });

        it('treats a broken Maps.json as empty and replaces it', () => {
            fs.writeFileSync(path.join(adventure, 'Maps.json'), '{ "Town": ');
            saveMapImage(adventure, 'Town', PNG);
            expect(mapping()).toEqual({ Town: 'map.png' });
        });

        it('refuses non-images, SVG, empty bodies and unusable names, and writes nothing', () => {
            expect(() => saveMapImage(adventure, 'Town', Buffer.from('<svg></svg>'))).toThrow(UnsupportedMediaTypeException);
            expect(() => saveMapImage(adventure, 'Town', Buffer.from('just text'))).toThrow(UnsupportedMediaTypeException);
            expect(() => saveMapImage(adventure, 'Town', Buffer.alloc(0))).toThrow(BadRequestException);
            expect(() => saveMapImage(adventure, '../Town', PNG)).toThrow(BadRequestException);
            expect(() => saveMapImage(adventure, 'a:b', PNG)).toThrow(BadRequestException);
            expect(fs.readdirSync(adventure)).toEqual([]);
        });

        it('refuses an adventure folder that does not exist', () => {
            expect(() => saveMapImage(path.join(adventure, 'nope'), 'Town', PNG)).toThrow(NotFoundException);
        });

        it('leaves no temporary files behind', () => {
            saveMapImage(adventure, 'Town', PNG);
            saveMapImage(adventure, 'Town', JPG);
            expect(fs.readdirSync(adventure).sort()).toEqual(['Maps', 'Maps.json']);
            expect(fs.readdirSync(path.join(adventure, 'Maps', 'Town'))).toEqual(['map.jpg']);
        });
    });

    describe('resolveMapImage', () => {
        it('finds a saved image', () => {
            saveMapImage(adventure, 'Town', PNG);
            expect(resolveMapImage(adventure, 'Town')).toEqual({ path: imagePath('Town', 'map.png'), fileName: 'map.png' });
        });

        it('finds one that was added by hand, as the app always allowed', () => {
            fs.mkdirSync(path.join(adventure, 'Maps', 'Village of Barovia'), { recursive: true });
            fs.writeFileSync(imagePath('Village of Barovia', 'Village of Barovia.png'), PNG);
            fs.writeFileSync(path.join(adventure, 'Maps.json'), '{\r\n\t"Village of Barovia":"Village of Barovia.png"\r\n}');
            expect(resolveMapImage(adventure, 'Village of Barovia')?.fileName).toBe('Village of Barovia.png');
        });

        it('has nothing when there is no Maps.json, no entry, or the file is gone', () => {
            expect(resolveMapImage(adventure, 'Town')).toBeUndefined();
            saveMapImage(adventure, 'Town', PNG);
            expect(resolveMapImage(adventure, 'Elsewhere')).toBeUndefined();
            fs.unlinkSync(imagePath('Town', 'map.png'));
            expect(resolveMapImage(adventure, 'Town')).toBeUndefined();
        });

        it('refuses a file name in Maps.json that is not a plain name, or an unusable location', () => {
            // '../secret.png' from Maps/Town is Maps/secret.png, which exists: only the name check keeps it from being served.
            fs.mkdirSync(path.join(adventure, 'Maps', 'Town'), { recursive: true });
            fs.writeFileSync(path.join(adventure, 'Maps', 'secret.png'), PNG);
            fs.writeFileSync(path.join(adventure, 'Maps.json'), JSON.stringify({ Town: '../secret.png', Castle: 5 }));
            expect(resolveMapImage(adventure, 'Town')).toBeUndefined();
            expect(resolveMapImage(adventure, 'Castle')).toBeUndefined();
            expect(resolveMapImage(adventure, '../Town')).toBeUndefined();
        });

        it('does not treat an inherited key as a configured location', () => {
            fs.writeFileSync(path.join(adventure, 'Maps.json'), '{}');
            expect(resolveMapImage(adventure, 'toString')).toBeUndefined();
            expect(resolveMapImage(adventure, 'constructor')).toBeUndefined();
        });
    });
});

describe('readBody', () => {
    it('collects every chunk', async () => {
        const body = await readBody(Readable.from([Buffer.from('ab'), Buffer.from('cd'), Buffer.from('e')]), 100);
        expect(body.toString()).toBe('abcde');
    });

    it('an empty body is an empty buffer', async () => {
        expect((await readBody(Readable.from([]), 100)).length).toBe(0);
    });

    it('accepts a body exactly at the limit', async () => {
        expect((await readBody(Readable.from([Buffer.alloc(10)]), 10)).length).toBe(10);
    });

    it('refuses a body over the limit', async () => {
        await expect(readBody(Readable.from([Buffer.alloc(6), Buffer.alloc(6)]), 10)).rejects.toBeInstanceOf(PayloadTooLargeException);
    });

    it('reports an upload that was cut off', async () => {
        const stream = new Readable({ read() {} });
        const pending = readBody(stream, 100);
        stream.push(Buffer.from('partial'));
        stream.destroy();
        await expect(pending).rejects.toBeInstanceOf(BadRequestException);
    });

    it('passes a stream error on', async () => {
        const stream = new Readable({ read() {} });
        const pending = readBody(stream, 100);
        stream.destroy(new Error('socket reset'));
        await expect(pending).rejects.toThrow('socket reset');
    });
});
