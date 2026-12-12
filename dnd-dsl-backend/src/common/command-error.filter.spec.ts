import { ArgumentsHost, ForbiddenException, HttpException } from '@nestjs/common';
import { CommandErrorFilter } from './command-error.filter';

function run(error: Error) {
    const json = jest.fn();
    const status = jest.fn((_code: number) => ({ json }));
    const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
    new CommandErrorFilter().catch(error, host);
    return { status: status.mock.calls[0][0], body: json.mock.calls[0][0] };
}

describe('CommandErrorFilter', () => {
    it('turns a plain Error into a 400 with its message', () => {
        expect(run(new Error('Function nope not found'))).toEqual({
            status: 400,
            body: { statusCode: 400, error: 'Bad Request', message: 'Function nope not found' },
        });
    });

    it('keeps the status and body of a Nest HTTP exception', () => {
        const forbidden = run(new ForbiddenException('Only the page in control'));
        expect(forbidden.status).toBe(403);
        expect(forbidden.body).toMatchObject({ message: 'Only the page in control' });

        expect(run(new HttpException({ message: 'gone' }, 410))).toEqual({ status: 410, body: { message: 'gone' } });
    });
});
