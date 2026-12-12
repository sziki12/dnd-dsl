import { isUsableFolderName } from './safe-segment';

describe('isUsableFolderName', () => {
    it('accepts ordinary location names', () => {
        for (const ok of ['Village of Barovia', 'Location', 'Level 1', 'a.b', 'Zázrivá', '$world']) expect(isUsableFolderName(ok)).toBe(true);
    });

    it('rejects traversal, separators, characters Windows forbids, trailing dots and spaces, reserved names', () => {
        for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', 'a:b', 'what?', 'a|b', 'a"b', 'a*b', 'a<b', 'tab\there', 'end.', 'end ', 'CON', 'nul.txt', 'com1', 'x'.repeat(121), undefined, 5]) {
            expect(isUsableFolderName(bad)).toBe(false);
        }
    });
});
