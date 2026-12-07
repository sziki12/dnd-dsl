import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { isLoopback, LoopbackGuard } from './loopback.guard';

const contextFor = (remoteAddress: string | undefined) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ socket: { remoteAddress } }) }) }) as unknown as ExecutionContext;

describe('loopback check', () => {
    it('accepts the local machine in every spelling', () => {
        for (const address of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) expect(isLoopback(address)).toBe(true);
    });

    it('refuses other devices and unknown origins', () => {
        for (const address of ['192.168.1.20', '10.0.0.5', '::ffff:192.168.1.20', 'fe80::1', '', undefined]) {
            expect(isLoopback(address)).toBe(false);
        }
    });

    it('the guard lets a local request in and turns anything else into a 403', () => {
        const guard = new LoopbackGuard();
        expect(guard.canActivate(contextFor('::1'))).toBe(true);
        expect(() => guard.canActivate(contextFor('192.168.1.20'))).toThrow(ForbiddenException);
        expect(() => guard.canActivate(contextFor(undefined))).toThrow(ForbiddenException);
    });
});
