import { DEV_ORIGIN } from './dev-origin.js';

describe('DEV_ORIGIN', () => {
    it('allows the dev server on this computer and on a private network', () => {
        for (const host of ['localhost', '127.0.0.1', '[::1]', '10.0.0.5', '192.168.1.20', '172.16.0.1', '172.31.255.1']) {
            expect(DEV_ORIGIN.test(`http://${host}:5173`)).toBe(true);
        }
    });

    it('refuses public addresses, lookalike names and other ports', () => {
        for (const origin of [
            'http://example.com:5173', 'http://8.8.8.8:5173', 'http://172.32.0.1:5173',
            'http://192.168.1.20.evil.com:5173', 'http://localhost.evil.com:5173', 'http://192.168.1.20:8080',
        ]) {
            expect(DEV_ORIGIN.test(origin)).toBe(false);
        }
    });
});
