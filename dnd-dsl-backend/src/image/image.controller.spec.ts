import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { SettingsService } from '../settings/settings.service';
import { ImageController } from './image.controller';
import { ImageService } from './image.service';
import { isImageUploadType } from './map-image-store';

// Real HTTP through Nest and Express, with the same body parsers as production, over a temporary folder.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7]);

describe('ImageController over HTTP', () => {
    let app: INestApplication;
    let root: string;
    let adventure: string;

    beforeEach(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'imgctl-'));
        adventure = path.join(root, 'Adventure');
        fs.mkdirSync(adventure);
        const module = await Test.createTestingModule({
            controllers: [ImageController],
            providers: [ImageService, { provide: SettingsService, useValue: { requireSourceFolder: () => root } }],
        }).compile();
        app = module.createNestApplication();
        await app.init();
    });

    afterEach(async () => {
        await app.close();
        fs.rmSync(root, { recursive: true, force: true });
    });

    const upload = (location: string, body: Buffer | string, type = 'image/png', adv = 'Adventure') =>
        request(app.getHttpServer())
            .post('/image/upload')
            .query({ adventure: adv, location })
            .set('Content-Type', type)
            .send(body);
    const load = (location: string, adv = 'Adventure') => request(app.getHttpServer()).get('/image/load').query({ adventure: adv, location });

    it('stores an uploaded image and serves it back', async () => {
        const response = await upload('Town', PNG);
        expect(response.status).toBe(201);
        expect(response.body).toEqual({ file: 'map.png' });
        expect(fs.readFileSync(path.join(adventure, 'Maps', 'Town', 'map.png'))).toEqual(PNG);
        expect(JSON.parse(fs.readFileSync(path.join(adventure, 'Maps.json'), 'utf-8'))).toEqual({ Town: 'map.png' });

        const served = await load('Town').buffer(true).parse((res, done) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => done(null, Buffer.concat(chunks)));
        });
        expect(served.status).toBe(200);
        expect(served.headers['content-type']).toBe('image/png');
        expect(served.headers['cache-control']).toBe('no-cache');
        expect(served.body).toEqual(PNG);
    });

    it('replacing an image deletes the old file and serves the new type', async () => {
        await upload('Town', PNG);
        const replaced = await upload('Town', JPG, 'image/jpeg');
        expect(replaced.body).toEqual({ file: 'map.jpg' });
        expect(fs.readdirSync(path.join(adventure, 'Maps', 'Town'))).toEqual(['map.jpg']);
        expect((await load('Town')).headers['content-type']).toBe('image/jpeg');
    });

    it('accepts a plain byte stream, and judges the bytes, not the label', async () => {
        expect((await upload('A', PNG, 'application/octet-stream')).status).toBe(201);
        expect((await upload('B', Buffer.from('<svg></svg>'), 'image/png')).status).toBe(415);
        expect((await upload('C', Buffer.from('hello'), 'image/png')).status).toBe(415);
        expect(fs.existsSync(path.join(adventure, 'Maps', 'B'))).toBe(false);
    });

    it('does not hang on a content type Express would parse itself', async () => {
        for (const type of ['application/json', 'application/x-www-form-urlencoded', 'text/plain']) {
            const response = await upload('Town', type === 'application/json' ? '{"a":1}' : 'a=1', type);
            expect(response.status).toBe(415);
        }
    });

    it('rejects an empty body', async () => {
        expect((await upload('Town', Buffer.alloc(0))).status).toBe(400);
    });

    it('rejects names that could leave the folder', async () => {
        expect((await upload('../Town', PNG)).status).toBe(400);
        expect((await upload('Town', PNG, 'image/png', '..')).status).toBe(400);
        expect((await upload('a:b', PNG)).status).toBe(400);
        expect((await load('Town', '..')).status).toBe(400);
        expect(fs.readdirSync(adventure)).toEqual([]);
    });

    it('keeps sublocations that share a name apart, by the key that joins their parents', async () => {
        const entrance1 = 'Dungeon 1›Entrance';
        const entrance2 = 'Dungeon 2›Entrance';
        const escaped = '100%25 safe›Entrance';
        for (const key of [entrance1, entrance2, escaped, 'Entrance']) expect((await upload(key, PNG)).status).toBe(201);
        await upload(entrance2, JPG, 'image/jpeg');

        expect(fs.readdirSync(path.join(adventure, 'Maps')).sort()).toEqual(['100%25 safe›Entrance', 'Dungeon 1›Entrance', 'Dungeon 2›Entrance', 'Entrance']);
        expect(JSON.parse(fs.readFileSync(path.join(adventure, 'Maps.json'), 'utf-8'))).toEqual({
            [entrance1]: 'map.png',
            [entrance2]: 'map.jpg',
            [escaped]: 'map.png',
            Entrance: 'map.png',
        });
        expect((await load(entrance1)).headers['content-type']).toBe('image/png');
        expect((await load(entrance2)).headers['content-type']).toBe('image/jpeg');
        expect((await load('Dungeon 3›Entrance')).status).toBe(404);
    });

    it('has no image for a location that never had one', async () => {
        expect((await load('Nowhere')).status).toBe(404);
    });

    it('still serves an image that was added by hand, with its content type', async () => {
        fs.mkdirSync(path.join(adventure, 'Maps', 'Old'), { recursive: true });
        fs.writeFileSync(path.join(adventure, 'Maps', 'Old', 'Old_Map.webp'), 'webp-bytes');
        fs.writeFileSync(path.join(adventure, 'Maps.json'), '{\r\n\t"Old":"Old_Map.webp"\r\n}');
        const response = await load('Old');
        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toBe('image/webp');
    });
});

describe('isImageUploadType', () => {
    it('accepts image types and a plain byte stream, with or without parameters', () => {
        for (const ok of ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'IMAGE/PNG', 'application/octet-stream', 'image/png; charset=binary']) {
            expect(isImageUploadType(ok)).toBe(true);
        }
    });

    it('rejects what Express would parse, and a missing header', () => {
        for (const bad of ['application/json', 'application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data', 'imagefoo/png', '', undefined]) {
            expect(isImageUploadType(bad)).toBe(false);
        }
    });
});
