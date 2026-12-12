import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';

/**
 * For the command routes: CommandService and the interpreter throw plain Errors for things the DM can fix
 * (an unknown function, a bad script, a failed write), so those become a readable 400. Nest's own HTTP exceptions
 * keep their status and body.
 */
@Catch(Error)
export class CommandErrorFilter implements ExceptionFilter {
  catch(e: Error, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (e instanceof HttpException) {
      response.status(e.getStatus()).json(e.getResponse());
      return;
    }
    response.status(400).json({ statusCode: 400, error: 'Bad Request', message: e.message });
  }
}
