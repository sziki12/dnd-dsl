import fs from 'fs';
import os from 'os';
import path from 'path';
import { AdventureError } from './adventure-store';
import { listFolders } from './folder-browser';

describe('folder browser', () => {
    let root: string;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'browse-'));
        fs.mkdirSync(path.join(root, 'beta'));
        fs.mkdirSync(path.join(root, 'Alpha'));
        fs.mkdirSync(path.join(root, '.hidden'));
        fs.writeFileSync(path.join(root, 'notes.txt'), '');
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('lists the folders only, sorted, without hidden ones, and names the parent', () => {
        expect(listFolders(root, os.homedir())).toEqual({
            path: root, exists: true, parent: path.dirname(root), folders: ['Alpha', 'beta'],
        });
    });

    it('starts at home when no path is given', () => {
        expect(listFolders(undefined, root).path).toBe(root);
        expect(listFolders('  ', root).path).toBe(root);
    });

    it('describes a path that is not there yet, so choosing it can create it', () => {
        const missing = path.join(root, 'new', 'deeper');
        expect(listFolders(missing, root)).toEqual({ path: missing, exists: false, parent: path.dirname(missing), folders: [] });
    });

    it('tidies the path it is given', () => {
        expect(listFolders(path.join(root, 'Alpha', '..', 'beta'), root).path).toBe(path.join(root, 'beta'));
    });

    it('refuses a relative path and a file', () => {
        expect(() => listFolders('relative/folder', root)).toThrow(AdventureError);
        expect(() => listFolders(path.join(root, 'notes.txt'), root)).toThrow(AdventureError);
    });

    it('has no parent at the top, where it also offers the drives when it is told how to list them', () => {
        const top = path.parse(root).root;
        expect(listFolders(top, root).parent).toBeNull();
        expect(listFolders(top, root).drives).toBeUndefined();
        expect(listFolders(top, root, () => ['C:\\', 'D:\\']).drives).toEqual(['C:\\', 'D:\\']);
        expect(listFolders(root, root, () => ['C:\\']).drives).toBeUndefined();
    });
});
